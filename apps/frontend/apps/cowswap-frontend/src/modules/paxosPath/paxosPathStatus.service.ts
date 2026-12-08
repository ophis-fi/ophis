import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { type Hex, type TransactionReceipt } from 'viem'

import { paxosPathClient, type PaxosPathTransfer } from './paxosPath.service'
import {
  getPaxosPathAttestation,
  paxosPathStoppedText,
  readPaxosPathClaim,
  savedPaxosPathAuthorization,
  savePaxosPathAuthorization,
  type PaxosPathAttestation,
  type PaxosPathBurn,
  type PaxosPathClaim,
} from './paxosPathAttestation.service'
import { paxosPathSourceStatus, paxosPathTxReceipt } from './paxosPathSource.service'

// Paxos: mint yourself when an auto-delivery transfer is still unminted this close to expiry.
const CLAIM_URGENT_SECONDS = 30 * 60

export interface PaxosPathStatus {
  text: string
  /** completed: delivered. notBurned: nothing left the wallet. stopped: burned, and Paxos will not deliver. */
  outcome?: 'completed' | 'notBurned' | 'stopped'
  sourceConfirmed: boolean
  receipt?: Hex
  mintHash?: Hex
  claim?: PaxosPathClaim
  claimPending?: boolean
  claimUrgent?: boolean
}

function claimStatus(
  transfer: PaxosPathTransfer,
  ready: PaxosPathStatus,
  claimReceipt: TransactionReceipt | null | undefined,
): PaxosPathStatus {
  if (claimReceipt === null)
    return { ...ready, mintHash: transfer.mintHash, claimPending: true, text: 'Waiting for destination confirmation' }
  // Mined, yet the nonce is unspent: it reverted, or it was not a claim of this transfer.
  if (claimReceipt)
    return { ...ready, text: 'The destination transaction did not deliver this transfer. You can claim again.' }
  if (transfer.claimNonce === undefined) return ready
  return { ...ready, claimPending: true, text: 'Check wallet activity and paste the destination claim hash to resume.' }
}

function recordedStatus(burn: PaxosPathBurn): PaxosPathStatus {
  return { text: 'Burn confirmed. Waiting for Paxos to record it.', sourceConfirmed: true, receipt: burn.receipt }
}

async function destinationStatus(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  attestation: PaxosPathAttestation,
  unreachable: boolean,
): Promise<PaxosPathStatus> {
  const recorded = recordedStatus(burn)
  // Receipt first, nonce second: a claim mined between the two reads still reads as delivered.
  const claimReceipt = transfer.mintHash ? await paxosPathTxReceipt(transfer.destination, transfer.mintHash) : undefined
  // Read at latest: some public RPCs cannot serve contract state at the finalized tag.
  const minted = await paxosPathClient(transfer.destination).readContract({
    address: paxosPathNetwork(transfer.destination).messenger,
    abi: PAXOS_PATH_ABI,
    functionName: 'usedNonces',
    args: [burn.nonce],
  })
  // Paxos's COMPLETED alone is never completion: the destination messenger must have spent the nonce.
  if (attestation.status === 'COMPLETED' && minted)
    return {
      ...recorded,
      outcome: 'completed',
      mintHash: attestation.destination_tx_hash ?? transfer.mintHash,
      text: 'Tokens received. Bridge complete.',
    }
  if (attestation.status === 'COMPLETED')
    return { ...recorded, text: 'Paxos reports delivery. Waiting for the destination network to confirm it.' }
  if (minted)
    return { ...recorded, mintHash: transfer.mintHash, text: 'Tokens delivered. Waiting for Paxos to confirm.' }
  // Only after the chain: a claim that landed just before expiry is not a lost transfer.
  if (attestation.status !== 'SIGNED')
    return { ...recorded, outcome: 'stopped', text: paxosPathStoppedText(attestation) }
  const claim = readPaxosPathClaim(attestation, transfer, burn)
  if (!unreachable) savePaxosPathAuthorization(attestation)
  const ready: PaxosPathStatus = {
    ...recorded,
    claim,
    claimUrgent: claim.expiresAt - Date.now() / 1000 < CLAIM_URGENT_SECONDS,
    text: unreachable
      ? 'Paxos is not answering. Its signed authorization is saved in this browser, so you can still claim.'
      : 'Paxos signed the transfer and is delivering your tokens.',
  }
  return claimStatus(transfer, ready, claimReceipt)
}

// Paxos does not reissue an authorization: when it cannot be reached, the one this browser
// already verified keeps the claim available. It is checked against the burn again before use.
async function attestationOrSaved(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
): Promise<{ attestation: PaxosPathAttestation | null; unreachable: boolean }> {
  try {
    return { attestation: await getPaxosPathAttestation(transfer, burn), unreachable: false }
  } catch (error) {
    const attestation = savedPaxosPathAuthorization(burn)
    if (!attestation) throw error
    return { attestation, unreachable: true }
  }
}

export async function getPaxosPathStatus(transfer: PaxosPathTransfer): Promise<PaxosPathStatus> {
  const burn = await paxosPathSourceStatus(transfer)
  if ('text' in burn) return burn
  const { attestation, unreachable } = await attestationOrSaved(transfer, burn)
  if (!attestation) return recordedStatus(burn)
  if (!['SIGNED', 'COMPLETED', 'FAILED', 'EXPIRED'].includes(attestation.status))
    return { ...recordedStatus(burn), text: 'Paxos recorded the burn. Waiting for its attestation.' }
  return destinationStatus(transfer, burn, attestation, unreachable)
}
