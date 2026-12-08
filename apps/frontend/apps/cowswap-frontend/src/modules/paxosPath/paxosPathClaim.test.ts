import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { createPublicClient, encodeFunctionData, type Hex, type WalletClient } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import {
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
import { claimPaxosPathTransfer, resumePaxosPathClaim } from './paxosPathSubmission.service'
import { claimPaxosPath } from './paxosPathWallet.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))
jest.mock('./paxosPathWallet.service', () => ({ claimPaxosPath: jest.fn() }))

const wallet = {} as WalletClient
const claim = jest.mocked(claimPaxosPath)
const api = jest.fn()
const later: Hex = `0x${'ef'.repeat(32)}`
// The journal setter.
const persist = jest.fn()

beforeEach(() => {
  jest.resetAllMocks()
  localStorage.clear()
  resetPaxosPathChain()
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  globalThis.fetch = api
  api.mockResolvedValue(paxosApiResponse(signedAttestation()))
})

it('claims the full burned amount, and no earlier attempt ever locks the claim', async () => {
  claim.mockResolvedValueOnce(claimHash)
  const sent = { ...savedTransfer, claimRequested: true as const, mintHash: claimHash }
  expect(await claimPaxosPathTransfer(wallet, savedTransfer, persist)).toEqual(sent)
  // Recorded before the wallet is asked: a claim sent without its hash coming back may be the mint.
  expect(persist).toHaveBeenCalledWith({ ...savedTransfer, claimRequested: true })
  expect(persist.mock.invocationCallOrder[0]).toBeLessThan(claim.mock.invocationCallOrder[0])
  expect(claim).toHaveBeenCalledWith(wallet, savedTransfer, expect.objectContaining({ mintAmount: 3_980_000n }))
  // An attempt of unknown outcome leaves nothing behind. Paxos: a mint is safe to retry, and a
  // lapsed authorization is not reissued, so the next attempt must not wait for anything.
  claim.mockRejectedValueOnce(new Error('Wallet connection lost'))
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow('connection lost')
  expect(persist).toHaveBeenLastCalledWith({ ...savedTransfer, claimRequested: true })
  // Rejected in the wallet, the request leaves no trace.
  claim.mockRejectedValueOnce(Object.assign(new Error('User rejected the request'), { code: 4001 }))
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow('rejected')
  expect(persist).toHaveBeenLastCalledWith(savedTransfer)
  claim.mockResolvedValueOnce('0x1234')
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow(
    'paste the destination claim hash',
  )
  claim.mockResolvedValueOnce(later)
  expect(await claimPaxosPathTransfer(wallet, sent, persist)).toEqual({ ...sent, mintHash: later })
  // A new request drops the hash of the earlier claim, the new one may be the mint, and the hash
  // the wallet returns is saved before anything else.
  expect(persist.mock.calls.at(-2)?.[0]).toEqual({ ...savedTransfer, claimRequested: true })
  expect(persist).toHaveBeenLastCalledWith({ ...sent, mintHash: later })

  // Only a transaction of this wallet still in flight on the destination holds a new claim
  // back: the wallet allocates the nonce, so the new claim would wait behind it.
  claim.mockClear()
  chain.pending = chain.mined + 1
  await expect(claimPaxosPathTransfer(wallet, sent, persist)).rejects.toThrow('speed it up in your wallet')
  expect(claim).not.toHaveBeenCalled()
  // A failed lookup never blocks a claim.
  const countsDown = {
    ...fakePaxosPathClient(),
    getTransactionCount: jest.fn().mockRejectedValue(new Error('RPC down')),
  }
  jest.mocked(createPublicClient).mockImplementation((() => countsDown) as never)
  claim.mockResolvedValueOnce(later)
  await expect(claimPaxosPathTransfer(wallet, sent, persist)).resolves.toMatchObject({ mintHash: later })
})

it('shows the claim hash to save when storage drops it, and never hands it to the card', async () => {
  const write = Storage.prototype.setItem
  const drop = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (!value.includes(claimHash)) write.call(this, key, value)
  })
  claim.mockResolvedValueOnce(claimHash)
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow(`resume: ${claimHash}`)
  drop.mockRestore()
  expect(persist).not.toHaveBeenCalledWith(expect.objectContaining({ mintHash: claimHash }))
})

