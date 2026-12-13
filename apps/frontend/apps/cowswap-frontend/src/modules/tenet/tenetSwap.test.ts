import { COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS } from '@cowprotocol/common-utils'
import { getQuoteWithoutSigner, OrderKind, type SupportedChainId } from '@cowprotocol/cow-sdk'

import { orderBookApi } from 'cowSdk'
import { TENET_NETWORKS } from 'entities/tenet'
import {
  encodeAbiParameters,
  encodeEventTopics,
  parseAbi,
  parseAbiParameters,
  zeroAddress,
  zeroHash,
  type Hex,
  type TransactionReceipt,
  type WalletClient,
} from 'viem'

import { type QuoteParams } from 'modules/tradeQuote'

import { client, finalized } from './tenetClient.service'
import { readJob, saveJob, type Job } from './tenetState'
import { fill, quoteSwap, placeSwap, settled } from './tenetSwap.service'

jest.mock('@cowprotocol/cow-sdk', () => ({
  ...jest.requireActual('@cowprotocol/cow-sdk'),
  getQuoteWithoutSigner: jest.fn(),
}))
jest.mock('cowSdk', () => ({ orderBookApi: { sendOrder: jest.fn() } }))
jest.mock('./tenetClient.service', () => ({
  ...jest.requireActual('./tenetClient.service'),
  client: jest.fn(),
  finalized: jest.fn(),
}))
const [arb, , eth] = TENET_NETWORKS
const owner = '0x1111111111111111111111111111111111111111'
const amount = 1000000n
const job: Job = { source: 1, destination: 42161, asset: 'USDT0', amount: '2000000', drop: '0', owner }
const sell = eth.XAUT0.token
function receipt(address: string, topics: unknown[], data: Hex): TransactionReceipt {
  return { status: 'success', logs: [{ address, topics, data }] } as unknown as TransactionReceipt
}

it('uses only the actual matching settlement fill above the minimum and after finality', async () => {
  const swap = { uid: '0x' + '31'.repeat(56), sell: eth.XAUT0.token, sellAmount: '200', minimum: '1000000' }
  const order = { ...job, source: 1, swap }
  const abi = parseAbi([
    'event Trade(address indexed owner,address sellToken,address buyToken,uint256 sellAmount,uint256 buyAmount,uint256 feeAmount,bytes orderUid)',
  ])
  const result = receipt(
    COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[1],
    encodeEventTopics({ abi, eventName: 'Trade', args: { owner } }),
    encodeAbiParameters(parseAbiParameters('address,address,uint256,uint256,uint256,bytes'), [
      swap.sell,
      eth.USDT0.token,
      200n,
      amount + 1n,
      0n,
      swap.uid as Hex,
    ]),
  )
  expect(fill(order, result)).toBe(amount + 1n)
  const getTransactionReceipt = jest.fn().mockResolvedValue(result)
  jest.mocked(client).mockReturnValue({ getTransactionReceipt } as unknown as ReturnType<typeof client>)
  jest.mocked(finalized).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await expect(settled(order, zeroHash)).resolves.toBeUndefined()
  await expect(settled(order, zeroHash)).resolves.toEqual(amount + 1n)
  expect(() => fill({ ...order, swap: { ...swap, minimum: '1000002' } }, result)).toThrow()
  expect(() => fill({ ...order, owner: zeroAddress }, result)).toThrow()
})

it('derives and saves the signed order UID and buy minimum before an ambiguous submission', async () => {
  const order = {
    sellToken: sell,
    buyToken: eth.USDT0.token,
    receiver: String(owner),
    sellAmount: job.amount,
    buyAmount: '1500000',
    feeAmount: '0',
    kind: OrderKind.SELL,
    partiallyFillable: false,
    sellTokenBalance: 'erc20',
    buyTokenBalance: 'erc20',
    validTo: Math.floor(Date.now() / 1000) + 300,
    appData: zeroHash,
  }
  const params = {
    quoteParams: {
      owner,
      kind: OrderKind.SELL,
      amount: BigInt(job.amount),
      sellTokenChainId: 1,
      buyTokenChainId: 42161,
      sellTokenDecimals: 6,
      buyTokenDecimals: 6,
      sellTokenAddress: sell,
      buyTokenAddress: arb.USDT0.token,
    },
  } as unknown as QuoteParams
  const mock = getQuoteWithoutSigner as jest.Mock
  mock.mockResolvedValue({
    result: { orderToSign: order, quoteResponse: { id: 5 }, appDataInfo: { appDataKeccak256: zeroHash } },
  })
  const swap = await quoteSwap(job, sell, params)
  expect(mock.mock.calls[0][3]).toBe(orderBookApi)
  const signTypedData = jest.fn().mockResolvedValue('0x12')
  const wallet = {
    signTypedData,
    getChainId: async () => 1,
    getAddresses: async () => [owner],
  } as unknown as WalletClient
  jest.mocked(orderBookApi.sendOrder).mockImplementationOnce(async () => {
    const pending = readJob()
    expect(pending?.swap?.uid).toMatch(/^0x[0-9a-f]{112}$/i)
    expect(pending?.swap).toMatchObject({ sell, sellAmount: job.amount, minimum: order.buyAmount })
    throw new Error('offline')
  })
  await expect(placeSwap(wallet, job, swap, jest.fn())).rejects.toThrow('offline')
  expect(signTypedData).toHaveBeenCalledTimes(1)
  expect(readJob()?.swap?.uid.slice(66, 106)).toBe(owner.slice(2))
  saveJob(null)
  order.receiver = zeroAddress
  await expect(quoteSwap(job, sell, params)).rejects.toThrow('terms')
})

it('signs against the configured Ophis settlement on Optimism', async () => {
  const orderToSign = {
    sellToken: sell,
    buyToken: eth.USDT0.token,
    receiver: owner,
    sellAmount: '20000',
    buyAmount: '1000',
    feeAmount: '0',
    kind: OrderKind.SELL,
    partiallyFillable: false,
    sellTokenBalance: 'erc20',
    buyTokenBalance: 'erc20',
    validTo: Math.floor(Date.now() / 1000) + 300,
    appData: zeroHash,
  }
  const signTypedData = jest.fn().mockRejectedValue(new Error('cancelled'))
  const wallet = {
    signTypedData,
    getChainId: async () => 10,
    getAddresses: async () => [owner],
  } as unknown as WalletClient
  const swap = { sell, amount: 20000n, result: { orderToSign } } as unknown as Parameters<typeof placeSwap>[2]
  await expect(placeSwap(wallet, { ...job, source: 10 }, swap, jest.fn())).rejects.toThrow('cancelled')
  expect(signTypedData.mock.calls[0][0].domain).toMatchObject({
    chainId: 10,
    verifyingContract: COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[10 as SupportedChainId],
  })
  expect(readJob()).toBeNull()
})
