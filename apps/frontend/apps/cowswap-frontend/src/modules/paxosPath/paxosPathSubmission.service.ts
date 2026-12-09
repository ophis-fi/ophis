import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { BaseError, decodeFunctionData, UserRejectedRequestError, type Hex, type WalletClient } from 'viem'

import { PAXOS_PATH_STORAGE_KEY, paxosPathStorage, paxosPathTransferSchema } from './paxosPath.atoms'
import {
  PAXOS_PATH_OWNER_ONLY,
  paxosPathClient,
  paxosPathReceipt,
  type PaxosPathQuote,
  type PaxosPathTransfer,
} from './paxosPath.service'
import { forgetPaxosPathKept, keptPaxosPathBurn } from './paxosPathAttestation.service'
import {
  matchesPaxosPathHeldNonce,
  paxosPathBurnStatus,
  paxosPathHeldNonce,
  paxosPathSourceStatus,
  paxosPathTxReceipt,
} from './paxosPathSource.service'
import { getPaxosPathStatus } from './paxosPathStatus.service'
import { burnPaxosPath, claimPaxosPath } from './paxosPathWallet.service'

type Persist = (value: PaxosPathTransfer | null) => void

const HASH = /^0x[a-fA-F0-9]{64}$/

/** Only a rejection the wallet states explicitly proves that nothing was signed. */
export function isExplicitPaxosPathRejection(error: unknown): boolean {
  if (error instanceof BaseError)
    return error.walk((cause) => cause instanceof UserRejectedRequestError) instanceof UserRejectedRequestError
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 4001
}

// The atom takes a value before storage does, and storage may drop a write without a word, as
// when access to it is revoked: a value reaches the card only once storage holds it.
const durable =
  (persist: Persist): Persist =>
  (value) => {
    paxosPathStorage.setItem(PAXOS_PATH_STORAGE_KEY, value)
    if (JSON.stringify(paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)) !== JSON.stringify(value))
      throw new Error('Unable to save bridge recovery details. Nothing was signed.')
    persist(value)
  }

function matchesSavedTransfer(value: unknown, expected: PaxosPathTransfer): boolean {
  const saved = paxosPathTransferSchema.safeParse(value)
  // Parsing gives both objects schema order, and JSON drops undefined keys as persistence does.
  return saved.success && JSON.stringify(saved.data) === JSON.stringify(paxosPathTransferSchema.parse(expected))
}

// Every journal mutation shares one cross-tab lock. A stale tab must never erase or
// overwrite a newer transfer while an RPC response or a wallet signature is pending.
async function withJournalLock(action: () => Promise<void>, busy: string): Promise<void> {
  if (!navigator.locks) throw new Error('Please use a current browser to bridge')
  await navigator.locks.request('ophisPaxosPathBurn', { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error(busy)
    await action()
  })
}

export async function updatePaxosPathTransfer(
  expected: PaxosPathTransfer,
  update: () => Promise<PaxosPathTransfer | null>,
  persist: Persist,
): Promise<void> {
  await withJournalLock(async () => {
    if (!matchesSavedTransfer(await paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null), expected))
      throw new Error('Bridge details changed in another tab. Refresh before continuing.')
    durable(persist)(await update())
  }, 'Another tab is updating this bridge. Wait and try again.')
}

