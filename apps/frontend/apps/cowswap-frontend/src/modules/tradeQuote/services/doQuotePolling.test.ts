import { ARC_CHAIN_ID, ARC_EURC, ARC_USDC, HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'
import { OrderKind, PriceQuality, type QuoteAndPost, SupportedChainId } from '@cowprotocol/cow-sdk'

import { doQuotePolling, QuoteUpdateContext } from './doQuotePolling'

import { DEFAULT_TRADE_QUOTE_STATE } from '../state/tradeQuoteAtom'

function context(chainId: SupportedChainId): QuoteUpdateContext {
  return {
    currentQuote: DEFAULT_TRADE_QUOTE_STATE,
    quoteParams: {
      sellTokenChainId: chainId,
      buyTokenChainId: chainId,
      sellTokenAddress: ARC_USDC.address,
      buyTokenAddress: ARC_EURC.address,
      sellTokenDecimals: 6,
      buyTokenDecimals: 6,
      amount: 1000000n,
      kind: OrderKind.SELL,
      account: '0x1111111111111111111111111111111111111111',
      appCode: 'test',
    },
    appData: undefined,
    fetchQuote: jest.fn().mockResolvedValue(undefined),
    hasParamsChanged: true,
    forceUpdate: false,
    isBrowserOnline: true,
    isConfirmOpen: false,
    fastQuote: true,
  }
}

it.each([ARC_CHAIN_ID, HYPEREVM_CHAIN_ID])('requests one optimal quote on chain %i', (chainId) => {
  const request = context(chainId)
  expect(doQuotePolling(request)).toBe(true)
  expect(request.fetchQuote).toHaveBeenCalledTimes(1)
  expect(request.fetchQuote).toHaveBeenCalledWith(expect.objectContaining({ priceQuality: PriceQuality.OPTIMAL }))
})

it('preserves fast quotes on Ethereum', () => {
  const ethereum = context(SupportedChainId.MAINNET)
  doQuotePolling(ethereum)
  expect(ethereum.fetchQuote).toHaveBeenCalledTimes(2)
})

it('never replaces an actionable quote with a fast preview during a timed refresh', () => {
  const now = Math.ceil(Date.now() / 1000)
  const update = context(SupportedChainId.MAINNET)
  update.forceUpdate = true
  update.hasParamsChanged = false
  update.currentQuote = {
    ...DEFAULT_TRADE_QUOTE_STATE,
    localQuoteTimestamp: now,
    quote: {
      quoteResults: {
        appDataInfo: {},
        tradeParameters: { validFor: 1800 },
        quoteResponse: { expiration: new Date((now + 50) * 1000).toISOString(), quote: { validTo: now + 1800 } },
      },
    } as QuoteAndPost,
  }
  expect(doQuotePolling({ ...update, isConfirmOpen: true })).toBe(false)
  expect(doQuotePolling(update)).toBe(true)
  expect(update.fetchQuote).toHaveBeenCalledTimes(1)
  expect(update.fetchQuote).toHaveBeenCalledWith(expect.objectContaining({ priceQuality: PriceQuality.OPTIMAL }))
})

it('does not refresh hidden or offline tabs even when forced', () => {
  const hidden = { ...context(ARC_CHAIN_ID), forceUpdate: true, isBrowserOnline: false }
  expect(doQuotePolling(hidden)).toBe(false)
  expect(hidden.fetchQuote).not.toHaveBeenCalled()
})

it('does not overlap a slow request with a timed refresh', () => {
  const pending = {
    ...context(ARC_CHAIN_ID),
    currentQuote: { ...DEFAULT_TRADE_QUOTE_STATE, isLoading: true },
    hasParamsChanged: false,
    forceUpdate: true,
  }
  expect(doQuotePolling(pending)).toBe(false)
  expect(pending.fetchQuote).not.toHaveBeenCalled()
  expect(doQuotePolling({ ...pending, hasParamsChanged: true })).toBe(true)
  expect(pending.fetchQuote).toHaveBeenCalledTimes(1)
})
