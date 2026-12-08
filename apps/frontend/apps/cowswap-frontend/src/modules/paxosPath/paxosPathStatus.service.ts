import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { type BlockTag, type Hex, type TransactionReceipt } from 'viem'

import { paxosPathClient, type PaxosPathTransfer } from './paxosPath.service'
import {
  getPaxosPathAttestation,
  keepPaxosPathAuthorization,
  paxosPathStoppedText,
  readPaxosPathClaim,
  savedPaxosPathAuthorization,
  type PaxosPathAttestation,
  type PaxosPathBurn,
  type PaxosPathClaim,
} from './paxosPathAttestation.service'
import { paxosPathSourceStatus, paxosPathTxReceipt } from './paxosPathSource.service'

// Paxos: mint yourself when an auto-delivery transfer is still unminted this close to expiry.
const CLAIM_URGENT_SECONDS = 30 * 60
// After these, Paxos issues nothing further for the burn.
const FINAL = ['COMPLETED', 'FAILED', 'EXPIRED']

export interface PaxosPathStatus {
  text: string
  /** completed: delivered. notBurned: nothing left the wallet. stopped: burned, and Paxos will not deliver. */
  outcome?: 'completed' | 'notBurned' | 'stopped'
  /** Never an outcome: the chain shows no burn, yet cannot rule one out. Only the user, who sees the wallet, can. */
  abandonable?: boolean
  sourceConfirmed: boolean
  receipt?: Hex
  mintHash?: Hex
  claim?: PaxosPathClaim
  claimPending?: boolean
  claimUrgent?: boolean
}

function recordedStatus(burn: PaxosPathBurn): PaxosPathStatus {
  return { text: 'Burn confirmed. Waiting for Paxos to record it.', sourceConfirmed: true, receipt: burn.receipt }
}

function isSpent(transfer: PaxosPathTransfer, burn: PaxosPathBurn, blockTag: BlockTag): Promise<boolean> {
  return paxosPathClient(transfer.destination).readContract({
    address: paxosPathNetwork(transfer.destination).messenger,
    abi: PAXOS_PATH_ABI,
    functionName: 'usedNonces',
    args: [burn.nonce],
    blockTag,
  })
}

// The latest block shows the mint. Paxos's COMPLETED confirms it. When Paxos stays on another
// status, such as EXPIRED after a claim that landed just in time, the finalized block does.
// Some public RPCs keep no state that far back: there, once Paxos has stopped, nothing is left
// to claim and the latest read stands.
async function deliveredStatus(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  attestation: PaxosPathAttestation,
): Promise<PaxosPathStatus> {
  const settled =
    attestation.status === 'COMPLETED' ||
    (await isSpent(transfer, burn, 'finalized').catch(() => attestation.status !== 'SIGNED'))
  const delivered = { ...recordedStatus(burn), mintHash: attestation.destination_tx_hash ?? transfer.mintHash }
  return settled
    ? { ...delivered, outcome: 'completed', text: 'Tokens received. Bridge complete.' }
    : { ...delivered, text: 'Tokens delivered. Waiting for final confirmation.' }
}

function claimStatus(
  transfer: PaxosPathTransfer,
  ready: PaxosPathStatus,
  claimReceipt: TransactionReceipt | null | undefined,
): PaxosPathStatus {
  if (claimReceipt?.status === 'reverted')
    return { ...ready, text: 'The destination transaction did not deliver this transfer. You can claim again.' }
  // Still pending, or mined on an RPC backend ahead of the one that just read the nonce.
  if (transfer.mintHash)
    return { ...ready, mintHash: transfer.mintHash, claimPending: true, text: 'Waiting for destination confirmation' }
  return ready
}

async function destinationStatus(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  attestation: PaxosPathAttestation,
  saved: boolean,
): Promise<PaxosPathStatus> {
  const recorded = recordedStatus(burn)
  // The destination clock first, the nonce after it: a nonce still unspent in a block past
  // the expiry can never be spent.
  const { timestamp } = await paxosPathClient(transfer.destination).getBlock()
  // Receipt first, nonce second: a claim mined between the two reads still reads as delivered.
  const claimReceipt = transfer.mintHash ? await paxosPathTxReceipt(transfer.destination, transfer.mintHash) : undefined
  // Paxos's COMPLETED alone is never completion: the destination messenger must have spent the nonce.
  if (await isSpent(transfer, burn, 'latest')) return deliveredStatus(transfer, burn, attestation)
  if (attestation.status === 'COMPLETED')
    return { ...recorded, text: 'Paxos reports delivery. Waiting for the destination network to confirm it.' }
  // Only after the chain: a claim that landed just before expiry is not a lost transfer.
  if (attestation.status !== 'SIGNED')
    return { ...recorded, outcome: 'stopped', text: paxosPathStoppedText(attestation) }
  const claim = readPaxosPathClaim(attestation, transfer, burn)
  const remaining = claim.expiresAt - Number(timestamp)
  // Paxos does not reissue an authorization: past its expiry there is nothing left to claim,
  // whatever Paxos still reports. Strictly past: a block at the expiry itself may still mint.
  if (remaining < 0) return { ...recorded, outcome: 'stopped', text: paxosPathStoppedText({ status: 'EXPIRED' }) }
  const ready: PaxosPathStatus = {
    ...recorded,
    claim,
    claimUrgent: remaining < CLAIM_URGENT_SECONDS,
    text: saved
      ? 'Paxos is not reporting this transfer right now. Its signed authorization is saved in this browser, so you can still claim.'
      : 'Paxos signed the transfer and is delivering your tokens.',
  }
  return claimStatus(transfer, ready, claimReceipt)
}

// What Paxos says about the burn. Paxos does not reissue an authorization, so only a final
// status, or a signed authorization that belongs to this burn, replaces the one this browser
// kept: Paxos out of reach, an empty lookup, an earlier status or an incomplete answer do not.
async function attestationOrSaved(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
): Promise<{ attestation: PaxosPathAttestation | null; saved: boolean }> {
  const live = await getPaxosPathAttestation(transfer, burn).catch((error: Error) => error)
  if (live && !(live instanceof Error)) {
    if (FINAL.includes(live.status)) return { attestation: live, saved: false }
    // Kept here, before any destination read: a failing destination RPC must not cost it.
    if (live.status === 'SIGNED' && keepPaxosPathAuthorization(live, transfer, burn))
      return { attestation: live, saved: false }
  }
  const attestation = savedPaxosPathAuthorization(transfer, burn)
  if (attestation) return { attestation, saved: true }
  if (live instanceof Error) throw live
  return { attestation: live, saved: false }
}

export async function getPaxosPathStatus(transfer: PaxosPathTransfer): Promise<PaxosPathStatus> {
  const burn = await paxosPathSourceStatus(transfer)
  if ('text' in burn) return burn
  const { attestation, saved } = await attestationOrSaved(transfer, burn)
  if (!attestation) return recordedStatus(burn)
  if (attestation.status !== 'SIGNED' && !FINAL.includes(attestation.status))
    return { ...recordedStatus(burn), text: 'Paxos recorded the burn. Waiting for its attestation.' }
  return destinationStatus(transfer, burn, attestation, saved)
}