it('asks the wallet for nothing when there is nothing to claim', async () => {
  api.mockResolvedValue(paxosApiResponse(pendingAttestation))
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow('Nothing to claim right now')
  api.mockResolvedValue(paxosApiResponse(completedAttestation))
  chain.minted = true
  expect(await claimPaxosPathTransfer(wallet, savedTransfer, persist)).toBe(savedTransfer)
  expect(claim).not.toHaveBeenCalled()
  expect(persist).not.toHaveBeenCalled()
})

it('records only a confirmed claim of this burn, whoever sent it', async () => {
  const { messenger } = paxosPathNetwork(savedTransfer.destination)
  const claimOf = (payload: string): Hex =>
    encodeFunctionData({
      abi: PAXOS_PATH_ABI,
      functionName: 'completeSend',
      args: [payload as Hex, live.witnessSignature as Hex, `0x${'11'.repeat(64)}1b`, 3_980_000n, 1_893_456_000n],
    })
  // Anyone may submit the mint, with any nonce. Builder attribution is appended, as on Base.
  const claimTransaction = {
    from: '0x0000000000000000000000000000000000000002',
    to: messenger,
    nonce: 41,
    value: 0n,
    input: `${claimOf(live.witnessPayload)}8021`,
  }
  await expect(resumePaxosPathClaim(savedTransfer, 'not-a-hash')).rejects.toThrow('Enter the destination claim')
  await expect(resumePaxosPathClaim(savedTransfer, claimHash)).rejects.toThrow('not confirmed yet')
  chain.receipts.set(claimHash, minedReceipt())
  chain.transactions.set(claimHash, claimTransaction)
  expect(await resumePaxosPathClaim(savedTransfer, claimHash)).toEqual({ ...savedTransfer, mintHash: claimHash })
  // Every claim shares one selector: a claim of another transfer is never recorded as this one.
  const strangers = [
    { ...claimTransaction, input: claimOf(`0x${'22'.repeat(129)}`) },
    { ...claimTransaction, to: owner },
    { ...claimTransaction, input: '0x' },
  ]
  for (const transaction of strangers) {
    chain.transactions.set(claimHash, transaction)
    await expect(resumePaxosPathClaim(savedTransfer, claimHash)).rejects.toThrow('not a claim of this bridge')
  }
  // Never before the burn itself is confirmed.
  chain.transactions.set(claimHash, claimTransaction)
  await expect(resumePaxosPathClaim({ ...savedTransfer, burnHash: undefined }, claimHash)).rejects.toThrow(
    'source burn is not confirmed',
  )
})

it('claims from the kept authorization while the source network is out of reach', async () => {
  const sourceDown = { ...fakePaxosPathClient(), getTransaction: jest.fn().mockRejectedValue(new Error('RPC down')) }
  jest.mocked(createPublicClient).mockImplementation((() => sourceDown) as never)
  // Nothing kept yet: the burn is read from the source first.
  await expect(claimPaxosPathTransfer(wallet, savedTransfer, persist)).rejects.toThrow('RPC down')
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  claim.mockResolvedValue(claimHash)
  await claimPaxosPathTransfer(wallet, savedTransfer, persist)
  // Kept once Paxos signed, the authorization binds the burn for good, with Paxos down as well.
  jest.mocked(createPublicClient).mockImplementation((() => sourceDown) as never)
  api.mockRejectedValue(new TypeError('Failed to fetch'))
  expect(await claimPaxosPathTransfer(wallet, savedTransfer, persist)).toEqual({
    ...savedTransfer,
    claimRequested: true,
    mintHash: claimHash,
  })
})
