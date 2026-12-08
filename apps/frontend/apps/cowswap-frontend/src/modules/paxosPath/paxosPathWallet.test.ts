import { OPHIS_BASE_DATA_SUFFIX } from '@cowprotocol/wallet-provider'

import { PAXOS_PATH_ABI, paxosPathNetwork, paxosPathToken } from 'entities/paxosPath'
import {
  BaseError,
  createPublicClient,
  decodeFunctionData,
  ExecutionRevertedError,
  pad,
  type Hex,
  type WalletClient,
} from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { paxosPathBurnData, type PaxosPathQuote } from './paxosPath.service'
import { owner, savedTransfer } from './paxosPath.test-utils'
import { type PaxosPathClaim } from './paxosPathAttestation.service'
import { assertPaxosPathRoute } from './paxosPathRoute.service'
import { burnPaxosPath, claimPaxosPath, paxosPathClaimData, switchPaxosPathChain } from './paxosPathWallet.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))
jest.mock('./paxosPathRoute.service', () => ({ assertPaxosPathRoute: jest.fn() }))

const quote: PaxosPathQuote = {
  asset: 'USDG',
  source: 42161,
  destination: 4663,
  owner,
  amount: live.amount,
  fee: '20000',
  quotedAt: 0,
}
const claim: PaxosPathClaim = {
  payload: live.witnessPayload as Hex,
  witnessSignature: live.witnessSignature as Hex,
  attestorSignature: `0x${'11'.repeat(64)}1b`,
  mintAmount: 3_980_000n,
  expiresAt: 1_800_003_600,
  nonce: live.nonce as Hex,
}
const state = { balance: 3_980_000n, minted: false, mintsPaused: false }
const client = {
  readContract: jest.fn(),
  estimateGas: jest.fn(),
  getGasPrice: jest.fn(),
  getBalance: jest.fn(),
  getCode: jest.fn(),
  getTransactionCount: jest.fn(),
  getBlock: jest.fn(),
}
const mock = { getChainId: jest.fn(), getAddresses: jest.fn(), sendTransaction: jest.fn() }
const wallet = mock as unknown as WalletClient
const beforeSignature = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  quote.quotedAt = Date.now()
  Object.assign(state, { balance: 3_980_000n, minted: false, mintsPaused: false })
  jest.mocked(createPublicClient).mockReturnValue(client as never)
  jest.mocked(assertPaxosPathRoute).mockResolvedValue(undefined)
  beforeSignature.mockResolvedValue(undefined)
  mock.getChainId.mockResolvedValue(42161)
  mock.getAddresses.mockResolvedValue([owner])
  mock.sendTransaction.mockResolvedValue('0x1234')
  client.readContract.mockImplementation(async ({ functionName }: { functionName: string }) =>
    functionName === 'balanceOf' ? state.balance : functionName === 'usedNonces' ? state.minted : state.mintsPaused,
  )
  client.estimateGas.mockResolvedValue(100_000n)
  client.getGasPrice.mockResolvedValue(1_000_000_000n)
  client.getBalance.mockResolvedValue(10n ** 18n)
  client.getCode.mockResolvedValue(undefined)
  client.getTransactionCount.mockResolvedValue(7)
  client.getBlock.mockResolvedValue({ timestamp: 1_800_000_000n })
})

it('signs exactly the reviewed burn, with no token approval, after the nonce is saved', async () => {
  expect(await burnPaxosPath(wallet, quote, beforeSignature)).toBe('0x1234')
  expect(mock.sendTransaction).toHaveBeenCalledTimes(1)
  const sent = mock.sendTransaction.mock.calls[0]?.[0]
  expect(sent).toMatchObject({
    account: owner,
    chain: { id: 42161 },
    to: paxosPathNetwork(42161).messenger,
    data: live.burnInput,
    value: 0n,
  })
  // The wallet allocates the nonce: a forced one could replace a transaction this RPC has not seen.
  expect(sent).not.toHaveProperty('nonce')
  expect(client.estimateGas).toHaveBeenCalledWith({ account: owner, to: sent.to, data: sent.data, value: 0n })
  // Saved as a lower bound for recovery: no new transaction can carry a nonce below the mined count.
  expect(client.getTransactionCount).toHaveBeenCalledWith({ address: owner, blockTag: 'latest' })
  expect(assertPaxosPathRoute).toHaveBeenCalledWith(quote)
  expect(beforeSignature).toHaveBeenCalledWith(7)
  expect(beforeSignature.mock.invocationCallOrder[0]).toBeLessThan(mock.sendTransaction.mock.invocationCallOrder[0])
})

