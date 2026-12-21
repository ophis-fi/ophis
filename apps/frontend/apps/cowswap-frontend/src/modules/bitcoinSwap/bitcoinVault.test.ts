import { webcrypto } from 'node:crypto'

import { forgetFunding } from './bitcoinStorage.service'
import { VAULT_CONTEXT, VAULT_KEY } from './bitcoinSwap.const'
import { looksLikeWalletSecret, openVault } from './bitcoinVault.service'

import type { InMemorySwapStorage } from '@satora/swap'

jest.mock('@satora/swap', () => ({
  InMemoryWalletStorage: class {
    mnemonic?: string
    index = 0
    setMnemonic(phrase: string): void {
      this.mnemonic = phrase
    }
    getMnemonic(): string | undefined {
      return this.mnemonic
    }
    getKeyIndex(): number {
      return this.index
    }
    setKeyIndex(index: number): void {
      this.index = index
    }
  },
  InMemorySwapStorage: class {
    getAll(): unknown[] {
      return []
    }
  },
  Client: {
    builder: () => {
      let storage: { getMnemonic(): Promise<string>; setMnemonic(phrase: string): Promise<void> }
      return {
        withSignerStorage(s: typeof storage) {
          storage = s
          return this
        },
        withSwapStorage() {
          return this
        },
        withChainVerifiedTracking() {
          return this
        },
        withBitcoinMinConfirmations() {
          return this
        },
        withReferralCode(code: string) {
          expect(code).toBe('ophis')
          return this
        },
        async build() {
          if (!(await storage.getMnemonic())) await storage.setMnemonic('mock wallet secret')
          return { api: { use: jest.fn() }, stopTracking: jest.fn() }
        },
      }
    },
  },
}))

const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
beforeAll(() => Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true }))
afterEach(() => {
  localStorage.removeItem(VAULT_KEY)
  localStorage.removeItem(VAULT_CONTEXT)
})
afterAll(() => {
  if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor)
})
const password = 'local test passphrase'

it('encrypts recovery information, authenticates backups and blocks accidental replacement', async () => {
  const vault = await openVault(password)
  vault.instructions['test-order'] = {
    coin: 'test-coin',
    rail: 'Bitcoin',
    sellBtc: true,
    debit: '23',
    credit: '12',
    recipient: 'mock recipient',
  }
  const file = await vault.backup()
  expect(localStorage.getItem(VAULT_KEY)).toEqual(file)
  for (const value of ['mock wallet secret', password, 'mock recipient', 'test-order'])
    expect(file).not.toContain(value)
  vault.close()
  await expect(openVault('wrong password')).rejects.toThrow()
  await expect(openVault(password, file)).rejects.toThrow()
  expect(localStorage.getItem(VAULT_KEY)).toBe(file)
  const reopened = await openVault(password)
  expect(reopened.instructions).toEqual(vault.instructions)
  expect(reopened.restored).toBe(false)
  reopened.close()
  localStorage.removeItem(VAULT_KEY)
  const envelope = JSON.parse(file)
  envelope.data = (envelope.data[0] === 'A' ? 'B' : 'A') + envelope.data.slice(1)
  await expect(openVault(password, JSON.stringify(envelope))).rejects.toThrow()
  expect(localStorage.getItem(VAULT_KEY)).toBeNull()
  const restored = await openVault(password, file)
  expect(restored.restored).toBe(true)
  expect(restored.instructions).toEqual(vault.instructions)
  restored.close()
  const locked = await openVault(password)
  expect(locked.restored).toBe(true)
  locked.close()
})
it('keeps unsaved instructions private and retries after a transient write failure', async () => {
  const vault = await openVault(password)
  const change = {
    id: 'draft',
    terms: { coin: 'test', rail: 'Bitcoin' as const, sellBtc: true, debit: '2', credit: '3', recipient: 'test' },
  }
  const store = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw Error('Storage full')
  })
  try {
    await expect(vault.persist(change)).rejects.toThrow('Storage full')
    expect(vault.instructions).toEqual({})
    await vault.persist(change)
    expect(vault.instructions.draft).toEqual(change.terms)
    store.mockImplementationOnce(() => {
      throw Error('Storage full')
    })
    await expect(vault.persist({ id: 'draft', terms: { ...change.terms, backupSaved: true } })).rejects.toThrow()
    expect(vault.instructions.draft?.backupSaved).toBeUndefined()
    await vault.backup()
  } finally {
    store.mockRestore()
    vault.close()
  }
})

it('opens preview records and migrates only after a successful authenticated save', async () => {
  const vault = await openVault(password)
  const file = await vault.backup()
  vault.close()
  localStorage.removeItem(VAULT_KEY)
  localStorage.setItem('ophis.bitcoin-swaps.v1', file)
  await expect(openVault('wrong password')).rejects.toThrow()
  expect(localStorage.getItem(VAULT_CONTEXT)).toBe(file)
  const reopened = await openVault(password)
  const updated = await reopened.backup()
  expect(localStorage.getItem('ophisBitcoinSwaps:v0')).toBe(updated)
  expect(localStorage.getItem(VAULT_CONTEXT)).toBeNull()
  reopened.close()
})

it('fails closed if a second writer changes local storage', async () => {
  const vault = await openVault(password)
  localStorage.setItem(VAULT_KEY, 'different recovery record')
  await expect(vault.persist()).rejects.toThrow()
  await expect(vault.backup()).rejects.toThrow()
  expect(localStorage.getItem(VAULT_KEY)).toEqual('different recovery record')
  vault.close()
})

it('refuses common wallet secrets when creating a swap password without saving them', async () => {
  for (const candidate of [
    Array(12).fill('example').join(' '),
    Array(24).fill('test').join('\n'),
    '0x' + 'ab'.repeat(32),
  ]) {
    expect(looksLikeWalletSecret(candidate)).toBe(true)
    await expect(openVault(candidate)).rejects.toThrow('Use a separate swap password')
    expect(localStorage.getItem(VAULT_KEY)).toBeNull()
  }
  expect(looksLikeWalletSecret(password)).toBe(false)
})

it('clears the SDK funding marker only for the reverted hash and preserves replacement transactions', async () => {
  const get = jest.fn().mockResolvedValue({ swapId: 'id', evmFundTxid: '0x1234', updatedAt: 7 })
  const store = jest.fn()
  const memory = { get, store } as unknown as InMemorySwapStorage
  await expect(forgetFunding(memory, 'id', '0xabcd')).rejects.toThrow('Funding replaced')
  expect(store).not.toHaveBeenCalled()
  await forgetFunding(memory, 'id', '0x1234')
  expect(store).toHaveBeenCalledWith({ swapId: 'id', evmFundTxid: undefined, updatedAt: 7 })
})
