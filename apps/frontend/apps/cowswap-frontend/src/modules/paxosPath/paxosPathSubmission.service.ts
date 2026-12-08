import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { BaseError, decodeFunctionData, UserRejectedRequestError, type Hex, type WalletClient } from 'viem'

import { PAXOS_PATH_STORAGE_KEY, paxosPathStorage, paxosPathTransferSchema } from './paxosPath.atoms'
import { paxosPathClient, paxosPathReceipt, type PaxosPathQuote, type PaxosPathTransfer } from './paxosPath.service'
import { isSavedPaxosPathCall, paxosPathSourceStatus, paxosPathTxReceipt } from './paxosPathSource.service'
import { getPaxosPathStatus, type PaxosPathStatus } from './paxosPathStatus.service'
import { burnPaxosPath, claimPaxosPath } from './paxosPathWallet.service'

type Persist = (value: PaxosPathTransfer | null) => void

const HASH = /^0x[a-fA-F0-9]{64}$/
// completeSend(bytes,bytes,bytes,uint128,uint64), from the Paxos EVM reference.
const CLAIM_SELECTOR = '0xf0f6381d'

function isExplicitRejection(error: unknown): boolean {
  if (error instanceof BaseError)
    return error.walk((cause) => cause instanceof UserRejectedRequestError) instanceof UserRejectedRequestError
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 4001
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
    persist(await update())
  }, 'Another tab is updating this bridge. Wait and try again.')
}

export async function submitPaxosPathBurn(
  wallet: WalletClient,
  quote: PaxosPathQuote,
  persist: Persist,
  assertCurrent: () => void = () => undefined,
): Promise<void> {
  const pendingMessage = 'A bridge is already pending. Resume it before starting another.'
  await withJournalLock(async () => {
    if (await paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)) throw new Error(pendingMessage)
    let pending: PaxosPathTransfer | undefined
    let signatureRequested = false
    const beforeSignature = async (nonce: number): Promise<void> => {
      assertCurrent()
      pending = { ...quote, sourceNonce: nonce }
      persist(pending)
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
        persist({ ...pending, burnHash })
      } catch {
        throw new Error(`Bridge submitted. Save this source hash to resume: ${burnHash}`)
      }
    } catch (caught) {
      // Only a rejection the wallet states explicitly proves that nothing was broadcast.
      if (pending && (!signatureRequested || isExplicitRejection(caught))) persist(null)
      throw caught
    }
  }, pendingMessage)
}

export async function resumePaxosPathTransfer(transfer: PaxosPathTransfer, value: string): Promise<PaxosPathTransfer> {
  if (!HASH.test(value)) throw new Error('Enter the source burn transaction hash')
  // A saved transaction that is final and is not the bridge moves the search one nonce up.
  // An unreadable one moves nothing: the pasted hash is then checked against the saved nonce.
  const saved = await paxosPathSourceStatus(transfer).catch(() => undefined)
  const sourceNonce = (saved && 'text' in saved && saved.nextNonce) || transfer.sourceNonce
  const resumed = { ...transfer, sourceNonce, burnHash: value as Hex }
  if (!(await paxosPathTxReceipt(transfer.source, resumed.burnHash)))
    throw new Error('Transaction is not confirmed yet. Check again shortly.')
  // Throws unless the hash is this burn or the owner's transaction at the saved nonce.
  await paxosPathSourceStatus(resumed)
  return resumed
}

// A pending claim with a hash has no receipt: a node that still returns it holds it in its
// mempool. A failed lookup never blocks the last chance to claim.
async function isInMempool(chainId: number, transactionHash: Hex): Promise<boolean> {
  try {
    return !!(await paxosPathClient(chainId).getTransaction({ hash: transactionHash }))
  } catch {
    return false
  }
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

// Paxos: a mint is safe to retry, and a lapsed authorization is not reissued. An earlier
// attempt blocks a new one only while there is still time to wait for it.
async function assertClaimAllowed(transfer: PaxosPathTransfer, latest: PaxosPathStatus): Promise<void> {
  if (!latest.claimPending) return
  if (!latest.claimUrgent)
    throw new Error('A destination transaction is already pending. Wait for confirmation or recover its hash.')
  // The wallet allocates the nonce, so a new claim would wait behind one still in the mempool.
  if (transfer.mintHash && (await isInMempool(transfer.destination, transfer.mintHash)))
    throw new Error(
      'Your earlier claim is still pending. Speed it up in your wallet: a new claim would wait behind it.',
    )
}

export async function claimPaxosPathTransfer(
  wallet: WalletClient,
  transfer: PaxosPathTransfer,
  persist: Persist,
): Promise<PaxosPathTransfer> {
  const latest = await getPaxosPathStatus(transfer)
  if (latest.outcome) return transfer
  await assertClaimAllowed(transfer, latest)
  if (!latest.claim) throw new Error('The Paxos attestation is not ready to claim')
  let pending = transfer
  let signatureRequested = false
  try {
    const mintHash = await claimPaxosPath(wallet, transfer, latest.claim, async (nonce) => {
      // The lower bound of the earliest attempt still covers every later one.
      pending = { ...transfer, mintHash: undefined, claimNonce: Math.min(nonce, transfer.claimNonce ?? nonce) }
      persist(pending)
      if (!matchesSavedTransfer(await paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null), pending))
        throw new Error('Unable to save claim recovery details. Nothing was signed.')
      signatureRequested = true
    })
    if (!HASH.test(mintHash)) throw new Error('Check wallet activity and recover the destination claim hash.')
    return { ...pending, mintHash }
  } catch (caught) {
    if (!signatureRequested || isExplicitRejection(caught)) persist(transfer)
    throw caught
  }
}

export async function resumePaxosPathClaim(transfer: PaxosPathTransfer, value: string): Promise<PaxosPathTransfer> {
  if (!HASH.test(value)) throw new Error('Enter the destination claim transaction hash')
  const mintHash = value as Hex
  if (!(await paxosPathTxReceipt(transfer.destination, mintHash)))
    throw new Error('Destination transaction is not confirmed yet. Check again shortly.')
  const burn = await paxosPathSourceStatus(transfer)
  if ('text' in burn) throw new Error('The source burn is not confirmed')
  const transaction = await paxosPathClient(transfer.destination).getTransaction({ hash: mintHash })
  const { messenger } = paxosPathNetwork(transfer.destination)
  const claim = isSavedPaxosPathCall(transaction, transfer.owner, transfer.claimNonce, messenger, CLAIM_SELECTOR)
  if (claim && isClaimOf(transaction.input, burn.receipt)) return { ...transfer, mintHash }
  // A claim of another transfer above the saved nonce says nothing about this one.
  if (transaction.nonce !== transfer.claimNonce) throw new Error('Transaction does not match the saved bridge')
  // The saved nonce went to another transaction. No finality wait, unlike a burn: the
  // messenger mints a transfer once, so claiming again is safe even if this one reorgs.
  return { ...transfer, claimNonce: undefined, mintHash: undefined }
}