it('refuses to sign when the wallet, the route, the funds or the quote are not what was reviewed', async () => {
  const cases: [() => void, string][] = [
    [() => mock.getChainId.mockResolvedValueOnce(1), 'changed'],
    [() => mock.getAddresses.mockResolvedValueOnce(['0x0000000000000000000000000000000000000002']), 'changed'],
    // The account is checked again right before the signature request.
    [() => mock.getAddresses.mockResolvedValueOnce([owner]).mockResolvedValueOnce([]), 'changed'],
    [() => jest.mocked(assertPaxosPathRoute).mockRejectedValueOnce(new Error('Paxos has paused transfers')), 'paused'],
    [() => (state.balance = 3_979_999n), 'Insufficient token balance'],
    // Smart-account or delegated code at the address, on the source or on the destination.
    [() => client.getCode.mockResolvedValueOnce('0xef0100'), 'personal wallets'],
    [() => client.getCode.mockResolvedValueOnce(undefined).mockResolvedValueOnce('0x6080'), 'personal wallets'],
    [() => client.getBalance.mockResolvedValueOnce(199_999_999_999_999n), 'native currency'],
    [() => client.estimateGas.mockRejectedValueOnce(new Error('execution reverted')), 'execution reverted'],
    // A custom error of the messenger or the token reaches the app without a readable reason.
    [
      () => client.estimateGas.mockRejectedValueOnce(new BaseError('x', { cause: new ExecutionRevertedError() })),
      'nothing was sent',
    ],
    [() => client.estimateGas.mockImplementationOnce(async () => (quote.quotedAt -= 61_000) && 100_000n), 'expired'],
    [() => (quote.quotedAt = Date.now() - 61_000), 'expired'],
  ]
  for (const [arrange, message] of cases) {
    quote.quotedAt = Date.now()
    state.balance = 3_980_000n
    arrange()
    await expect(burnPaxosPath(wallet, quote, beforeSignature)).rejects.toThrow(message)
  }
  expect(beforeSignature).not.toHaveBeenCalled()
  expect(mock.sendTransaction).not.toHaveBeenCalled()
  beforeSignature.mockRejectedValueOnce(new Error('Unable to save bridge recovery details. Nothing was signed.'))
  quote.quotedAt = Date.now()
  await expect(burnPaxosPath(wallet, quote, beforeSignature)).rejects.toThrow('Nothing was signed')
  expect(mock.sendTransaction).not.toHaveBeenCalled()
})

it('burns 18-decimal PAXG in whole PATH units and sends the same Base calldata it simulated', async () => {
  const paxg: PaxosPathQuote = { ...quote, asset: 'PAXG', source: 8453, destination: 1, amount: '1500000', fee: '25' }
  mock.getChainId.mockResolvedValue(8453)
  state.balance = 1_500_000_000_000_000_000n
  await burnPaxosPath(wallet, paxg, beforeSignature)
  const sent = mock.sendTransaction.mock.calls[0]?.[0]
  const core = paxosPathBurnData(paxg)
  expect(sent.data).toBe(`${core}${OPHIS_BASE_DATA_SUFFIX.slice(2)}`)
  expect(client.estimateGas).toHaveBeenCalledWith(expect.objectContaining({ to: sent.to, data: sent.data }))
  expect(decodeFunctionData({ abi: PAXOS_PATH_ABI, data: core })).toEqual({
    functionName: 'sendTo',
    args: [paxosPathToken(8453, 'PAXG'), 1_500_000_000_000_000_000n, 1, pad(owner as Hex).toLowerCase(), 1n],
  })
  state.balance -= 1n
  await expect(burnPaxosPath(wallet, paxg, beforeSignature)).rejects.toThrow('Insufficient token balance')
})

it('claims the full burned amount only while the authorization is live and unspent', async () => {
  mock.getChainId.mockResolvedValue(4663)
  expect(await claimPaxosPath(wallet, savedTransfer, claim, beforeSignature)).toBe('0x1234')
  const sent = mock.sendTransaction.mock.calls[0]?.[0]
  expect(sent).toMatchObject({ account: owner, to: paxosPathNetwork(4663).messenger, value: 0n })
  expect(sent).not.toHaveProperty('nonce')
  expect(beforeSignature).toHaveBeenCalledWith(7)
  // completeSend(bytes,bytes,bytes,uint128,uint64), as published in the Paxos EVM reference.
  expect(sent.data.startsWith('0xf0f6381d')).toBe(true)
  expect(sent.data).toBe(paxosPathClaimData(claim))
  expect(decodeFunctionData({ abi: PAXOS_PATH_ABI, data: sent.data }).args).toEqual([
    live.witnessPayload,
    live.witnessSignature,
    claim.attestorSignature,
    3_980_000n,
    1_800_003_600n,
  ])
  expect(beforeSignature.mock.invocationCallOrder[0]).toBeLessThan(mock.sendTransaction.mock.invocationCallOrder[0])

  const cases: [() => void, string][] = [
    [() => (state.minted = true), 'already delivered'],
    [() => (state.mintsPaused = true), 'paused deliveries to Robinhood Chain'],
    [() => client.getBlock.mockResolvedValueOnce({ timestamp: 1_800_003_600n }), 'expired'],
    [() => mock.getChainId.mockResolvedValueOnce(42161), 'changed'],
    [() => client.getBalance.mockResolvedValueOnce(0n), 'native currency'],
  ]
  jest.clearAllMocks()
  for (const [arrange, message] of cases) {
    Object.assign(state, { minted: false, mintsPaused: false })
    arrange()
    await expect(claimPaxosPath(wallet, savedTransfer, claim, beforeSignature)).rejects.toThrow(message)
  }
  expect(beforeSignature).not.toHaveBeenCalled()
  expect(mock.sendTransaction).not.toHaveBeenCalled()
})

it('adds a missing network to the wallet but never retries a rejected switch', async () => {
  const switching = {
    switchChain: jest.fn().mockRejectedValueOnce({ code: 4902 }).mockResolvedValue(undefined),
    addChain: jest.fn().mockResolvedValue(undefined),
  }
  await switchPaxosPathChain(switching as unknown as WalletClient, 4663)
  expect(switching.addChain).toHaveBeenCalledWith({
    chain: expect.objectContaining({
      id: 4663,
      name: 'Robinhood Chain',
      rpcUrls: { default: { http: ['https://rpc.mainnet.chain.robinhood.com'] } },
    }),
  })
  expect(switching.switchChain).toHaveBeenCalledTimes(2)
  switching.switchChain.mockRejectedValueOnce({ code: 4001 })
  await expect(switchPaxosPathChain(switching as unknown as WalletClient, 4663)).rejects.toEqual({ code: 4001 })
  expect(switching.addChain).toHaveBeenCalledTimes(1)
})