export async function submitPaxosPathBurn(
  wallet: WalletClient,
  quote: PaxosPathQuote,
  persist: Persist,
  assertCurrent: () => void,
): Promise<void> {
  const pendingMessage = 'A bridge is already pending. Resume it before starting another.'
  const save = durable(persist)
  await withJournalLock(async () => {
    // Whatever it holds, even unreadable, a journal that is not empty is occupied.
    if ((await paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)) !== null) throw new Error(pendingMessage)
    let pending: PaxosPathTransfer | undefined
    let signatureRequested = false
    const beforeSignature = async (nonce: number): Promise<void> => {
      assertCurrent()
      pending = { ...quote, sourceNonce: nonce }
      save(pending)
      if (!matchesSavedTransfer(await paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null), pending))
        throw new Error('Unable to save bridge recovery details. Nothing was signed.')
      assertCurrent()
      signatureRequested = true
    }
    try {
      const burnHash = await burnPaxosPath(wallet, quote, beforeSignature)
      if (!pending || !HASH.test(burnHash))
        throw new Error('Wallet returned no valid source hash. Check wallet activity to resume.')
      try {
        save({ ...pending, burnHash, sentAt: Date.now() })
      } catch {
        throw new Error(`Bridge submitted. Save this source hash to resume: ${burnHash}`)
      }
    } catch (caught) {
      // Nothing reached the wallet, or the wallet states it signed nothing.
      if (pending && (!signatureRequested || isExplicitPaxosPathRejection(caught))) save(null)
      throw caught
    }
  }, pendingMessage)
}

// Pasted, a hash is marked as such, unless it is the one already saved: it keeps its standing.
function pastedMark(transfer: PaxosPathTransfer, hash: Hex): true | undefined {
  return hash.toLowerCase() === transfer.burnHash?.toLowerCase() ? transfer.recovered : true
}

export async function resumePaxosPathTransfer(transfer: PaxosPathTransfer, value: string): Promise<PaxosPathTransfer> {
  if (!HASH.test(value)) throw new Error('Enter the source burn transaction hash')
  const hash = value as Hex
  // The saved transaction first, and an unreadable one stops here: only it says whether a burn is
  // confirmed already, which is never replaced, or which nonce to look at next.
  const saved = keptPaxosPathBurn(transfer) ?? (await paxosPathSourceStatus(transfer))
  if (!('text' in saved)) throw new Error('This bridge is already confirmed on the source network.')
  const receipt = await paxosPathTxReceipt(transfer.source, hash)
  if (!receipt) throw new Error('Transaction is not confirmed yet. Check again shortly.')
  // Read the owner's held nonce or the sponsor's receipt again before accepting a replacement.
  // Final, the revert of the wallet's own burn settles it: a resent burn can then be attached.
  const held = saved.outcome === 'notBurned' ? null : await paxosPathHeldNonce(transfer)
  if (held !== null && !(await matchesPaxosPathHeldNonce(transfer, hash, held)))
    throw new Error(
      `This transfer follows the transaction your wallet returned, with nonce ${held}. Paste a transaction with that nonce, such as its speed-up or cancellation, once confirmed.`,
    )
  const resumed: PaxosPathTransfer = {
    ...transfer,
    sourceNonce: held ?? saved.nextNonce ?? transfer.sourceNonce,
    burnHash: hash,
    recovered: pastedMark(transfer, hash),
  }
  // Throws unless the hash is this burn or the owner's transaction at the saved nonce, checked
  // against the receipt read above: nothing unchecked enters the journal.
  await paxosPathBurnStatus(resumed, hash, receipt)
  return resumed
}

// Every claim shares one selector: only its payload says which burn it mints.
function isClaimOf(input: Hex, receipt: Hex): boolean {
  try {
    const call = decodeFunctionData({ abi: PAXOS_PATH_ABI, data: input })
    return (
      call.functionName === 'completeSend' && paxosPathReceipt(call.args[0]).toLowerCase() === receipt.toLowerCase()
    )
  } catch {
    return false
  }
}

// Paxos: a mint is safe to retry, because the messenger mints a transfer once. So an earlier
// attempt never locks the claim, whatever became of it. A new one is refused only while this
// wallet still has a transaction in flight on the destination: the wallet allocates the
// nonce, and the new claim would wait behind it. A failed lookup never blocks a claim.
async function assertNothingInFlight(transfer: PaxosPathTransfer): Promise<void> {
  const { chain } = paxosPathNetwork(transfer.destination)
  const client = paxosPathClient(transfer.destination)
  const [mined, pending] = await Promise.all(
    (['latest', 'pending'] as const).map((blockTag) =>
      client.getTransactionCount({ address: transfer.owner, blockTag }),
    ),
  ).catch(() => [0, 0])
  if (pending > mined)
    throw new Error(
      `Your wallet still has a transaction pending on ${chain.name}. Wait for it, or speed it up in your wallet: a new claim would wait behind it.`,
    )
}

