import { HYPEREVM_CHAIN_ID, USDC_MAINNET, WETH_MAINNET } from '@cowprotocol/common-const'
import { getQuoteAmountsAndCosts, OrderKind, PriceQuality, QuoteAndPost, SigningScheme } from '@cowprotocol/cow-sdk'
import { QuoteBridgeRequest } from '@cowprotocol/sdk-bridging'

import { bridgingSdk } from 'tradingSdk/bridgingSdk'

import * as readiness from 'common/services/assertHyperEvmReady'

import { getSwapQuote } from './getSwapQuote'

jest.mock('tradingSdk/bridgingSdk', () => ({ bridgingSdk: { getQuote: jest.fn() } }))

const request = {
  kind: OrderKind.SELL,
  amount: 3300n,
  sellTokenChainId: 1,
  buyTokenChainId: 1,
  sellTokenDecimals: 18,
  buyTokenDecimals: 0,
} as QuoteBridgeRequest
const settings = { quoteRequest: { priceQuality: PriceQuality.OPTIMAL } }
const mockQuote = jest.mocked(bridgingSdk.getQuote)

function quote(sellAmount: string, buyAmount: string, feeAmount: string): QuoteAndPost {
  const orderParams = {
    kind: OrderKind.SELL,
    sellAmount,
    buyAmount,
    feeAmount,
    sellToken: WETH_MAINNET.address,
    buyToken: USDC_MAINNET.address,
    validTo: 2_000_000_000,
    appData: '0x' + '00'.repeat(32),
    partiallyFillable: false,
  }
  const amountsAndCosts = getQuoteAmountsAndCosts({
    orderParams,
    partnerFeeBps: 51,
    protocolFeeBps: 2,
    slippagePercentBps: 1877,
  })
  return {
    quoteResults: {
      tradeParameters: { validFor: 300 },
      quoteResponse: { quote: { ...orderParams, signingScheme: SigningScheme.EIP1271 }, id: 42 },
      amountsAndCosts,
      orderToSign: {
        sellAmount: amountsAndCosts.amountsToSign.sellAmount.toString(),
        buyAmount: amountsAndCosts.amountsToSign.buyAmount.toString(),
      },
    },
    postSwapOrderFromQuote: jest.fn(),
  } as unknown as QuoteAndPost
}

beforeEach(() => mockQuote.mockReset())

it('blocks unverified HyperEVM quotes and rechecks admission before signing a verified one', async () => {
  const params = { ...request, sellTokenChainId: HYPEREVM_CHAIN_ID, buyTokenChainId: HYPEREVM_CHAIN_ID }
  const result = quote('3000', '8', '300')
  mockQuote.mockResolvedValueOnce(result).mockResolvedValueOnce(result)
  await expect(getSwapQuote(params, settings)).rejects.toThrow('could not be verified')
  result.quoteResults.quoteResponse.verified = true
  const checked = await getSwapQuote(params, settings)
  await expect(checked.postSwapOrderFromQuote({})).rejects.toThrow('temporarily unavailable')
  expect(result.postSwapOrderFromQuote).not.toHaveBeenCalled()
})

it.each([0, 540_000])('rechecks HyperEVM expiry after admission (server extension %i ms)', async (extension) => {
  const params = { ...request, sellTokenChainId: HYPEREVM_CHAIN_ID, buyTokenChainId: HYPEREVM_CHAIN_ID }
  const result = quote('3000', '8', '300')
  const deadline = 1_900_000_000_000
  result.quoteResults.quoteResponse.verified = true
  result.quoteResults.quoteResponse.expiration = new Date(deadline + extension).toISOString()
  const receipt = deadline - (extension ? 60_000 : 1_000)
  result.quoteResults.quoteResponse.quote.validTo = receipt / 1000 + 300
  mockQuote.mockResolvedValueOnce(result)
  jest.useFakeTimers().setSystemTime(receipt)
  const ready = jest.spyOn(readiness, 'assertHyperEvmReady').mockResolvedValue(undefined)
  try {
    const checked = await getSwapQuote(params, settings)
    jest.setSystemTime(deadline - 1_000)
    await checked.postSwapOrderFromQuote({})
    ready.mockImplementationOnce(async () => {
      jest.setSystemTime(deadline)
    })
    await expect(checked.postSwapOrderFromQuote({})).rejects.toThrow('Quote expired')
    expect(result.postSwapOrderFromQuote).toHaveBeenCalledTimes(1)
  } finally {
    ready.mockRestore()
    jest.useRealTimers()
  }
})

it('recovers 1 whole token within the budget and preserves the SDK signing payload and callback', async () => {
  const original = quote('2600', '0', '700')
  const recovered = quote('2600', '1', '650')
  mockQuote.mockResolvedValueOnce(original).mockResolvedValueOnce(recovered)

  const result = await getSwapQuote(request, settings)

  expect(result).toBe(recovered)
  expect(result.quoteResults.orderToSign).toEqual({ sellAmount: '3250', buyAmount: '1' })
  // 18.77% cannot remove a fraction of a whole MPS; the signed minimum stays 1.
  expect(result.quoteResults.amountsAndCosts.afterSlippage.buyAmount).toBe(1n)
  expect(mockQuote).toHaveBeenNthCalledWith(2, request, {
    quoteRequest: { priceQuality: PriceQuality.OPTIMAL, sellAmountBeforeFee: undefined, sellAmountAfterFee: '2600' },
  })
})

