import { Client, InMemorySwapStorage, InMemoryWalletStorage, type StoredSwap, type SwapStorage } from '@satora/swap'
import { z } from 'zod'

import { buildBitcoinClient } from './bitcoinPricing.service'
import { forgetFunding, saveVault, storedVault } from './bitcoinStorage.service'
import { VAULT_CONTEXT } from './bitcoinSwap.const'

import type { BitcoinRail } from './bitcoinRates.service'

const encoder = new TextEncoder()
const envelope = z.object({
  version: z.literal(1),
  salt: z.string().length(24),
  iv: z.string().length(16),
  data: z.string().max(4_000_000),
})

export interface Instruction {
  coin: string
  rail: BitcoinRail
  sellBtc: boolean
  recipient: string
  owner?: string
  depositor?: string
  debit: string
  credit: string
  submitted?: string
  refundHash?: `0x${string}`
  signedRefund?: `0x${string}`
  refundConfirmed?: boolean
  backupSaved?: boolean
}

interface PendingInstruction {
  id: string
  terms: Instruction
}

interface Snapshot {
  restored: boolean
  mnemonic: string
  index: number
  orders: StoredSwap[]
  instructions: Record<string, Instruction>
}

function encode(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}
function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    key,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function restore(
  parsed: z.infer<typeof envelope> | undefined,
  key: CryptoKey,
  wallet: InMemoryWalletStorage,
  memory: InMemorySwapStorage,
  imported: boolean,
): Promise<Pick<Snapshot, 'instructions' | 'restored'>> {
  let restored = imported
  let instructions: Record<string, Instruction> = {}
  if (parsed) {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(parsed.iv), additionalData: encoder.encode(VAULT_CONTEXT) },
      key,
      decode(parsed.data),
    )
    const snapshot: Snapshot = JSON.parse(new TextDecoder().decode(plaintext))
    if (
      !snapshot.mnemonic ||
      !Number.isSafeInteger(snapshot.index) ||
      snapshot.index < 0 ||
      !Array.isArray(snapshot.orders)
    )
      throw Error('Invalid recovery data')
    await wallet.setMnemonic(snapshot.mnemonic)
    await wallet.setKeyIndex(snapshot.index)
    restored ||= snapshot.restored
    instructions = snapshot.instructions
    for (const order of snapshot.orders) {
      if (order.swapId !== order.response.id || order.keyIndex >= snapshot.index) throw Error('Invalid stored order')
      await memory.store(order)
    }
  }

  return { restored, instructions }
}

async function trackedClient(
  wallet: InMemoryWalletStorage,
  store: SwapStorage,
  persist: () => Promise<void>,
): Promise<Client> {
  const builder = Client.builder()
    .withSignerStorage({
      getMnemonic: () => wallet.getMnemonic(),
      setMnemonic: async (phrase) => {
        await wallet.setMnemonic(phrase)
        await persist()
      },
      getKeyIndex: () => wallet.getKeyIndex(),
      setKeyIndex: async (index) => {
        await wallet.setKeyIndex(index)
        await persist()
      },
      incrementKeyIndex: async () => {
        const index = await wallet.incrementKeyIndex()
        await persist()
        return index
      },
      clear: async () => {
        throw Error('Recovery keys cannot be deleted')
      },
    })
    .withSwapStorage(store)
    .withChainVerifiedTracking()
    .withBitcoinMinConfirmations(2)
  return buildBitcoinClient(builder)
}

// Guard common accidental pastes without reading a wallet or looking up any words.
export function looksLikeWalletSecret(value: string): boolean {
  const trimmed = value.trim()
  if (/^(?:0x)?[0-9a-f]{64}$/i.test(trimmed)) return true
  const words = trimmed.split(/\s+/)
  return [12, 15, 18, 21, 24].includes(words.length) && words.every((word) => /^\p{L}+$/u.test(word))
}

async function preventDeletion(): Promise<never> {
  throw Error('Recovery records cannot be deleted')
}

function persistentStorage(memory: InMemorySwapStorage, persist: () => Promise<void>): SwapStorage {
  return {
    get: (id) => memory.get(id),
    list: () => memory.list(),
    getAll: () => memory.getAll(),
    store: async (order) => {
      await memory.store(order)
      await persist()
    },
    update: async (id, response) => {
      await memory.update(id, response)
      await persist()
    },
    delete: preventDeletion,
    clear: preventDeletion,
  }
}

export async function openVault(password: string, backup?: string): Promise<BitcoinVault> {
  const current = storedVault()
  if (backup !== undefined && current !== null) throw Error('Existing recovery data cannot be replaced')
  const saved = current ?? backup
  if (saved === undefined && (password.length < 12 || looksLikeWalletSecret(password)))
    throw Error('Use a separate swap password')
  const parsed = saved === undefined ? undefined : envelope.parse(JSON.parse(saved))
  const salt = parsed ? decode(parsed.salt) : crypto.getRandomValues(new Uint8Array(16))
  const key = await derive(password, salt)
  const memory = new InMemorySwapStorage()
  const wallet = new InMemoryWalletStorage()
  const { instructions, restored } = await restore(parsed, key, wallet, memory, backup !== undefined)
  let previous = current
  let queue = Promise.resolve()
  let closed = false
  async function save(change?: PendingInstruction): Promise<void> {
    const mnemonic = await wallet.getMnemonic()
    if (!mnemonic || closed) throw Error('Locked')
    const state: Snapshot = {
      restored,
      mnemonic,
      index: await wallet.getKeyIndex(),
      orders: await memory.getAll(),
      instructions: change ? { ...instructions, [change.id]: change.terms } : instructions,
    }
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(VAULT_CONTEXT) },
      key,
      encoder.encode(JSON.stringify(state)),
    )
    const bytes = JSON.stringify(
      envelope.parse({ version: 1, salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(encrypted)) }),
    )
    if (closed) throw Error('Locked')
    saveVault(previous, bytes)
    previous = bytes
    if (change) instructions[change.id] = change.terms
  }

  // A failed save rejects its caller. Later writes still check the last committed record.
  function persist(change?: PendingInstruction): Promise<void> {
    const write = queue.then(() => save(change))
    queue = write.catch(() => undefined)
    return write
  }
  const store = persistentStorage(memory, persist)
  const client = await trackedClient(wallet, store, persist)
  if (backup !== undefined) await persist()
  return {
    client,
    restored,
    instructions,
    persist,
    async clearRevertedFunding(id, hash) {
      const terms = instructions[id]
      if (!terms || terms.submitted !== hash) throw Error('Funding changed')
      await forgetFunding(memory, id, hash)
      await persist({ id, terms: { ...terms, submitted: undefined } })
    },
    async backup() {
      await persist()
      if (!previous) throw Error('No recovery data')
      return previous
    },
    close() {
      closed = true
      client.stopTracking()
    },
  }
}

export interface BitcoinVault {
  restored: boolean
  client: Client
  instructions: Record<string, Instruction>
  persist(change?: PendingInstruction): Promise<void>
  clearRevertedFunding(id: string, hash: string): Promise<void>
  backup(): Promise<string>
  close(): void
}
