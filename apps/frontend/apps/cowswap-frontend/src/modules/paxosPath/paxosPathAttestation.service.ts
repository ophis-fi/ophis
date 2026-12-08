import { size, slice, type Hex } from 'viem'
import { z } from 'zod'

import { paxosPathStorage } from './paxosPath.atoms'
import { parsePaxosPathDecimal, paxosPathGet, paxosPathReceipt, type PaxosPathTransfer } from './paxosPath.service'

const hex = z
  .string()
  .regex(/^0x(?:[a-fA-F0-9]{2})+$/)
  .transform((value) => value as Hex)
const hash = z
  .string()
  .regex(/^0x[a-fA-F0-9]{64}$/)
  .transform((value) => value as Hex)
const burnSchema = z.object({
  receipt: hash,
  nonce: z
    .string()
    .regex(/^0x[a-fA-F0-9]{32}$/)
    .transform((value) => value as Hex),
})
// Only the receipt and the status must be readable. Paxos omits fields that hold a default
// value and drops the signatures from a final status, so every other field is optional and
// an unreadable one counts as absent: a final status must never become an unreadable answer.
// readPaxosPathClaim rejects whatever a claim cannot use.
const attestationSchema = z.object({
  receipt: hash,
  status: z.string(),
  status_details: z
    .object({ code: z.string().optional().catch(undefined) })
    .optional()
    .catch(undefined),
  source_tx_hash: hash.optional().catch(undefined),
  witness_payload: hex.optional().catch(undefined),
  witness_signature: hex.optional().catch(undefined),
  authorization: z
    .object({
      mint_amount: z.string().optional().catch(undefined),
      expires_at: z.string().optional().catch(undefined),
      authorizer_signature: hex.optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  destination_tx_hash: hash.optional().catch(undefined),
})
export type PaxosPathAttestation = z.infer<typeof attestationSchema>

const FAILURE_CODES = ['UNABLE_TO_PROCESS', 'SOURCE_BURN_NOT_VERIFIED', 'UNSUPPORTED_TRANSFER', 'ATTESTATION_TOO_OLD']

/** What this wallet's own burn emitted on the source messenger. */
export interface PaxosPathBurn {
  receipt: Hex
  nonce: Hex
}

/** Everything completeSend needs, bound to this wallet's own burn. */
export interface PaxosPathClaim {
  payload: Hex
  witnessSignature: Hex
  attestorSignature: Hex
  /** PATH Messenger units. Always the full burned amount. */
  mintAmount: bigint
  /** Unix seconds. */
  expiresAt: number
  nonce: Hex
}

// The receipt comes from this wallet's own verified burn log, never from the API.
export async function getPaxosPathAttestation(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
): Promise<PaxosPathAttestation | null> {
  // Paxos records a burn only after source finality. Until then: 404, or an empty result.
  const data = await paxosPathGet(`/cross-chain/attestations/${burn.receipt}`)
  if (!data || (typeof data === 'object' && !Object.keys(data).length)) return null
  const parsed = attestationSchema.safeParse(data)
  if (!parsed.success) throw new Error('Paxos returned a transfer status Ophis cannot read')
  const { receipt, source_tx_hash: source } = parsed.data
  if (
    receipt.toLowerCase() !== burn.receipt.toLowerCase() ||
    (source && source.toLowerCase() !== transfer.burnHash?.toLowerCase())
  )
    throw new Error('Paxos returned an attestation for a different burn')
  return parsed.data
}

export function readPaxosPathClaim(
  attestation: PaxosPathAttestation,
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
): PaxosPathClaim {
  const { witness_payload: payload, witness_signature: witnessSignature, authorization } = attestation
  const { mint_amount: mintAmount, expires_at: expiry, authorizer_signature: attestorSignature } = authorization ?? {}
  if (!payload || !witnessSignature || !mintAmount || !expiry || !attestorSignature)
    throw new Error('Paxos returned an incomplete attestation')
  const expiresAt = Math.floor(Date.parse(expiry) / 1000)
  const valid = [
    size(payload) === 129,
    size(witnessSignature) === 65,
    size(attestorSignature) === 65,
    // The payload must hash to the receipt this wallet's burn emitted.
    paxosPathReceipt(payload) === burn.receipt.toLowerCase(),
    slice(payload, 21, 37).toLowerCase() === burn.nonce.toLowerCase(),
    // Paxos authorizes the full burned amount and deducts its fee only when it delivers.
    // A self-claim must never mint less than was burned.
    parsePaxosPathDecimal(mintAmount) === BigInt(transfer.amount),
    Number.isSafeInteger(expiresAt) && expiresAt > 0,
  ].every(Boolean)
  if (!valid) throw new Error('Paxos attestation does not match the saved bridge')
  return {
    payload,
    witnessSignature,
    attestorSignature,
    mintAmount: BigInt(transfer.amount),
    expiresAt,
    nonce: burn.nonce,
  }
}

// What this page verified is kept in memory too, read first: browser storage may refuse a write,
// as when it is full, or drop it silently, as when access to it is revoked. Storage is for reloads.
const kept = new Map<string, unknown>()

/** Forgets what this page kept for every transfer. In the app, each transfer forgets its own at finish. */
export function resetPaxosPathKept(): void {
  kept.clear()
}

function keepItem(key: string, value: unknown): void {
  kept.set(key, value)
  try {
    paxosPathStorage.setItem(key, value)
  } catch {
    // Kept for this page: a reload loses it.
  }
}

function keptItem(key: string): unknown {
  return kept.get(key) ?? paxosPathStorage.getItem(key, null)
}

function isClaimable(attestation: PaxosPathAttestation, transfer: PaxosPathTransfer, burn: PaxosPathBurn): boolean {
  try {
    return !!readPaxosPathClaim(attestation, transfer, burn)
  } catch {
    return false
  }
}

// Paxos does not reissue an authorization, so this browser keeps the one it verified. One
// entry per transfer and burn transaction, under the usual versioned base: a request still in
// flight in a stale tab can never overwrite the authorization of a newer transfer, and a newer
// transfer never reads an entry left over from an older one.
function authorizationKey({ quotedAt, burnHash }: Pick<PaxosPathTransfer, 'quotedAt' | 'burnHash'>): string {
  return `paxosPathAuthorization:v0:${quotedAt}:${burnHash?.toLowerCase()}`
}

/** True when the signed authorization belongs to this burn. It is then saved before anything else is read. */
export function keepPaxosPathAuthorization(
  attestation: PaxosPathAttestation,
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
): boolean {
  if (!isClaimable(attestation, transfer, burn)) return false
  keepItem(authorizationKey(transfer), attestation)
  return true
}

/** The authorization saved for this burn, checked against the burn again on every read. */
export function savedPaxosPathAuthorization(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
): PaxosPathAttestation | null {
  const saved = attestationSchema.safeParse(keptItem(authorizationKey(transfer)))
  return saved.success && saved.data.status === 'SIGNED' && isClaimable(saved.data, transfer, burn) ? saved.data : null
}

function burnKey({ quotedAt, burnHash }: Pick<PaxosPathTransfer, 'quotedAt' | 'burnHash'>): string {
  return `paxosPathBurn:v0:${quotedAt}:${burnHash?.toLowerCase()}`
}

/** Final on the source network, a burn stands for good: kept, the network is not read for it again. */
export function keepPaxosPathBurn(transfer: PaxosPathTransfer, burn: PaxosPathBurn): void {
  keepItem(burnKey(transfer), burn)
}

/** The burn kept for this transfer: final on the source network, or bound by the authorization Paxos signed. */
export function keptPaxosPathBurn(transfer: PaxosPathTransfer): PaxosPathBurn | null {
  if (!transfer.burnHash) return null
  const final = burnSchema.safeParse(keptItem(burnKey(transfer)))
  if (final.success) return final.data
  const saved = attestationSchema.safeParse(keptItem(authorizationKey(transfer)))
  const payload = saved.success ? saved.data.witness_payload : undefined
  if (!saved.success || !payload || size(payload) !== 129) return null
  const burn = { receipt: saved.data.receipt, nonce: slice(payload, 21, 37) }
  return savedPaxosPathAuthorization(transfer, burn) && burn
}

/** Removes what this browser kept for the transfer: its final burn and its authorization. */
export function forgetPaxosPathKept(transfer: Pick<PaxosPathTransfer, 'quotedAt' | 'burnHash'>): void {
  for (const key of [burnKey(transfer), authorizationKey(transfer)]) {
    kept.delete(key)
    try {
      paxosPathStorage.removeItem(key)
    } catch {
      // A leftover entry is harmless: it is only ever read for its own transfer.
    }
  }
}

export function paxosPathStoppedText({
  status,
  status_details: details,
}: Pick<PaxosPathAttestation, 'status' | 'status_details'>): string {
  const support = 'Contact Paxos Support and quote the receipt below. Save it before you dismiss this transfer.'
  if (status === 'EXPIRED')
    return `The Paxos mint authorization expired before delivery, and Paxos does not issue a new one on request. ${support}`
  // Paxos: treat a code you do not recognize as UNABLE_TO_PROCESS.
  const code = details?.code && FAILURE_CODES.includes(details.code) ? details.code : FAILURE_CODES[0]
  return `Paxos will not complete this transfer (${code}). The burn is not reversed and the funds are not returned. ${support}`
}
