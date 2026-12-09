import { BaseError, createPublicClient, UserRejectedRequestError, type Hex, type WalletClient } from 'viem'

import { PAXOS_PATH_STORAGE_KEY, paxosPathStorage } from './paxosPath.atoms'
import { type PaxosPathQuote, type PaxosPathTransfer } from './paxosPath.service'
import {
  burnHash,
  burnTransaction,
  chain,
  claimHash,
  completedAttestation,
  fakePaxosPathClient,
  minedReceipt,
  owner,
  paxosApiResponse,
  resetPaxosPathChain,
  savedTransfer,
  signedAttestation,
} from './paxosPath.test-utils'
import { finishPaxosPathTransfer, submitPaxosPathBurn, updatePaxosPathTransfer } from './paxosPathSubmission.service'
import { burnPaxosPath } from './paxosPathWallet.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))
jest.mock('./paxosPathWallet.service', () => ({ burnPaxosPath: jest.fn(), claimPaxosPath: jest.fn() }))

const wallet = {} as WalletClient
const quote: PaxosPathQuote = {
  asset: 'USDG',
  source: 42161,
  destination: 4663,
  owner,
  amount: savedTransfer.amount,
  fee: '20000',
  quotedAt: 1000,
}
const journaled = { ...quote, sourceNonce: 7 }
// The reviewed selection is still the one on screen.
const current = (): void => undefined
const persist = (value: PaxosPathTransfer | null): void => paxosPathStorage.setItem(PAXOS_PATH_STORAGE_KEY, value)
const stored = (): unknown => paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)
const burn = jest.mocked(burnPaxosPath)
// Submitting and resuming a burn read the chain alone, never the Paxos API.
const api = jest.fn()
const lockWith = (lock: object | null): void => {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: jest.fn(async (_name: string, _options: unknown, action: (held: object | null) => unknown) =>
        action(lock),
      ),
    },
  })
}
// What a wallet does once the preflight passed: it is asked to sign after the nonce is saved.
const signing =
  (outcome: () => Hex) =>
  async (_wallet: unknown, _quote: unknown, beforeSignature: (nonce: number) => Promise<void>): Promise<Hex> => {
    await beforeSignature(7)
    return outcome()
  }
const failing = (error: unknown) => (): Hex => {
  throw error
}

beforeEach(() => {
  jest.resetAllMocks()
  resetPaxosPathChain()
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  globalThis.fetch = api
  persist(null)
  lockWith({})
})

it('saves the burn before the wallet signs, keeps an uncertain outcome and blocks a second burn', async () => {
  burn.mockImplementation(async (_wallet, _quote, beforeSignature) => {
    await beforeSignature(7)
    expect(await stored()).toEqual(journaled)
    throw new Error('Wallet connection lost after broadcast')
  })
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('connection lost')
  expect(await stored()).toEqual(journaled)
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('already pending')
  expect(burn).toHaveBeenCalledTimes(1)
})

it('clears the journal only when the wallet states a rejection, and saves the returned hash', async () => {
  burn.mockImplementationOnce(signing(failing({ code: 4001 })))
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toEqual({ code: 4001 })
  expect(await stored()).toBeNull()
  const wrapped = new BaseError('Transaction failed', { cause: new UserRejectedRequestError(new Error('rejected')) })
  burn.mockImplementationOnce(signing(failing(wrapped)))
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toBe(wrapped)
  expect(await stored()).toBeNull()

  // Rejection wording without the wallet's rejection code proves nothing about a broadcast.
  burn.mockImplementationOnce(signing(failing(new Error('User rejected the request'))))
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('User rejected')
  expect(await stored()).toEqual(journaled)
  persist(null)
  burn.mockImplementationOnce(signing(() => '0x1234'))
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('no valid source hash')
  expect(await stored()).toEqual(journaled)
  persist(null)

  // A failed preflight never touches the journal.
  burn.mockRejectedValueOnce(new Error('Insufficient token balance'))
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('Insufficient token balance')
  expect(await stored()).toBeNull()
  burn.mockImplementationOnce(signing(() => burnHash))
  await submitPaxosPathBurn(wallet, quote, persist, current)
  // With the time the wallet returned it: a transaction sent privately stays unseen for a while.
  expect(await stored()).toEqual({ ...journaled, burnHash, sentAt: expect.any(Number) })
})

it('fails closed when the journal cannot be locked, cannot be saved or is no longer current', async () => {
  burn.mockImplementation(signing(() => burnHash))
  lockWith(null)
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('already pending')
  Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('current browser')
  expect(burn).not.toHaveBeenCalled()
  lockWith({})
  // Storage drops the write without a word, as when access to it was revoked.
  const drop = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined)
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('Nothing was signed')
  drop.mockRestore()
  const stale = (): void => {
    throw new Error('Bridge details changed. Review the bridge again.')
  }
  await expect(submitPaxosPathBurn(wallet, quote, persist, stale)).rejects.toThrow('Bridge details changed')
  expect(await stored()).toBeNull()
  // A record that cannot be read is still an occupied journal, never an empty one.
  burn.mockClear()
  localStorage.setItem(PAXOS_PATH_STORAGE_KEY, '{"asset":"USDG",')
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('already pending')
  expect(burn).not.toHaveBeenCalled()
  expect(localStorage.getItem(PAXOS_PATH_STORAGE_KEY)).toBe('{"asset":"USDG",')
  // So is any other value that is not empty.
  localStorage.setItem(PAXOS_PATH_STORAGE_KEY, 'false')
  await expect(submitPaxosPathBurn(wallet, quote, persist, current)).rejects.toThrow('already pending')
  expect(burn).not.toHaveBeenCalled()
})

