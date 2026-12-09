import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { type BlockTag, type Hex, type TransactionReceipt } from 'viem'

import { paxosPathClient, type PaxosPathTransfer } from './paxosPath.service'
import {
  getPaxosPathAttestation,
  keepPaxosPathAuthorization,
  keptPaxosPathBurn,
  paxosPathStoppedText,
  readPaxosPathClaim,
  savedPaxosPathAuthorization,
  type PaxosPathAttestation,
  type PaxosPathBurn,
  type PaxosPathClaim,
} from './paxosPathAttestation.service'
import {
  isPaxosPathFinalized,
  isStalePaxosPathSource,
  paxosPathSourceStatus,
  paxosPathTxReceipt,
} from './paxosPathSource.service'

// Paxos: mint yourself when an auto-delivery transfer is still unminted this close to expiry.
const CLAIM_URGENT_SECONDS = 30 * 60
// After these, Paxos issues nothing further for the burn.
const FINAL = ['COMPLETED', 'FAILED', 'EXPIRED']

export interface PaxosPathStatus {
  text: string
  /** completed: delivered. notBurned: nothing left the wallet. stopped: burned, and Paxos will not deliver. */
  outcome?: 'completed' | 'notBurned' | 'stopped'
  /** Never an outcome: the chain shows no burn, yet cannot rule one out. Only the user, who sees the wallet, can. */
  abandonable?: boolean | 'stale'
  sourceConfirmed: boolean
  receipt?: Hex
  mintHash?: Hex
  claim?: PaxosPathClaim
  claimPending?: boolean
  claimUrgent?: boolean
  /** The destination shows the mint, not final yet: a claim sent elsewhere can be attached to settle it. */
  mintUnconfirmed?: true
  /** Paxos gave no usable answer: news of nothing. A later read keeps the last status on screen. */
  paxosUnavailable?: true
}

function recordedStatus(burn: PaxosPathBurn): PaxosPathStatus {
  return { text: 'Burn confirmed. Waiting for Paxos to record it.', sourceConfirmed: true, receipt: burn.receipt }
}

function completedStatus(burn: PaxosPathBurn, mintHash: Hex | undefined): PaxosPathStatus {
  return { ...recordedStatus(burn), mintHash, outcome: 'completed', text: 'Tokens received. Bridge complete.' }
}

function isSpent(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  at: { blockTag: BlockTag } | { blockNumber: bigint },
): Promise<boolean> {
  return paxosPathClient(transfer.destination).readContract({
    address: paxosPathNetwork(transfer.destination).messenger,
    abi: PAXOS_PATH_ABI,
    functionName: 'usedNonces',
    args: [burn.nonce],
    ...at,
  })
}

// Nothing mints after the expiry: a finalized block past it settles an unspent nonce for good.
async function isPastFinalized(transfer: PaxosPathTransfer, expiresAt: number): Promise<boolean> {
  const finalized = await paxosPathClient(transfer.destination)
    .getBlock({ blockTag: 'finalized' })
    .catch(() => null)
  return !!finalized && Number(finalized.timestamp) > expiresAt
}

// For endpoints that keep no state as far back as the finalized block. A mint is final once this
// wallet's own successful claim is in a finalized block, or once a finalized block is past the
// authorization's expiry, since nothing mints after it. A claim sped up in the wallet, a lagging
// endpoint or a reorg under way shows no receipt, and so confirms nothing. Neither does a failed read.
async function isMintFinal(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  claimed: TransactionReceipt | null,
): Promise<boolean> {
  if (claimed && (await isPaxosPathFinalized(transfer.destination, claimed).catch(() => false))) return true
  const saved = savedPaxosPathAuthorization(transfer, burn)
  return !!saved && (await isPastFinalized(transfer, readPaxosPathClaim(saved, transfer, burn).expiresAt))
}

// A claim of this wallet's own, successful, pending, sped up or sent without its hash coming back,
// may be the mint: Paxos's word is then no evidence. One known to have reverted lost to Paxos.
function isOwnClaimOpen(transfer: PaxosPathTransfer, claimReceipt: TransactionReceipt | null | undefined): boolean {
  return !!(transfer.mintHash || transfer.claimRequested) && claimReceipt?.status !== 'reverted'
}

