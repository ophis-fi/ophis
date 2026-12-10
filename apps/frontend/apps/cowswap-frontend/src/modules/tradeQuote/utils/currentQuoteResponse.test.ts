import { NATIVE_CURRENCIES, WRAPPED_NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { OrderKind, QuoteAndPost, SupportedChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { currentQuoteResponse } from './currentQuoteResponse'

import type { TradeQuoteState } from '../state/tradeQuoteAtom'

const chain = SupportedChainId.ARBITRUM_ONE
const sell = new Token(chain, '0x' + '1'.repeat(40), 18)
const buy = new Token(chain, '0x' + '2'.repeat(40), 6)
const amount = CurrencyAmount.fromRawAmount(sell, '10000000000000000')
const response = {
  id: 123,
  expiration: '2099-01-01T00:00:00Z',
  quote: { sellToken: sell.address, buyToken: buy.address },
}
const quote = {
  quoteResults: {
    tradeParameters: { kind: OrderKind.SELL, amount: amount.quotient.toString() },
    quoteResponse: response,
    orderTypedData: { domain: { chainId: chain } },
  },
} as QuoteAndPost
const state: TradeQuoteState = {
  quote,
  isBridgeQuote: false,
  bridgeQuote: null,
  fetchParams: null,
  error: null,
  hasParamsChanged: false,
  isLoading: false,
  localQuoteTimestamp: null,
}
it('binds the quote and its route to the current pair, amount, and chain', () => {
  expect(currentQuoteResponse(state, false, sell, buy, amount, null, OrderKind.SELL)).toBe(response)
  expect(
    currentQuoteResponse(state, false, sell, buy, CurrencyAmount.fromRawAmount(sell, '1'), null, OrderKind.SELL),
  ).toBeUndefined()
  expect(currentQuoteResponse(state, false, buy, sell, amount, null, OrderKind.SELL)).toBeUndefined()
  const stale = {
    ...quote,
    quoteResults: {
      ...quote.quoteResults,
      orderTypedData: {
        ...quote.quoteResults.orderTypedData,
        domain: { ...quote.quoteResults.orderTypedData.domain, chainId: 1 },
      },
    },
  }
  expect(
    currentQuoteResponse({ ...state, quote: stale }, false, sell, buy, amount, null, OrderKind.SELL),
  ).toBeUndefined()
  expect(
    currentQuoteResponse({ ...state, hasParamsChanged: true }, false, sell, buy, amount, null, OrderKind.SELL),
  ).toBeUndefined()
})

it('accepts a native-funded exact-output quote only for the wrapped token used in the orderbook request', () => {
  const desired = CurrencyAmount.fromRawAmount(buy, '1000000')
  const native = NATIVE_CURRENCIES[chain]
  const wrapped = WRAPPED_NATIVE_CURRENCIES[chain]
  const valid = { ...response, quote: { ...response.quote, sellToken: wrapped.address } }
  const exactOutput = {
    ...quote,
    quoteResults: {
      ...quote.quoteResults,
      tradeParameters: {
        ...quote.quoteResults.tradeParameters,
        kind: OrderKind.BUY,
        amount: desired.quotient.toString(),
      },
      quoteResponse: {
        ...quote.quoteResults.quoteResponse,
        ...valid,
        quote: { ...quote.quoteResults.quoteResponse.quote, ...valid.quote, kind: OrderKind.BUY },
      },
    },
  }
  expect(
    currentQuoteResponse({ ...state, quote: exactOutput }, false, native, buy, null, desired, OrderKind.BUY),
  ).toEqual(exactOutput.quoteResults.quoteResponse)
  expect(
    currentQuoteResponse({ ...state, quote: exactOutput }, false, sell, buy, null, desired, OrderKind.BUY),
  ).toBeUndefined()
})
