import { areAddressesEqual, COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS, OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { TENET_NETWORKS, tenetPairs, tenetBuyTokens } from 'entities/tenet'
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  pad,
  parseAbi,
  parseAbiParameters,
  zeroAddress,
  type Hex,
  type TransactionReceipt,
} from 'viem'

import { TENET_ABI } from './tenet.const'
import { bridgeCall } from './tenetClient.service'
import { pairFor } from './tenetRoute.utils'
import { readJob, saveJob, type Job } from './tenetState'
import { fill } from './tenetSwap.service'
import { nextApproval, unchanged, type Review } from './tenetWallet.service'

jest.mock('cowSdk', () => ({ orderBookApi: {} }))
jest.mock('common/constants/featureFlags', () => ({ TENET_ENABLED: true }))
const [arb, , eth] = TENET_NETWORKS
const owner = '0x1111111111111111111111111111111111111111'
const amount = 1000000n
const job: Job = { source: 42161, destination: 137, asset: 'USDT0', owner, amount: amount.toString(), drop: '100' }
const transfer = { fee: '123', nonce: 12 }
const call = bridgeCall(job, 123n)
const quote: Review = { job, call, time: Date.now(), base: 45n, gas: 15n, fee: 123n }

it('discovers 74 directed routes and distinguishes the asset from other tokens', () => {
  const pairs = TENET_NETWORKS.flatMap((a) => TENET_NETWORKS.flatMap((b) => tenetPairs(a.chainId, b.chainId)))
  expect(pairs).toHaveLength(74)
  const input = new Token(42161, arb.USDT0.token, 6)
  const [output] = tenetBuyTokens({ sellChainId: 42161, buyChainId: 137, sellTokenAddress: input.address })
  const selection = {
    input,
    output,
    enabled: true,
    amount: CurrencyAmount.fromRawAmount(input, amount.toString()),
    recipient: null,
    recipientAddress: null,
    orderKind: OrderKind.SELL,
  }
  expect(pairFor(selection)).toMatchObject({ asset: 'USDT0', swap: false })
  expect(pairFor({ ...selection, input: new Token(42161, arb.XAUT0.token, 6) })).toMatchObject({ swap: true })
  expect(pairFor({ ...selection, orderKind: OrderKind.BUY })).toBeUndefined()
  expect(tenetPairs(10, 137, '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58')).toEqual([])
  expect(tenetPairs(1, 43114, eth.USAT.token)).toContainEqual({
    source: 1,
    destination: 43114,
    asset: 'USAT',
    swap: false,
  })
})

it('binds exact amount, fee, recipient, native drop and refund to the review', () => {
  expect(areAddressesEqual(call.to, arb.USDT0.oft)).toBe(true)
  const decoded = decodeFunctionData({ abi: TENET_ABI, data: call.data })
  expect(decoded.functionName).toBe('send')
  expect(decoded.args).toEqual([
    {
      dstEid: 30109,
      to: pad(owner),
      amountLD: amount,
      minAmountLD: amount,
      extraOptions: '0x000301003102' + '0'.repeat(30) + '64' + pad(owner).slice(2),
      composeMsg: '0x',
      oftCmd: '0x',
    },
    { nativeFee: 123n, lzTokenFee: 0n },
    owner,
  ])
  for (const drop of [-1n, 2n ** 128n]) expect(() => bridgeCall({ ...job, drop: drop.toString() }, 123n)).toThrow()
})

it('only resets nonzero insufficient approvals and refuses stale consent', () => {
  expect(nextApproval(0n, amount, owner)).toEqual({ spender: owner, amount })
  expect(nextApproval(3n, amount, owner)?.amount).toBe(0n)
  expect(nextApproval(amount, amount, owner)).toBeUndefined()
  expect(() => unchanged(quote, { ...quote, fee: 400n })).toThrow()
  expect(() => unchanged({ ...quote, time: 0 }, quote)).toThrow()
  expect(() => unchanged(quote, { ...quote, call: undefined })).toThrow()
})

it('retains an ambiguous signature across reload and fails closed on tampering', () => {
  saveJob({ ...job, transfer })
  expect(readJob()).toEqual({ ...job, transfer })
  expect(() => saveJob({ ...job, owner: zeroAddress, transfer })).toThrow()
  expect(readJob()).toEqual({ ...job, transfer })
  saveJob(null)
  expect(readJob()).toBeNull()
})

function receipt(address: string, topics: unknown[], data: Hex): TransactionReceipt {
  return { status: 'success', logs: [{ address, topics, data }] } as unknown as TransactionReceipt
}

it('uses only the actual matching settlement fill above the minimum', () => {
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
  expect(() => fill({ ...order, swap: { ...swap, minimum: '1000002' } }, result)).toThrow()
  expect(() => fill({ ...order, owner: zeroAddress }, result)).toThrow()
})