// The latest block shows the mint. Paxos's COMPLETED confirms it, and so does the finalized
// block when Paxos stays on another status, such as EXPIRED after a claim that landed just in time.
async function deliveredStatus(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  attestation: PaxosPathAttestation,
  claimReceipt: TransactionReceipt | null | undefined,
): Promise<PaxosPathStatus> {
  const { messenger } = paxosPathNetwork(transfer.destination)
  // A claim that lost the race to Paxos reverted: it is neither the delivery nor its proof.
  const claimed =
    claimReceipt?.status === 'success' && areAddressesEqual(claimReceipt.to, messenger) ? claimReceipt : null
  const settled =
    (attestation.status === 'COMPLETED' && !isOwnClaimOpen(transfer, claimReceipt)) ||
    (await isSpent(transfer, burn, { blockTag: 'finalized' }).catch(() => isMintFinal(transfer, burn, claimed)))
  const mintHash = claimed ? transfer.mintHash : attestation.destination_tx_hash
  return settled
    ? completedStatus(burn, mintHash)
    : {
        ...recordedStatus(burn),
        mintHash,
        mintUnconfirmed: true,
        text: 'Tokens delivered. Waiting for final confirmation.',
      }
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

function readyText(status: string, saved: boolean): string {
  if (status === 'COMPLETED')
    return 'Paxos reports delivery, but the destination network does not show it and the authorization expires soon. Claim it yourself.'
  if (status !== 'SIGNED')
    return 'Paxos reports that it will not deliver this transfer, but its signed authorization, saved in this browser, has not expired. You can still claim.'
  return saved
    ? 'Paxos is not reporting this transfer right now. Its signed authorization is saved in this browser, so you can still claim.'
    : 'Paxos signed the transfer and is delivering your tokens.'
}

// Not delivered at the block read: what is left to do in the time left on the authorization.
function undeliveredStatus(
  burn: PaxosPathBurn,
  attestation: PaxosPathAttestation,
  claim: PaxosPathClaim | null,
  remaining: number,
  saved: boolean,
): PaxosPathStatus {
  const recorded = recordedStatus(burn)
  // Paxos reports delivery: the claim waits for the last half hour of the authorization. Past its
  // expiry, nothing can mint any more, whatever Paxos reports: stopped, as for any other status.
  if (attestation.status === 'COMPLETED' && (!claim || remaining >= CLAIM_URGENT_SECONDS))
    return { ...recorded, text: 'Paxos reports delivery. Waiting for the destination network to confirm it.' }
  if (!claim || remaining <= 0)
    return { ...recorded, outcome: 'stopped', text: paxosPathStoppedText(claim ? { status: 'EXPIRED' } : attestation) }
  return {
    ...recorded,
    claim,
    // Paxos has stopped or reports a delivery the chain does not show: the claim is the way left.
    claimUrgent: remaining < CLAIM_URGENT_SECONDS || attestation.status !== 'SIGNED',
    text: readyText(attestation.status, saved),
  }
}

async function destinationStatus(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  attestation: PaxosPathAttestation,
  saved: boolean,
): Promise<PaxosPathStatus> {
  // The clock and the nonce of one block: a nonce still unspent in a block past the expiry can
  // never be spent. A claim mined after that block shows as pending, never as lost.
  const block = await paxosPathClient(transfer.destination).getBlock()
  // Unreadable, an earlier claim's receipt is unknown, not failed: the nonce and the authorization still decide.
  const claimReceipt = transfer.mintHash
    ? await paxosPathTxReceipt(transfer.destination, transfer.mintHash).catch(() => undefined)
    : undefined
  // Paxos's COMPLETED alone is never completion: the destination messenger must have spent the nonce.
  if (await isSpent(transfer, burn, { blockNumber: block.number }))
    return deliveredStatus(transfer, burn, attestation, claimReceipt)
  // Only the nonce and the destination clock end an authorization, never Paxos's own word: one
  // saved before Paxos gave up stays claimable until it expires. Paxos does not reissue it.
  const authorization = attestation.status === 'SIGNED' ? attestation : savedPaxosPathAuthorization(transfer, burn)
  const claim = authorization && readPaxosPathClaim(authorization, transfer, burn)
  // At the expiry itself a claim sent now lands in a later block, and the wallet refuses it: none
  // is offered. A block at the expiry may still hold a mint: finality settles it, below.
  const remaining = claim ? claim.expiresAt - Number(block.timestamp) : -1
  const status = undeliveredStatus(burn, attestation, claim, remaining, saved)
  if (status.claim) return claimStatus(transfer, status, claimReceipt)
  // Expired in the latest block only, the outcome can still change: a reorg may bring back a
  // claim mined in time. A finalized block past the expiry settles it.
  return claim && status.outcome && !(await isPastFinalized(transfer, claim.expiresAt))
    ? {
        ...recordedStatus(burn),
        text: 'The authorization has expired. Waiting for the destination network to confirm that no claim landed in time.',
      }
    : status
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
  // Signed, yet not for this burn: an unusable answer, never acted on.
  if (live?.status === 'SIGNED') throw new Error('Paxos attestation does not match the saved bridge')
  return { attestation: live, saved: false }
}

export async function getPaxosPathStatus(transfer: PaxosPathTransfer): Promise<PaxosPathStatus> {
  // Paxos signs a burn only once it is final, so the authorization kept for it binds the burn
  // for good: a source network out of reach never costs the claim.
  const burn = keptPaxosPathBurn(transfer) ?? (await paxosPathSourceStatus(transfer))
  if ('text' in burn) return isStalePaxosPathSource(transfer, burn) ? { ...burn, abandonable: 'stale' } : burn
  const found = await attestationOrSaved(transfer, burn).catch((error: Error) => error)
  if (!(found instanceof Error) && found.attestation && [...FINAL, 'SIGNED'].includes(found.attestation.status))
    return destinationStatus(transfer, burn, found.attestation, found.saved)
  // Paxos has nothing to act on: not visible yet, an earlier status, or out of reach. A delivery
  // made while this browser was away still shows on the destination's finalized block.
  if (await isSpent(transfer, burn, { blockTag: 'finalized' }).catch(() => false))
    return completedStatus(burn, undefined)
  // Paxos out of reach, or unreadable: the confirmed burn and its receipt still show.
  if (found instanceof Error)
    return {
      ...recordedStatus(burn),
      paxosUnavailable: true,
      text: 'Burn confirmed. Paxos gave no usable answer just now. This page keeps checking.',
    }
  if (!found.attestation) return recordedStatus(burn)
  return { ...recordedStatus(burn), text: 'Paxos recorded the burn. Waiting for its attestation.' }
}
