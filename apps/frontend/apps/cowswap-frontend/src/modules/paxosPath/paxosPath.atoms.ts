import { atomWithStorage, createJSONStorage } from 'jotai/utils'

import { PAXOS_PATH_ASSET_SYMBOLS } from 'entities/paxosPath'
import { isAddress, type Address, type Hex } from 'viem'
import { z } from 'zod'

import { assertPaxosPathTerms } from './paxosPath.service'

// The burn intent is saved here BEFORE the wallet is asked to sign. A wallet can
// fail after broadcasting, and an unknown outcome must never allow a second burn.
export const PAXOS_PATH_STORAGE_KEY = 'paxosPathTransfer:v0'
const json = createJSONStorage<unknown>()

// A record that cannot be parsed is still an occupied journal. Read as "no transfer", a
// damaged entry would let a second burn overwrite the only recovery data.
function read(key: string, initialValue: unknown): unknown {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(key)
  } catch {
    // Storage is blocked: nothing can be saved either, so a burn is refused before signing.
  }
  return raw === null ? initialValue : json.getItem(key, raw)
}

export const paxosPathStorage: typeof json = {
  ...json,
  getItem: read,
  subscribe: (key, callback, initialValue) =>
    json.subscribe?.(key, () => callback(read(key, initialValue)), initialValue) ?? (() => undefined),
}

// PATH Messenger units are uint128 on chain: at most 39 decimal digits.
const amount = z.string().regex(/^(0|[1-9]\d{0,38})$/)
const nonce = z.number().int().nonnegative().safe()
const hash = z
  .string()
  .regex(/^0x[a-fA-F0-9]{64}$/)
  .transform((value) => value as Hex)

export const paxosPathTransferSchema = z
  .object({
    asset: z.enum(PAXOS_PATH_ASSET_SYMBOLS),
    source: z.number().int(),
    destination: z.number().int(),
    owner: z
      .string()
      .refine((value) => isAddress(value))
      .transform((value) => value as Address),
    amount,
    fee: amount,
    quotedAt: z.number().int().nonnegative().safe(),
    sourceNonce: nonce,
    burnHash: hash.optional(),
    mintHash: hash.optional(),
    recovered: z.literal(true).optional(),
    sentAt: z.number().int().nonnegative().safe().optional(),
    claimRequested: z.literal(true).optional(),
  })
  .refine((value) => {
    try {
      assertPaxosPathTerms(value)
      return true
    } catch {
      return false
    }
  })

export const paxosPathTransferAtom = atomWithStorage<unknown>(PAXOS_PATH_STORAGE_KEY, null, paxosPathStorage, {
  getOnInit: true,
})
