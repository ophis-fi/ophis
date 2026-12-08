import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import {
  BaseError,
  createPublicClient,
  encodeFunctionData,
  UserRejectedRequestError,
  type Hex,
  type WalletClient,
} from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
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
  pendingAttestation,
  resetPaxosPathChain,
  savedTransfer,
  signedAttestation,
} from './paxosPath.test-utils'
import {
  claimPaxosPathTransfer,
  resumePaxosPathClaim,
  resumePaxosPathTransfer,
  submitPaxosPathBurn,
  updatePaxosPathTransfer,
} from './paxosPathSubmission.service'
import { burnPaxosPath, claimPaxosPath } from './paxosPathWallet.service'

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
const persist = (value: PaxosPathTransfer | null): void => paxosPathStorage.setItem(PAXOS_PATH_STORAGE_KEY, value)
const stored = (): unknown => paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)
const burn = jest.mocked(burnPaxosPath)
const claim = jest.mocked(claimPaxosPath)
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
  api.mockResolvedValue(paxosApiResponse(signedAttestation()))
  persist(null)
  lockWith({})
})

it('saves the burn before the wallet signs, keeps an uncertain outcome and blocks a second burn', async () => {
  burn.mockImplementation(async (_wallet, _quote, beforeSignature) => {
    await beforeSignature(7)
    expect(await stored()).toEqual(journaled)
    throw new Error('Wallet connection lost after broadcast')
  })
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('connection lost')
  expect(await stored()).toEqual(journaled)
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('already pending')
  expect(burn).toHaveBeenCalledTimes(1)
})

it('clears the journal only when the wallet states a rejection, and saves the returned hash', async () => {
  burn.mockImplementationOnce(signing(failing({ code: 4001 })))
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toEqual({ code: 4001 })
  expect(await stored()).toBeNull()
  const wrapped = new BaseError('Transaction failed', { cause: new UserRejectedRequestError(new Error('rejected')) })
  burn.mockImplementationOnce(signing(failing(wrapped)))
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toBe(wrapped)
  expect(await stored()).toBeNull()

  // Rejection wording without the wallet's rejection code proves nothing about a broadcast.
  burn.mockImplementationOnce(signing(failing(new Error('User rejected the request'))))
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('User rejected')
  expect(await stored()).toEqual(journaled)
  persist(null)
  burn.mockImplementationOnce(signing(() => '0x1234'))
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('no valid source hash')
  expect(await stored()).toEqual(journaled)
  persist(null)

  // A failed preflight never touches the journal.
  burn.mockRejectedValueOnce(new Error('Insufficient token balance'))
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('Insufficient token balance')
  expect(await stored()).toBeNull()
  burn.mockImplementationOnce(signing(() => burnHash))
  await submitPaxosPathBurn(wallet, quote, persist)
  expect(await stored()).toEqual({ ...journaled, burnHash })
})

it('fails closed when the journal cannot be locked, cannot be saved or is no longer current', async () => {
  burn.mockImplementation(signing(() => burnHash))
  lockWith(null)
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('already pending')
  Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('current browser')
  expect(burn).not.toHaveBeenCalled()
  lockWith({})
  await expect(submitPaxosPathBurn(wallet, quote, () => undefined)).rejects.toThrow('Nothing was signed')
  const stale = (): void => {
    throw new Error('Bridge details changed. Review the bridge again.')
  }
  await expect(submitPaxosPathBurn(wallet, quote, persist, stale)).rejects.toThrow('Bridge details changed')
  expect(await stored()).toBeNull()
  // A record that cannot be read is still an occupied journal, never an empty one.
  burn.mockClear()
  localStorage.setItem(PAXOS_PATH_STORAGE_KEY, '{"asset":"USDG",')
  await expect(submitPaxosPathBurn(wallet, quote, persist)).rejects.toThrow('already pending')
  expect(burn).not.toHaveBeenCalled()
  expect(localStorage.getItem(PAXOS_PATH_STORAGE_KEY)).toBe('{"asset":"USDG",')
})