/** The transfer to save once the wallet returns. Before, only the request is recorded: a repeated claim can only cost gas. */
export async function claimPaxosPathTransfer(
  wallet: WalletClient,
  transfer: PaxosPathTransfer,
  persist: Persist,
): Promise<PaxosPathTransfer> {
  const latest = await getPaxosPathStatus(transfer)
  if (latest.outcome) return transfer
  if (!latest.claim) throw new Error(`Nothing to claim right now. ${latest.text}`)
  await assertNothingInFlight(transfer)
  // Recorded before the wallet is asked: a claim it sends without returning the hash may be the
  // mint, and only finality settles the transfer then.
  const requested: PaxosPathTransfer = { ...transfer, mintHash: undefined, claimRequested: true }
  durable(persist)(requested)
  const mintHash = await claimPaxosPath(wallet, transfer, latest.claim).catch((error: unknown) => {
    // The wallet states it sent nothing: the request leaves no trace.
    if (isExplicitPaxosPathRejection(error)) durable(persist)(transfer)
    throw error
  })
  if (!HASH.test(mintHash)) throw new Error('Check wallet activity and paste the destination claim hash.')
  const sent = { ...requested, mintHash }
  try {
    durable(persist)(sent)
  } catch {
    throw new Error(`Claim sent. Save this destination claim hash to resume: ${mintHash}`)
  }
  return sent
}

export async function resumePaxosPathClaim(transfer: PaxosPathTransfer, value: string): Promise<PaxosPathTransfer> {
  if (!HASH.test(value)) throw new Error('Enter the destination claim transaction hash')
  const mintHash = value as Hex
  if (!(await paxosPathTxReceipt(transfer.destination, mintHash)))
    throw new Error('Destination transaction is not confirmed yet. Check again shortly.')
  const burn = keptPaxosPathBurn(transfer) ?? (await paxosPathSourceStatus(transfer))
  if ('text' in burn) throw new Error('The source burn is not confirmed')
  const transaction = await paxosPathClient(transfer.destination).getTransaction({ hash: mintHash })
  // Anyone may submit the mint, with any nonce. Only its payload says which burn it delivers.
  const { messenger } = paxosPathNetwork(transfer.destination)
  if (!areAddressesEqual(transaction.to, messenger) || !isClaimOf(transaction.input, burn.receipt))
    throw new Error('Transaction is not a claim of this bridge')
  return { ...transfer, mintHash }
}

/**
 * Releases the journal, and with it the next burn. Never on the status the card last showed:
 * the chains and Paxos are read again at that moment, under the journal lock.
 */
export async function finishPaxosPathTransfer(
  transfer: PaxosPathTransfer,
  persist: Persist,
  /** The connected wallet started the transfer. */
  byOwner: boolean,
  acknowledgedStale = false,
): Promise<void> {
  await updatePaxosPathTransfer(
    transfer,
    async () => {
      const latest = await getPaxosPathStatus(transfer)
      if (acknowledgedStale && latest.sourceConfirmed)
        throw new Error('Burn confirmed. Review its receipt and current status before closing this transfer.')
      // Without an outcome, only the wallet that started the transfer shows that no request of it is left.
      if (!latest.outcome && latest.abandonable && !byOwner) throw new Error(PAXOS_PATH_OWNER_ONLY)
      if (!latest.outcome && (!latest.abandonable || (latest.abandonable === 'stale' && !acknowledgedStale)))
        throw new Error(`This transfer cannot be dismissed yet. ${latest.text}`)
      forgetPaxosPathKept(transfer)
      return null
    },
    persist,
  )
}
