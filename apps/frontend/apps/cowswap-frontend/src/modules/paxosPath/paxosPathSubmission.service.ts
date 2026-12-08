import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { BaseError, decodeFunctionData, UserRejectedRequestError, type Hex, type WalletClient } from 'viem'

import { PAXOS_PATH_STORAGE_KEY, paxosPathStorage, paxosPathTransferSchema } from './paxosPath.atoms'
import { paxosPathClient, paxosPathReceipt, type PaxosPathQuote, type PaxosPathTransfer } from './paxosPath.service'
import { forgetPaxosPathAuthorization } from './paxosPathAttestation.service'
import { paxosPathSourceStatus, paxosPathTxReceipt } from './paxosPathSource.service'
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
  assertCurrent: () => void,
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
      if (pending && (!signatureRequested || isExplicitPaxosPathRejection(caught))) persist(null)
      throw caught
    }
  }, pendingMessage)
}

export async function resumePaxosPathTransfer(transfer: PaxosPathTransfer, value: string): Promise<PaxosPathTransfer> {
  if (!HASH.test(value)) throw new Error('Enter the source burn transaction hash')
  // A saved transaction that is final and is not the bridge moves the search one nonce up.
  // An unreadable one moves nothing: the pasted hash is then checked against the saved nonce.
  const saved = await paxosPathSourceStatus(transfer).catch(() => undefined)
  // A confirmed burn is never replaced: another hash could only hide it.
  if (saved && !('text' in saved)) throw new Error('This bridge is already confirmed on the source network.')
  const resumed = { ...transfer, sourceNonce: saved?.nextNonce || transfer.sourceNonce, burnHash: value as Hex }
  if (!(await paxosPathTxReceipt(transfer.source, resumed.burnHash)))
    throw new Error('Transaction is not confirmed yet. Check again shortly.')
  // Throws unless the hash is this burn or the owner's transaction at the saved nonce.
  await paxosPathSourceStatus(resumed)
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

/** The transfer to save once the wallet returns. Nothing is saved before: a repeated claim can only cost gas. */
export async function claimPaxosPathTransfer(
  wallet: WalletClient,
  transfer: PaxosPathTransfer,
): Promise<PaxosPathTransfer> {
  const latest = await getPaxosPathStatus(transfer)
  if (latest.outcome) return transfer
  if (!latest.claim) throw new Error(`Nothing to claim right now. ${latest.text}`)
  await assertNothingInFlight(transfer)
  const mintHash = await claimPaxosPath(wallet, transfer, latest.claim)
  if (!HASH.test(mintHash)) throw new Error('Check wallet activity and paste the destination claim hash.')
  return { ...transfer, mintHash }
}

export async function resumePaxosPathClaim(transfer: PaxosPathTransfer, value: string): Promise<PaxosPathTransfer> {
  if (!HASH.test(value)) throw new Error('Enter the destination claim transaction hash')
  const mintHash = value as Hex
  if (!(await paxosPathTxReceipt(transfer.destination, mintHash)))
    throw new Error('Destination transaction is not confirmed yet. Check again shortly.')
  const burn = await paxosPathSourceStatus(transfer)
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
export async function finishPaxosPathTransfer(transfer: PaxosPathTransfer, persist: Persist): Promise<void> {
  await updatePaxosPathTransfer(
    transfer,
    async () => {
      const latest = await getPaxosPathStatus(transfer)
      if (!latest.outcome && !latest.abandonable)
        throw new Error(`This transfer cannot be dismissed yet. ${latest.text}`)
      if (latest.receipt) forgetPaxosPathAuthorization({ receipt: latest.receipt })
      return null
    },
    persist,
  )
}