it('resumes only with this burn or with a replacement at its nonce, reading the chain alone', async () => {
  const lost = { ...savedTransfer, burnHash: undefined }
  await expect(resumePaxosPathTransfer(lost, 'not-a-hash')).rejects.toThrow('Enter the source burn')
  await expect(resumePaxosPathTransfer(lost, claimHash)).rejects.toThrow('not confirmed yet')
  expect(await resumePaxosPathTransfer(lost, burnHash)).toEqual(savedTransfer)
  chain.transactions.set(burnHash, burnTransaction({ nonce: savedTransfer.sourceNonce - 1 }))
  await expect(resumePaxosPathTransfer(lost, burnHash)).rejects.toThrow('does not match the saved bridge')
  chain.transactions.set(burnHash, burnTransaction({ from: '0x0000000000000000000000000000000000000002' }))
  await expect(resumePaxosPathTransfer(lost, burnHash)).rejects.toThrow('does not match the saved bridge')
  // A cancellation at the saved nonce is accepted, so that tracking can release the journal once it is final.
  chain.receipts.set(burnHash, minedReceipt())
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: '0x' }))
  expect(await resumePaxosPathTransfer(lost, burnHash)).toEqual(savedTransfer)
  // The wallet allocated a later nonce and that burn went through. The transaction at the saved
  // nonce only moves the search one nonce up: the burn itself still resumes the transfer.
  chain.mined = chain.pending = savedTransfer.sourceNonce + 2
  const later: Hex = `0x${'ef'.repeat(32)}`
  chain.receipts.set(later, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(later, burnTransaction({ nonce: savedTransfer.sourceNonce + 1 }))
  await expect(resumePaxosPathTransfer(lost, later)).resolves.toMatchObject({ burnHash: later })
  expect(await resumePaxosPathTransfer(savedTransfer, later)).toEqual({
    ...savedTransfer,
    sourceNonce: savedTransfer.sourceNonce + 1,
    burnHash: later,
  })
  // Another transaction above the saved nonce proves nothing yet.
  chain.transactions.set(later, burnTransaction({ nonce: savedTransfer.sourceNonce + 2, to: owner, input: '0x' }))
  await expect(resumePaxosPathTransfer(savedTransfer, later)).rejects.toThrow('does not match the saved bridge')
  expect(api).not.toHaveBeenCalled()
})

it('claims through the journal, and blocks a second claim only while there is time to wait', async () => {
  const claimed = { ...savedTransfer, claimNonce: 3 }
  claim.mockImplementationOnce(async (_wallet, _transfer, material, beforeSignature) => {
    expect(material.mintAmount).toBe(3_980_000n)
    await beforeSignature(3)
    expect(await stored()).toEqual(claimed)
    return claimHash
  })
  expect(await claimPaxosPathTransfer(wallet, savedTransfer, persist)).toEqual({ ...claimed, mintHash: claimHash })

  const claiming =
    (outcome: () => Hex) =>
    async (_w: unknown, _t: unknown, _m: unknown, before: (nonce: number) => Promise<void>): Promise<Hex> => {
      await before(3)
      return outcome()
    }
  claim.mockImplementationOnce(claiming(failing({ code: 4001 })))
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toEqual({ code: 4001 })
  expect(await stored()).toEqual(savedTransfer)
  claim.mockImplementationOnce(claiming(failing(new Error('Wallet connection lost'))))
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow('connection lost')
  expect(await stored()).toEqual(claimed)
  await expect(claimPaxosPathTransfer(wallet, claimed, persist)).rejects.toThrow('already pending')
  // Paxos: a mint is safe to retry, and a lapsed authorization is not reissued. With under
  // 30 minutes left, an earlier attempt of unknown outcome must not block the claim.
  api.mockResolvedValue(paxosApiResponse(signedAttestation(new Date(Date.now() + 10 * 60_000).toISOString())))
  claim.mockImplementationOnce(claiming(() => claimHash))
  expect(await claimPaxosPathTransfer(wallet, claimed, persist)).toEqual({ ...claimed, mintHash: claimHash })
  // A claim still in the mempool can only be sped up in the wallet: another would wait behind it.
  const stuck = { ...claimed, mintHash: claimHash }
  chain.transactions.set(claimHash, { from: owner, nonce: 3 })
  claim.mockClear()
  await expect(claimPaxosPathTransfer(wallet, stuck, persist)).rejects.toThrow('Speed it up in your wallet')
  expect(claim).not.toHaveBeenCalled()
  // Once the network no longer knows it, a new claim goes out and the saved lower bound stays.
  chain.transactions.delete(claimHash)
  claim.mockImplementationOnce(async (_w, _t, _m, before) => {
    await before(5)
    return claimHash
  })
  expect(await claimPaxosPathTransfer(wallet, stuck, persist)).toEqual({ ...claimed, mintHash: claimHash })

  claim.mockClear()
  api.mockResolvedValue(paxosApiResponse(pendingAttestation))
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow('not ready to claim')
  api.mockResolvedValue(paxosApiResponse(completedAttestation))
  chain.minted = true
  expect(await claimPaxosPathTransfer(wallet, savedTransfer, persist)).toBe(savedTransfer)
  expect(claim).not.toHaveBeenCalled()
})

