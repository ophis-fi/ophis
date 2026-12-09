import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { PAXOS_PATH_ABI, PAXOS_PATH_ASSETS, PAXOS_PATH_AUTO_DELIVERY, paxosPathNetwork } from 'entities/paxosPath'
import {
  parseEventLogs,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Hex,
  type Transaction,
  type TransactionReceipt,
} from 'viem'

import { paxosPathBurnData, paxosPathClient, paxosPathRecipient, type PaxosPathTransfer } from './paxosPath.service'
import { keepPaxosPathBurn, type PaxosPathBurn } from './paxosPathAttestation.service'

/** No confirmed burn: still waiting for one, or, with an outcome, proven never to have happened. */
export interface PaxosPathNoBurn {
  text: string
  /** Only the burn itself, reverted and final, proves that nothing was bridged. */
  outcome?: 'notBurned'
  /** Nothing visible is left of the bridge. Not a proof: see notBurned. */
  abandonable?: true
  sourceConfirmed: false
  /** The saved nonce went to another transaction and the wallet sent more after it: the nonce to check next. */
  nextNonce?: number
}

const waiting: PaxosPathNoBurn = { text: 'Waiting for the source transaction', sourceConfirmed: false }
const DROPPED_AFTER_MS = 15 * 60_000

/** Some wallets send privately: the network does not see such a transaction for minutes, until it lands. */
function isPaxosPathSendRecent(transfer: PaxosPathTransfer): boolean {
  return Date.now() - (transfer.sentAt ?? transfer.quotedAt) < DROPPED_AFTER_MS
}

export async function paxosPathTxReceipt(chainId: number, transactionHash: Hex): Promise<TransactionReceipt | null> {
  try {
    return await paxosPathClient(chainId).getTransactionReceipt({ hash: transactionHash })
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return null
    throw error
  }
}

export async function isPaxosPathFinalized(chainId: number, receipt: TransactionReceipt): Promise<boolean> {
  const client = paxosPathClient(chainId)
  const finalized = await client.getBlock({ blockTag: 'finalized' })
  if (finalized.number === null || finalized.number < receipt.blockNumber) return false
  const canonical = await client.getBlock({ blockNumber: receipt.blockNumber })
  return canonical.hash === receipt.blockHash
}

/** Neither the saved burn nor the owner's transaction at the saved nonce. */
class PaxosPathMismatchError extends Error {}

// The plain sendTo the app requests. Trailing bytes, such as builder attribution, do not change what the call does.
function isBurnCall(transaction: Transaction, transfer: PaxosPathTransfer): boolean {
  return (
    areAddressesEqual(transaction.to, paxosPathNetwork(transfer.source).messenger) &&
    transaction.value === 0n &&
    transaction.input.toLowerCase().startsWith(paxosPathBurnData(transfer).toLowerCase())
  )
}

// The hash the wallet returned is this request's own, however it was sent: a wallet can wrap or relay the call,
// as when it upgrades the account in the same transaction (EIP-7702). The messenger's event then shows the burn.
// A revert shows that nothing was burned only for the owner's own transaction carrying the burn call: a sponsor's
// revert can leave the signed request valid, to be sent again.
function isReturnedBurn(transaction: Transaction, transfer: PaxosPathTransfer, receipt: TransactionReceipt): boolean {
  if (receipt.status !== 'reverted') return showsBurn(receipt, transfer)
  return (
    areAddressesEqual(transaction.from, transfer.owner) &&
    transaction.input.toLowerCase().includes(paxosPathBurnData(transfer).slice(2).toLowerCase())
  )
}

// True when the transaction is the saved burn. False when another transaction of the owner
// holds exactly the saved nonce: the burn, if it was sent, carries a later one. Anything else
// proves nothing, and accepting it could unlock a second burn after the first succeeded.
function isSavedBurn(transaction: Transaction, transfer: PaxosPathTransfer, receipt: TransactionReceipt): boolean {
  const { sourceNonce: nonce, recovered } = transfer
  if (!recovered && isReturnedBurn(transaction, transfer, receipt)) return true
  const mismatch = new PaxosPathMismatchError(
    `Transaction does not match the saved bridge. Paste that transaction itself, or the one your wallet sent with nonce ${nonce}.`,
  )
  if (!areAddressesEqual(transaction.from, transfer.owner)) throw mismatch
  const saved = [
    // The wallet allocates the nonce: the saved one is the mined count when the burn was
    // requested, so only an older identical burn sits below it. The hash the wallet returned is
    // this request's own, whatever its nonce, as when a reorg dropped an earlier transaction.
    transaction.nonce >= nonce || !recovered,
    showsBurn(receipt, transfer) || isBurnCall(transaction, transfer),
    // Pasted, a reverted burn may be an older identical one: it stands only for its own nonce.
    !(receipt.status === 'reverted' && recovered),
  ].every(Boolean)
  if (!saved && transaction.nonce !== nonce) throw mismatch
  return saved
}

// Whether the account shows exactly this many transactions, mined and pending alike.
async function hasSent(transfer: PaxosPathTransfer, count: number): Promise<boolean> {
  const client = paxosPathClient(transfer.source)
  const counts = await Promise.all(
    (['latest', 'pending'] as const).map((blockTag) =>
      client.getTransactionCount({ address: transfer.owner, blockTag }),
    ),
  )
  return counts.every((sent) => sent === count)
}