it('recovers a lost unit for a nonzero quote too', async () => {
  const original = quote('3000', '8', '300')
  const recovered = quote('3000', '9', '300')
  mockQuote.mockResolvedValueOnce(original).mockResolvedValueOnce(recovered)
  expect(await getSwapQuote(request, settings)).toBe(recovered)
})

it.each([true, false])(
  'prefers the verified whole-token quote even when it offers less (original verified: %s)',
  async (originalVerified) => {
    const verified = quote('3000', '8', '300')
    verified.quoteResults.quoteResponse.verified = true
    const unverified = quote('3000', '9', '300')
    unverified.quoteResults.quoteResponse.verified = false
    mockQuote
      .mockResolvedValueOnce(originalVerified ? verified : unverified)
      .mockResolvedValueOnce(originalVerified ? unverified : verified)

    expect(await getSwapQuote(request, { quoteRequest: { priceQuality: PriceQuality.VERIFIED } })).toBe(verified)
  },
)

it('requotes a smaller input when the network fee rises instead of exceeding the budget', async () => {
  const original = quote('2600', '0', '700')
  const recovered = quote('2492', '1', '750')
  mockQuote
    .mockResolvedValueOnce(original)
    .mockResolvedValueOnce(quote('2600', '1', '800'))
    .mockResolvedValueOnce(recovered)
  expect(await getSwapQuote(request, settings)).toBe(recovered)
  expect(mockQuote.mock.calls[2]?.[1]?.quoteRequest).toMatchObject({ sellAmountAfterFee: '2492' })
})

it('does not replace a quote with a worse signed minimum', async () => {
  const original = quote('3000', '8', '300')
  const worse = quote('3000', '9', '300')
  worse.quoteResults.amountsAndCosts.amountsToSign.buyAmount = 1n
  mockQuote.mockResolvedValueOnce(original).mockResolvedValueOnce(worse)
  expect(await getSwapQuote(request, settings)).toBe(original)
})

it('retains the original when optional quote recovery fails', async () => {
  const original = quote('2600', '1', '700')
  mockQuote.mockResolvedValueOnce(original).mockRejectedValueOnce(new Error('unavailable'))
  expect(await getSwapQuote(request, settings)).toBe(original)
})

it('accepts the same output for less input', async () => {
  const original = quote('2600', '1', '700')
  const cheaper = quote('2600', '1', '650')
  mockQuote.mockResolvedValueOnce(original).mockResolvedValueOnce(cheaper)
  expect(await getSwapQuote(request, settings)).toBe(cheaper)
})

it('bounds retries when fees keep increasing', async () => {
  const original = quote('2600', '0', '700')
  mockQuote
    .mockResolvedValueOnce(original)
    .mockResolvedValueOnce(quote('2600', '1', '800'))
    .mockResolvedValueOnce(quote('2500', '1', '900'))
    .mockResolvedValueOnce(quote('2400', '1', '1000'))
  expect(await getSwapQuote(request, settings)).toBe(original)
  expect(mockQuote).toHaveBeenCalledTimes(4)
})

it.each([{ buyTokenDecimals: 18 }, { kind: OrderKind.BUY }, { buyTokenChainId: 100 }])(
  'leaves other quote flows unchanged: %j',
  async (overrides) => {
    const original = quote('2600', '1', '700')
    mockQuote.mockResolvedValueOnce(original)
    expect(await getSwapQuote({ ...request, ...overrides }, settings)).toBe(original)
    expect(mockQuote).toHaveBeenCalledTimes(1)
  },
)

it('keeps fast previews fast', async () => {
  const original = quote('2600', '0', '700')
  mockQuote.mockResolvedValueOnce(original)
  expect(await getSwapQuote(request, { quoteRequest: { priceQuality: PriceQuality.FAST } })).toBe(original)
  expect(mockQuote).toHaveBeenCalledTimes(1)
})

it('spends less for the same whole output using a BUY hint and a genuine SELL requote', async () => {
  const original = quote('2600', '0', '700')
  const recovered = quote('2600', '1', '650')
  const optimized = quote('2260', '1', '520')
  mockQuote
    .mockResolvedValueOnce(original)
    .mockResolvedValueOnce(recovered)
    .mockResolvedValueOnce(quote('2260', '1', '450'))
    .mockResolvedValueOnce(optimized)
  expect(await getSwapQuote(request, settings)).toBe(optimized)
  expect(mockQuote.mock.calls[2]?.[0]).toMatchObject({ kind: OrderKind.BUY, amount: 1n })
  expect(mockQuote.mock.calls[3]?.[0].kind).toBe(OrderKind.SELL)
  expect(mockQuote.mock.calls[3]?.[1]?.quoteRequest).toMatchObject({ sellAmountAfterFee: '2260' })
})

it('keeps the recovered quote if the cheaper price loses a whole token', async () => {
  const recovered = quote('2600', '1', '650')
  mockQuote
    .mockResolvedValueOnce(recovered)
    .mockResolvedValueOnce(recovered)
    .mockResolvedValueOnce(quote('2260', '1', '450'))
    .mockResolvedValueOnce(quote('2260', '0', '520'))
  expect(await getSwapQuote(request, settings)).toBe(recovered)
})