it('recovers a lost claim hash and frees a cancelled claim without waiting for finality', async () => {
  const claimed = { ...savedTransfer, claimNonce: 3 }
  const { messenger } = paxosPathNetwork(savedTransfer.destination)
  const claimOf = (payload: string): Hex =>
    encodeFunctionData({
      abi: PAXOS_PATH_ABI,
      functionName: 'completeSend',
      args: [payload as Hex, live.witnessSignature as Hex, `0x${'11'.repeat(64)}1b`, 3_980_000n, 1_893_456_000n],
    })
  // With builder attribution appended, as on Base.
  const claimTransaction = {
    from: owner,
    to: messenger,
    nonce: 3,
    value: 0n,
    input: `${claimOf(live.witnessPayload)}8021`,
  }
  await expect(resumePaxosPathClaim(claimed, 'not-a-hash')).rejects.toThrow('Enter the destination claim')
  await expect(resumePaxosPathClaim(claimed, claimHash)).rejects.toThrow('not confirmed yet')
  chain.receipts.set(claimHash, minedReceipt())
  chain.transactions.set(claimHash, claimTransaction)
  expect(await resumePaxosPathClaim(claimed, claimHash)).toEqual({ ...claimed, mintHash: claimHash })
  // Every claim shares one selector: a claim of another transfer is never recorded as this one.
  const other = claimOf(`0x${'22'.repeat(129)}`)
  chain.transactions.set(claimHash, { ...claimTransaction, nonce: 4, input: other })
  await expect(resumePaxosPathClaim(claimed, claimHash)).rejects.toThrow('does not match the saved bridge')
  // At the saved nonce it shows only that this claim was not sent with that nonce.
  chain.transactions.set(claimHash, { ...claimTransaction, input: other })
  expect(await resumePaxosPathClaim(claimed, claimHash)).toEqual(savedTransfer)

  // Another transaction took the claim nonce. The messenger mints a transfer once, so a new
  // claim is safe at once, and the authorization does not wait for the chain to finalize.
  chain.transactions.set(claimHash, { ...claimTransaction, to: owner, input: '0x' })
  chain.finalized = 99n
  expect(await resumePaxosPathClaim(claimed, claimHash)).toEqual(savedTransfer)

  chain.transactions.set(claimHash, { ...claimTransaction, from: '0x0000000000000000000000000000000000000002' })
  await expect(resumePaxosPathClaim(claimed, claimHash)).rejects.toThrow('does not match the saved bridge')
  chain.transactions.set(claimHash, claimTransaction)
  await expect(resumePaxosPathClaim(savedTransfer, claimHash)).rejects.toThrow('does not match the saved bridge')
})

it('changes the journal only when it still holds the transfer the user is looking at', async () => {
  persist(savedTransfer)
  const newer = { ...savedTransfer, claimNonce: 9 }
  await expect(updatePaxosPathTransfer(newer, async () => null, persist)).rejects.toThrow('another tab')
  expect(await stored()).toEqual(savedTransfer)
  lockWith(null)
  await expect(updatePaxosPathTransfer(savedTransfer, async () => null, persist)).rejects.toThrow('Another tab')
  lockWith({})
  await updatePaxosPathTransfer(savedTransfer, async () => null, persist)
  expect(await stored()).toBeNull()
})