// A reorg must not restore the burn after the UI allows a new transfer, so nothing here is
// concluded before finality. A reverted burn is the burn itself: proof that nothing was
// bridged. Another transaction at the saved nonce proves nothing, because the wallet
// allocates its own nonce: a request can still be open in the wallet, and a transaction can
// wait in a private mempool. With nothing else visible from the account, mined or pending,
// the transfer becomes abandonable. That is never an outcome: the user, who sees the wallet,
// decides, and the journal is released only on a fresh read.
async function notBurned(
  transfer: PaxosPathTransfer,
  receipt: TransactionReceipt,
  reverted: boolean,
): Promise<PaxosPathNoBurn> {
  if (!(await isPaxosPathFinalized(transfer.source, receipt)))
    return { ...waiting, text: 'Waiting for the source transaction outcome to become final' }
  if (reverted)
    return { ...waiting, outcome: 'notBurned', text: 'The source transaction reverted. No tokens were bridged.' }
  const next = transfer.sourceNonce + 1
  if (await hasSent(transfer, next))
    return {
      ...waiting,
      abandonable: true,
      text: `Nonce ${transfer.sourceNonce} did not bridge anything, and the network shows nothing else from your wallet since. It cannot show a bridge request still open in your wallet, or a transaction sent privately.`,
    }
  return {
    ...waiting,
    nextNonce: next,
    text: `Nonce ${transfer.sourceNonce} did not bridge anything, and your wallet sent more after it. Paste the hash of its transaction with nonce ${next} once that is confirmed.`,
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

function showsBurn(receipt: TransactionReceipt, transfer: PaxosPathTransfer): boolean {
  try {
    readBurn(receipt, transfer)
    return true
  } catch {
    return false
  }
}

/**
 * What the confirmed transaction at `hash` says about the saved burn, from this receipt alone: a
 * second read could hit an endpoint that lags. Throws unless it is the burn, or the owner's
 * transaction at the saved nonce. A burn final on the source network is kept for good.
 */
export async function paxosPathBurnStatus(
  transfer: PaxosPathTransfer,
  hash: Hex,
  receipt: TransactionReceipt,
): Promise<PaxosPathNoBurn | PaxosPathBurn> {
  const transaction = await paxosPathClient(transfer.source).getTransaction({ hash })
  const reverted = receipt.status === 'reverted'
  if (!isSavedBurn(transaction, transfer, receipt)) return notBurned(transfer, receipt, false)
  if (reverted) return notBurned(transfer, receipt, true)
  const burn = readBurn(receipt, transfer)
  if (await isPaxosPathFinalized(transfer.source, receipt).catch(() => false)) keepPaxosPathBurn(transfer, burn)
  return burn
}

// No usable hash. With nothing from the account at or after the saved nonce, mined or pending,
// the chain shows no bridge, as after a wallet error before broadcast: abandonable.
async function unsentStatus(transfer: PaxosPathTransfer): Promise<PaxosPathNoBurn> {
  return (await hasSent(transfer, transfer.sourceNonce))
    ? {
        ...waiting,
        abandonable: true,
        text: `The network shows no transaction from your wallet with nonce ${transfer.sourceNonce} or later. It cannot show a bridge request still open in your wallet, or a transaction sent privately.`,
      }
    : { ...waiting, text: 'Check your wallet activity and paste the burn transaction hash to resume.' }
}

// Pending, a transaction is known to the network. Dropped, it is not, and nothing will mine it.
async function isKnown(chainId: number, hash: Hex): Promise<boolean> {
  try {
    await paxosPathClient(chainId).getTransaction({ hash })
    return true
  } catch (error) {
    if (error instanceof TransactionNotFoundError) return false
    throw error
  }
}

// The transaction the wallet returned pins its nonce, pending or mined. Unknown to the network, or pasted by the
// user, it pins nothing: the source rules decide. Sent by a sponsor, its nonce counts the sponsor's transactions: it
// pins none, but holds its place while pending, as one unseen in its first minutes (sent privately) does.
export async function paxosPathHeldNonce(transfer: PaxosPathTransfer): Promise<number | null> {
  const { source, burnHash, recovered, owner } = transfer
  if (!burnHash || recovered) return null
  try {
    const { from, nonce, blockNumber } = await paxosPathClient(source).getTransaction({ hash: burnHash })
    if (areAddressesEqual(from, owner)) return nonce
    if (blockNumber === null) throw new Error("Your wallet's transaction is still pending: wait for it to confirm.")
    return null
  } catch (error) {
    if (!(error instanceof TransactionNotFoundError)) throw error
    if (isPaxosPathSendRecent(transfer))
      throw new Error(
        'Your wallet returned a transaction the network does not show yet, as happens when it is sent privately. Wait for it, up to 15 minutes, before pasting another.',
      )
    return null
  }
}

// Re-read on every poll until the burn is final: the source chain, not a cached answer, says whether it stands.
export async function paxosPathSourceStatus(transfer: PaxosPathTransfer): Promise<PaxosPathNoBurn | PaxosPathBurn> {
  if (!transfer.burnHash) return unsentStatus(transfer)
  const receipt = await paxosPathTxReceipt(transfer.source, transfer.burnHash)
  // Dropped, the saved hash reads as no hash at all: the counts then say whether anything was sent.
  if (!receipt)
    return isPaxosPathSendRecent(transfer) || (await isKnown(transfer.source, transfer.burnHash))
      ? waiting
      : unsentStatus(transfer)
  // A saved hash that fails the rules, as after a reorg, is no burn of this transfer, and
  // replacing it hides nothing: it reads as no hash at all, so a pasted one can replace it.
  return paxosPathBurnStatus(transfer, transfer.burnHash, receipt).catch((error: unknown) => {
    if (error instanceof PaxosPathMismatchError) return unsentStatus(transfer)
    throw error
  })
}