it('never hands the card a hash that storage refused or dropped, so the card and the journal agree', async () => {
  const write = Storage.prototype.setItem
  // Full, storage throws. Revoked, it drops the write without a word.
  for (const refused of [true, false]) {
    localStorage.clear()
    const card = jest.fn(persist)
    const refuse = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (!value.includes(burnHash)) return write.call(this, key, value)
      if (refused) throw new Error('QuotaExceededError')
    })
    burn.mockImplementationOnce(signing(() => burnHash))
    await expect(submitPaxosPathBurn(wallet, quote, card, current)).rejects.toThrow(`resume: ${burnHash}`)
    refuse.mockRestore()
    expect(card).not.toHaveBeenCalledWith(expect.objectContaining({ burnHash }))
    expect(await stored()).not.toHaveProperty('burnHash')
  }
})

it('changes the journal only when it still holds the transfer the user is looking at', async () => {
  persist(savedTransfer)
  const newer = { ...savedTransfer, mintHash: claimHash }
  await expect(updatePaxosPathTransfer(newer, async () => null, persist)).rejects.toThrow('another tab')
  expect(await stored()).toEqual(savedTransfer)
  lockWith(null)
  await expect(updatePaxosPathTransfer(savedTransfer, async () => null, persist)).rejects.toThrow('Another tab')
  lockWith({})
  await updatePaxosPathTransfer(savedTransfer, async () => null, persist)
  expect(await stored()).toBeNull()
})

it('requires a day, the owner and acknowledgement to close an unresolved card', async () => {
  const day = 24 * 60 * 60_000
  const sentAt = Date.now()
  const clock = jest.spyOn(Date, 'now').mockReturnValue(sentAt + day - 1)
  try {
    const transfer = { ...savedTransfer, sentAt }
    persist(transfer)
    chain.receipts.delete(burnHash)
    const close = (ownerConnected: boolean, acknowledged: boolean): Promise<void> =>
      finishPaxosPathTransfer(transfer, persist, ownerConnected, acknowledged)
    await expect(close(true, true)).rejects.toThrow('cannot be dismissed')
    clock.mockReturnValue(sentAt + day)
    await expect(close(false, true)).rejects.toThrow('Connect the wallet')
    await expect(close(true, false)).rejects.toThrow('cannot be dismissed')
    // A burn discovered when the user clicks keeps its journal and its claim.
    resetPaxosPathChain()
    api.mockResolvedValue(paxosApiResponse(signedAttestation()))
    await expect(close(true, true)).rejects.toThrow('Burn confirmed')
    chain.minted = true
    api.mockResolvedValue(paxosApiResponse(completedAttestation))
    await expect(close(true, true)).rejects.toThrow('Review its receipt')
    expect(await stored()).toEqual(transfer)
    // An older wallet returned no hash. Its quote time and the owner's confirmation still allow closure.
    const lost = { ...savedTransfer, burnHash: undefined }
    persist(lost)
    await finishPaxosPathTransfer(lost, persist, true, true)
    expect(await stored()).toBeNull()
  } finally {
    clock.mockRestore()
  }
})

it('releases the journal only on a status read at that moment, never on what the card showed', async () => {
  const authorizationKey = `paxosPathAuthorization:v0:1000:${burnHash.toLowerCase()}`
  const finish = (): Promise<void> => finishPaxosPathTransfer(savedTransfer, persist, true)
  // Still in flight, whatever the card showed a moment ago.
  persist(savedTransfer)
  api.mockResolvedValue(paxosApiResponse(signedAttestation()))
  await expect(finish()).rejects.toThrow('cannot be dismissed yet')
  expect(await stored()).toEqual(savedTransfer)
  // Delivered: the journal goes, and the authorization kept for this burn with it. An outcome
  // needs no particular wallet.
  expect(localStorage.getItem(authorizationKey)).not.toBeNull()
  api.mockResolvedValue(paxosApiResponse(completedAttestation))
  chain.minted = true
  await finishPaxosPathTransfer(savedTransfer, persist, false)
  expect(await stored()).toBeNull()
  expect(localStorage.getItem(authorizationKey)).toBeNull()

  // Nothing visible is left of a bridge the wallet never returned: the user may abandon it.
  persist(savedTransfer)
  chain.receipts.set(burnHash, minedReceipt())
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: '0x' }))
  // Not once the wallet has sent something after it, which can be the burn...
  chain.mined = chain.pending = savedTransfer.sourceNonce + 2
  await expect(finish()).rejects.toThrow('cannot be dismissed yet')
  expect(await stored()).toEqual(savedTransfer)
  // ...and not from a tab whose transfer is no longer the saved one.
  chain.mined = chain.pending = savedTransfer.sourceNonce + 1
  await expect(finishPaxosPathTransfer({ ...savedTransfer, mintHash: claimHash }, persist, true)).rejects.toThrow(
    'another tab',
  )
  // ...and not by another wallet, which cannot see what the owner's wallet holds.
  await expect(finishPaxosPathTransfer(savedTransfer, persist, false)).rejects.toThrow('Connect the wallet that')
  await finish()
  expect(await stored()).toBeNull()
})
