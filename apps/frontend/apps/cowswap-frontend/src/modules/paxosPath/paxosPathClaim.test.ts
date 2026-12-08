import { PAXOS_PATH_ABI, paxosPathNetwork } from 'entities/paxosPath'
import { createPublicClient, encodeFunctionData, type Hex, type WalletClient } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { PAXOS_PATH_STORAGE_KEY, paxosPathStorage } from './paxosPath.atoms'
import { type PaxosPathTransfer } from './paxosPath.service'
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
const persist = (value: PaxosPathTransfer | null): void => paxosPathStorage.setItem(PAXOS_PATH_STORAGE_KEY, value)
const stored = (): unknown => paxosPathStorage.getItem(PAXOS_PATH_STORAGE_KEY, null)
const claim = jest.mocked(claimPaxosPath)
const api = jest.fn()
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
