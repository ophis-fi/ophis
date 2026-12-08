import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { PAXOS_PATH_ABI, PAXOS_PATH_ASSETS, PAXOS_PATH_AUTO_DELIVERY, paxosPathNetwork } from 'entities/paxosPath'
import {
  parseEventLogs,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
  type Transaction,
  type TransactionReceipt,
} from 'viem'

import { paxosPathBurnData, paxosPathClient, paxosPathRecipient, type PaxosPathTransfer } from './paxosPath.service'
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

// Paxos: mint yourself when an auto-delivery transfer is still unminted this close to expiry.
const CLAIM_URGENT_SECONDS = 30 * 60

export interface PaxosPathStatus {
  text: string
  /** completed: delivered. notBurned: nothing left the wallet. stopped: burned, and Paxos will not deliver. */
  outcome?: 'completed' | 'notBurned' | 'stopped'
  sourceConfirmed: boolean
  /** The saved nonce went to another transaction and the wallet sent more after it: the nonce to check next. */
  nextNonce?: number
  receipt?: Hex
  mintHash?: Hex
  claim?: PaxosPathClaim
  claimPending?: boolean
  claimUrgent?: boolean
}

const waiting: PaxosPathStatus = { text: 'Waiting for the source transaction', sourceConfirmed: false }

export async function paxosPathTxReceipt(chainId: number, transactionHash: Hex): Promise<TransactionReceipt | null> {
  try {
    return await paxosPathClient(chainId).getTransactionReceipt({ hash: transactionHash })
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return null
    throw error
  }
}

async function isPaxosPathFinalized(chainId: number, receipt: TransactionReceipt): Promise<boolean> {
  const client = paxosPathClient(chainId)
  const finalized = await client.getBlock({ blockTag: 'finalized' })
  if (finalized.number === null || finalized.number < receipt.blockNumber) return false
  const canonical = await client.getBlock({ blockNumber: receipt.blockNumber })
  return canonical.hash === receipt.blockHash
}

// True when the transaction is the saved call. False when another transaction of the owner
// holds exactly the saved nonce: the saved call, if it was sent, carries a later one. Anything
// else proves nothing, and accepting it could unlock a second burn after the first succeeded.
export function isSavedPaxosPathCall(
  transaction: Transaction,
  owner: Address,
  nonce: number | undefined,
  to: Address,
  data: Hex,
): boolean {
  const mismatch = new Error(
    nonce === undefined
      ? 'Transaction does not match the saved bridge'
      : `Transaction does not match the saved bridge. Paste that transaction itself, or the one your wallet sent with nonce ${nonce}.`,
  )
  if (nonce === undefined || !areAddressesEqual(transaction.from, owner)) throw mismatch
  const saved = [
    // The wallet allocates the nonce: the saved one is the mined count when the call was
    // requested, so only an older identical call sits below it.
    transaction.nonce >= nonce,
    areAddressesEqual(transaction.to, to),
    transaction.value === 0n,
    // Trailing bytes, such as builder attribution, do not change what the call does.
    transaction.input.toLowerCase().startsWith(data.toLowerCase()),
  ].every(Boolean)
  if (!saved && transaction.nonce !== nonce) throw mismatch
  return saved
}

// A reorg must not restore the burn after the UI allows a new transfer, so nothing here is
// concluded before finality. A reverted burn is the saved call itself. Another transaction
// at the saved nonce rules out that one nonce only, because the wallet allocates its own:
// the burn is ruled out when the account shows nothing after it, mined or pending.
async function notBurned(
  transfer: PaxosPathTransfer,
  receipt: TransactionReceipt,
  reverted: boolean,
): Promise<PaxosPathStatus> {
  if (!(await isPaxosPathFinalized(transfer.source, receipt)))
    return { ...waiting, text: 'Waiting for the source transaction outcome to become final' }
  if (reverted)
    return { ...waiting, outcome: 'notBurned', text: 'The source transaction reverted. No tokens were bridged.' }
  const client = paxosPathClient(transfer.source)
  const counts = await Promise.all(
    (['latest', 'pending'] as const).map((blockTag) =>
      client.getTransactionCount({ address: transfer.owner, blockTag }),
    ),
  )
  const next = transfer.sourceNonce + 1
  if (counts.every((count) => count === next))
    return {
      ...waiting,
      outcome: 'notBurned',
      text: 'The saved nonce was used by another transaction. This bridge was not submitted.',
    }
  return {
    ...waiting,
    nextNonce: next,
    text: `Nonce ${transfer.sourceNonce} was not this bridge, and your wallet sent more after it. Paste the hash of its transaction with nonce ${next} once that is confirmed.`,
  }
}

function readBurn(receipt: TransactionReceipt, transfer: PaxosPathTransfer): PaxosPathBurn {
  const from = paxosPathNetwork(transfer.source)
  const logs = parseEventLogs({ abi: PAXOS_PATH_ABI, eventName: 'CrossChainSendInitiated', logs: receipt.logs }).filter(
    (log) => areAddressesEqual(log.address, from.messenger),
  )
  const [log] = logs
  // Paxos: a successful transaction without this event did not burn through PATH.
  if (!log || logs.length !== 1) throw new Error('The source transaction did not burn through Paxos PATH')
  const { args } = log
  const matches = [
    areAddressesEqual(args.sender, transfer.owner),
    args.sourceChainId === from.pathChainId,
    args.destinationChainId === paxosPathNetwork(transfer.destination).pathChainId,
    args.destinationAddress.toLowerCase() === paxosPathRecipient(transfer.owner),
    args.assetDomainId === PAXOS_PATH_ASSETS[transfer.asset].domain,
    args.canonicalAmount === BigInt(transfer.amount),
    args.features === PAXOS_PATH_AUTO_DELIVERY,
  ].every(Boolean)
  if (!matches) throw new Error('The source burn does not match the saved bridge')
  return { receipt: args.receipt, nonce: args.nonce }
}

// Re-read on every poll: the source chain, not a cached answer, says whether the burn stands.
export async function paxosPathSourceStatus(transfer: PaxosPathTransfer): Promise<PaxosPathStatus | PaxosPathBurn> {
  if (!transfer.burnHash)
    return { ...waiting, text: 'Check your wallet activity and paste the burn transaction hash to resume.' }
  const receipt = await paxosPathTxReceipt(transfer.source, transfer.burnHash)
  if (!receipt) return waiting
  const transaction = await paxosPathClient(transfer.source).getTransaction({ hash: transfer.burnHash })
  const { messenger } = paxosPathNetwork(transfer.source)
  if (!isSavedPaxosPathCall(transaction, transfer.owner, transfer.sourceNonce, messenger, paxosPathBurnData(transfer)))
    return notBurned(transfer, receipt, false)
  if (receipt.status === 'reverted') return notBurned(transfer, receipt, true)
  return readBurn(receipt, transfer)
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
