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
// Paxos omits fields that hold a default value, and a FAILED attestation can omit payload fields.
const attestationSchema = z.object({
  receipt: hash,
  status: z.string(),
  status_details: z.object({ code: z.string().optional() }).optional(),
  source_tx_hash: hash.optional(),
  witness_payload: hex.optional(),
  witness_signature: hex.optional(),
  authorization: z.object({ mint_amount: z.string(), expires_at: z.string(), authorizer_signature: hex }).optional(),
  destination_tx_hash: hash.optional(),
})
export type PaxosPathAttestation = z.infer<typeof attestationSchema>

// Paxos does not reissue an authorization, so an outage must not cost one it already signed.
const AUTHORIZATION_KEY = 'paxosPathAuthorization:v0'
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

/** Call only with an attestation that readPaxosPathClaim accepted for this burn. */
export function savePaxosPathAuthorization(attestation: PaxosPathAttestation): void {
  try {
    paxosPathStorage.setItem(AUTHORIZATION_KEY, attestation)
  } catch {
    // Best effort: without it, a claim needs Paxos to answer.
  }
}

/** Untrusted until readPaxosPathClaim has checked it against the burn again. */
export function savedPaxosPathAuthorization(burn: PaxosPathBurn): PaxosPathAttestation | null {
  const saved = attestationSchema.safeParse(paxosPathStorage.getItem(AUTHORIZATION_KEY, null))
  if (!saved.success || saved.data.status !== 'SIGNED') return null
  return saved.data.receipt.toLowerCase() === burn.receipt.toLowerCase() ? saved.data : null
}

export function readPaxosPathClaim(
  attestation: PaxosPathAttestation,
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
): PaxosPathClaim {
  const { witness_payload: payload, witness_signature: witnessSignature, authorization } = attestation
  if (!payload || !witnessSignature || !authorization) throw new Error('Paxos returned an incomplete attestation')
  const expiresAt = Math.floor(Date.parse(authorization.expires_at) / 1000)
  const valid = [
    size(payload) === 129,
    size(witnessSignature) === 65,
    size(authorization.authorizer_signature) === 65,
    // The payload must hash to the receipt this wallet's burn emitted.
    paxosPathReceipt(payload) === burn.receipt.toLowerCase(),
    slice(payload, 21, 37).toLowerCase() === burn.nonce.toLowerCase(),
    // Paxos authorizes the full burned amount and deducts its fee only when it delivers.
    // A self-claim must never mint less than was burned.
    parsePaxosPathDecimal(authorization.mint_amount) === BigInt(transfer.amount),
    Number.isSafeInteger(expiresAt) && expiresAt > 0,
  ].every(Boolean)
  if (!valid) throw new Error('Paxos attestation does not match the saved bridge')
  return {
    payload,
    witnessSignature,
    attestorSignature: authorization.authorizer_signature,
    mintAmount: BigInt(transfer.amount),
    expiresAt,
    nonce: burn.nonce,
  }
}

export function paxosPathStoppedText({ status, status_details: details }: PaxosPathAttestation): string {
  const support = 'Contact Paxos Support and quote the receipt below. Save it before you dismiss this transfer.'
  if (status === 'EXPIRED')
    return `The Paxos mint authorization expired before delivery, and Paxos does not issue a new one on request. ${support}`
  // Paxos: treat a code you do not recognize as UNABLE_TO_PROCESS.
  const code = details?.code && FAILURE_CODES.includes(details.code) ? details.code : FAILURE_CODES[0]
  return `Paxos will not complete this transfer (${code}). The burn is not reversed and the funds are not returned. ${support}`
}
