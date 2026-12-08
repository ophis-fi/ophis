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

// True when the transaction is the saved call. False when another transaction took the
// saved nonce, which proves the saved call can never be mined. Anything else proves
// nothing, and accepting it could unlock a second burn after the first succeeded.
export function isSavedPaxosPathCall(
  transaction: Transaction,
  owner: Address,
  nonce: number | undefined,
  to: Address,
  data: Hex,
): boolean {
  const mismatch = new Error('Transaction does not match the saved bridge')
  if (nonce === undefined || !areAddressesEqual(transaction.from, owner)) throw mismatch
  const saved = [
    // Some wallets assign their own nonce. An older identical call can still never match.
    transaction.nonce >= nonce,
    areAddressesEqual(transaction.to, to),
    transaction.value === 0n,
    // Trailing bytes, such as builder attribution, do not change what the call does.
    transaction.input.toLowerCase().startsWith(data.toLowerCase()),
  ].every(Boolean)
  if (!saved && transaction.nonce !== nonce) throw mismatch
  return saved
}

// A reorg must not restore the burn after the UI allows a new transfer.
async function notBurned(
  transfer: PaxosPathTransfer,
  receipt: TransactionReceipt,
  text: string,
): Promise<PaxosPathStatus> {
  if (!(await isPaxosPathFinalized(transfer.source, receipt)))
    return { ...waiting, text: 'Waiting for the source transaction outcome to become final' }
  return { ...waiting, outcome: 'notBurned', text }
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
    return notBurned(
      transfer,
      receipt,
      'The saved nonce was used by another transaction. This bridge was not submitted.',
    )
  if (receipt.status === 'reverted')
    return notBurned(transfer, receipt, 'The source transaction reverted. No tokens were bridged.')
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

async function destinationStatus(
  transfer: PaxosPathTransfer,
  burn: PaxosPathBurn,
  attestation: PaxosPathAttestation,
  recorded: PaxosPathStatus,
): Promise<PaxosPathStatus> {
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
  const claim = readPaxosPathClaim(attestation, transfer, burn)
  const ready: PaxosPathStatus = {
    ...recorded,
    claim,
    claimUrgent: claim.expiresAt - Date.now() / 1000 < CLAIM_URGENT_SECONDS,
    text: 'Paxos signed the transfer and is delivering your tokens.',
  }
  return claimStatus(transfer, ready, claimReceipt)
}

export async function getPaxosPathStatus(transfer: PaxosPathTransfer): Promise<PaxosPathStatus> {
  const burn = await paxosPathSourceStatus(transfer)
  if ('text' in burn) return burn
  const recorded: PaxosPathStatus = {
    text: 'Burn confirmed. Waiting for Paxos to record it.',
    sourceConfirmed: true,
    receipt: burn.receipt,
  }
  const attestation = await getPaxosPathAttestation(transfer, burn)
  if (!attestation) return recorded
  const { status } = attestation
  if (status === 'FAILED' || status === 'EXPIRED')
    return { ...recorded, outcome: 'stopped', text: paxosPathStoppedText(attestation) }
  if (status !== 'SIGNED' && status !== 'COMPLETED')
    return { ...recorded, text: 'Paxos recorded the burn. Waiting for its attestation.' }
  return destinationStatus(transfer, burn, attestation, recorded)
}
