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
import { type PaxosPathBurn } from './paxosPathAttestation.service'

/** No confirmed burn: still waiting for one, or, with an outcome, shown never to have happened. */
export interface PaxosPathNoBurn {
  text: string
  outcome?: 'notBurned'
  sourceConfirmed: false
  /** The saved nonce went to another transaction and the wallet sent more after it: the nonce to check next. */
  nextNonce?: number
}

const waiting: PaxosPathNoBurn = { text: 'Waiting for the source transaction', sourceConfirmed: false }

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
): Promise<PaxosPathNoBurn> {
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
export async function paxosPathSourceStatus(transfer: PaxosPathTransfer): Promise<PaxosPathNoBurn | PaxosPathBurn> {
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
