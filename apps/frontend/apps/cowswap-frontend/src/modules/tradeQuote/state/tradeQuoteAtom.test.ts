import { createStore, PrimitiveAtom } from 'jotai'

import { NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { AdditionalTargetChainId, BTC_CURRENCY_ADDRESS, PriceQuality } from '@cowprotocol/cow-sdk'
import { Token } from '@cowprotocol/currency'
import { BridgeProviderQuoteError, BridgeQuoteErrors } from '@cowprotocol/sdk-bridging'

import { BitcoinPreview } from 'tradingSdk/bitcoinQuoteIssue'

import { derivedTradeStateAtom, shouldHideQuoteAmountsAtom, type TradeDerivedState } from 'modules/trade'

import { QuoteApiError, QuoteApiErrorCodes } from 'api/cowProtocol/errors/QuoteError'

import {
  currentTradeQuoteAtom,
  DEFAULT_TRADE_QUOTE_STATE,
  tradeQuotesAtom,
  TradeQuoteState,
  updateTradeQuoteAtom,
} from './tradeQuoteAtom'

import { isQuoteExpired } from '../utils/quoteDeadline'

jest.mock('modules/trade', () => ({
  ...jest.requireActual('../../trade/state/shouldHideQuoteAmounts.atom'),
  ...jest.requireMock('../../trade/state/derivedTradeStateAtom'),
}))
jest.mock('modules/trade/state/derivedTradeStateAtom', () => ({
  derivedTradeStateAtom: jest.requireActual<typeof import('jotai')>('jotai').atom(null),
}))
jest.mock('entities/common/isProviderNetworkDeprecated.atom', () => ({
  isProviderNetworkDeprecatedAtom: jest.requireActual<typeof import('jotai')>('jotai').atom(false),
}))
jest.mock('modules/tradeQuote', () => ({
  ...jest.requireActual('./tradeQuoteAtom'),
  ...jest.requireActual('../utils/quoteDeadline'),
}))

const EVM_TOKEN = new Token(1, '0x1234567890123456789012345678901234567890', 6)
const SOL_TOKEN = new Token(AdditionalTargetChainId.SOLANA, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 6)
const RECIPIENT = 'So11111111111111111111111111111111111111112'
const stateAtom = derivedTradeStateAtom as PrimitiveAtom<TradeDerivedState | null>
const QUOTE: TradeQuoteState = {
  ...DEFAULT_TRADE_QUOTE_STATE,
  quote: { quoteResults: { tradeParameters: { sellToken: EVM_TOKEN.address } } },
  bridgeQuote: {
    tradeParameters: {
      sellTokenChainId: 1,
      sellTokenAddress: '0x9876543210987654321098765432109876543210',
      buyTokenChainId: SOL_TOKEN.chainId,
      buyTokenAddress: SOL_TOKEN.address,
      receiver: RECIPIENT,
    },
  },
} as TradeQuoteState

function freshQuote(): TradeQuoteState {
  const now = Math.ceil(Date.now() / 1000)
  return {
    ...DEFAULT_TRADE_QUOTE_STATE,
    localQuoteTimestamp: now,
    quote: {
      quoteResults: {
        tradeParameters: { validFor: 1800 },
        quoteResponse: { expiration: new Date((now + 60) * 1000).toISOString(), quote: { validTo: now + 1800 } },
      },
    },
  } as TradeQuoteState
}

it('keeps only an unchanged, unexpired bridge visible during a background update', () => {
  const quote = {
    ...freshQuote(),
    bridgeQuote: { providerInfo: { dappId: 'test' } },
    isLoading: true,
  } as TradeQuoteState
  const store = setup({ outputCurrency: new Token(42161, EVM_TOKEN.address, 6) }, quote)
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(false)
  store.set(updateTradeQuoteAtom, EVM_TOKEN.address, { hasParamsChanged: true })
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(true)
  store.set(tradeQuotesAtom, { [EVM_TOKEN.address]: { ...quote, localQuoteTimestamp: 1 } })
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(true)
})

it('retains quote age when a refresh starts or fails, and clears it only with the quote', () => {
  const quote = freshQuote()
  const store = setup({ outputCurrency: EVM_TOKEN }, quote)
  store.set(updateTradeQuoteAtom, EVM_TOKEN.address, { isLoading: true })
  expect(store.get(currentTradeQuoteAtom).localQuoteTimestamp).toBe(quote.localQuoteTimestamp)
  expect(isQuoteExpired(store.get(currentTradeQuoteAtom))).toBe(false)
  store.set(updateTradeQuoteAtom, EVM_TOKEN.address, { isLoading: false })
  expect(store.get(currentTradeQuoteAtom).localQuoteTimestamp).toBe(quote.localQuoteTimestamp)
  store.set(updateTradeQuoteAtom, EVM_TOKEN.address, { quote: null })
  expect(store.get(currentTradeQuoteAtom).localQuoteTimestamp).toBeNull()
})

it.each([true, false])('keeps a verification error when a racing preview returns (success: %s)', (previewSucceeded) => {
  const store = setup({ outputCurrency: EVM_TOKEN }, freshQuote())
  const fetchParams = { priceQuality: PriceQuality.OPTIMAL, fetchStartTimestamp: 1, hasParamsChanged: false }
  const error = new QuoteApiError({
    errorType: QuoteApiErrorCodes.QuoteNotVerified,
    description: 'No verified price available.',
  })
  store.set(updateTradeQuoteAtom, EVM_TOKEN.address, { fetchParams, error, quote: null })
  const previewParams = { ...fetchParams, priceQuality: PriceQuality.FAST }
  store.set(updateTradeQuoteAtom, EVM_TOKEN.address, {
    fetchParams: previewParams,
    error: previewSucceeded ? null : error,
    quote: previewSucceeded ? freshQuote().quote : undefined,
  })
  expect(store.get(currentTradeQuoteAtom)).toMatchObject({ quote: null, error, fetchParams })
})

it.each(['changed', 'unknownAge', 'bridge'])(
  'does not display stale or unverifiable amounts during a %s refresh',
  (reason) => {
    const quote = freshQuote()
    const store = setup(
      { outputCurrency: EVM_TOKEN },
      {
        ...quote,
        isLoading: true,
        hasParamsChanged: reason === 'changed',
        localQuoteTimestamp: reason === 'unknownAge' ? null : quote.localQuoteTimestamp,
        bridgeQuote: reason === 'bridge' ? QUOTE.bridgeQuote : null,
      },
    )
    expect(store.get(shouldHideQuoteAmountsAtom)).toBe(true)
  },
)

function setup(state: Partial<TradeDerivedState> = {}, quote: TradeQuoteState = QUOTE): ReturnType<typeof createStore> {
  const store = createStore()
  store.set(stateAtom, {
    inputCurrency: EVM_TOKEN,
    outputCurrency: SOL_TOKEN,
    recipient: RECIPIENT,
    ...state,
  } as TradeDerivedState)
  store.set(tradeQuotesAtom, { [EVM_TOKEN.address]: quote })
  return store
}

it.each([null, '', EVM_TOKEN.address, BTC_CURRENCY_ADDRESS])(
  'clears stale amounts immediately when the Solana recipient is invalid: %s',
  (recipient) => {
    const store = setup({ recipient })
    expect(store.get(currentTradeQuoteAtom)).toBe(DEFAULT_TRADE_QUOTE_STATE)
    expect(store.get(shouldHideQuoteAmountsAtom)).toBe(true)
  },
)

it('hides an earlier EVM swap after selecting a non-EVM destination', () => {
  const previousQuote = { ...QUOTE, bridgeQuote: null }
  const store = setup({ outputCurrency: EVM_TOKEN }, previousQuote)
  expect(store.get(currentTradeQuoteAtom)).toBe(previousQuote)

  store.set(stateAtom, { ...store.get(stateAtom), outputCurrency: SOL_TOKEN } as TradeDerivedState)
  expect(store.get(currentTradeQuoteAtom)).toEqual({
    ...previousQuote,
    quote: null,
    bridgeQuote: null,
    isBridgeQuote: null,
    localQuoteTimestamp: null,
    isStaleDestination: true,
  })
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(true)
})

it.each([
  { buyTokenChainId: AdditionalTargetChainId.BITCOIN },
  { sellTokenChainId: 10 },
  { buyTokenAddress: SOL_TOKEN.address.toLowerCase() },
  { buyTokenAddress: RECIPIENT },
  { receiver: SOL_TOKEN.address },
  { receiver: undefined },
  { bridgeRecipient: SOL_TOKEN.address },
])('hides stale bridge token/chain/recipient amounts: %j', (changes) => {
  const bridgeQuote = QUOTE.bridgeQuote
  if (!bridgeQuote) throw new Error('Missing fixture')
  const store = setup(
    {},
    {
      ...QUOTE,
      bridgeQuote: { ...bridgeQuote, tradeParameters: { ...bridgeQuote.tradeParameters, ...changes } },
    },
  )
  expect(store.get(currentTradeQuoteAtom).quote).toBeNull()
  expect(store.get(currentTradeQuoteAtom).bridgeQuote).toBeNull()
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(true)
})

it('hides an old source-token quote while preserving its current request loading/error', () => {
  const error = new BridgeProviderQuoteError(BridgeQuoteErrors.NO_ROUTES)
  const quote = QUOTE.quote
  if (!quote) throw new Error('Missing fixture')
  const store = setup(
    {},
    {
      ...QUOTE,
      isLoading: true,
      error,
      quote: {
        ...quote,
        quoteResults: {
          ...quote.quoteResults,
          tradeParameters: { ...quote.quoteResults.tradeParameters, sellToken: RECIPIENT },
        },
      },
    },
  )
  expect(store.get(currentTradeQuoteAtom)).toMatchObject({ quote: null, bridgeQuote: null, isLoading: true, error })
})

it('preserves a current quote with a different bridge intermediate token', () => {
  const store = setup()
  expect(store.get(currentTradeQuoteAtom)).toBe(QUOTE)
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(false)
})

it('leaves EVM quote behavior unchanged', () => {
  const evmQuote = { ...QUOTE, bridgeQuote: null }
  const store = setup({ outputCurrency: EVM_TOKEN, recipient: null }, evmQuote)
  expect(store.get(currentTradeQuoteAtom)).toBe(evmQuote)
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(false)
})

it('hides non-EVM amounts when switching back to EVM until the new quote arrives', () => {
  const store = setup()
  expect(store.get(currentTradeQuoteAtom)).toBe(QUOTE)

  store.set(stateAtom, { ...store.get(stateAtom), outputCurrency: EVM_TOKEN, recipient: null } as TradeDerivedState)
  expect(store.get(currentTradeQuoteAtom)).toMatchObject({
    quote: null,
    bridgeQuote: null,
    isLoading: false,
    isStaleDestination: true,
  })
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(true)

  const evmQuote = { ...QUOTE, bridgeQuote: null }
  store.set(tradeQuotesAtom, { [EVM_TOKEN.address]: evmQuote })
  expect(store.get(currentTradeQuoteAtom)).toBe(evmQuote)
  expect(store.get(shouldHideQuoteAmountsAtom)).toBe(false)
})

it('passes only dry pricing through the empty Bitcoin recipient gate and discards any cached order', () => {
  const error = new BitcoinPreview('10', {
    amount: 10n,
    sellTokenChainId: 1,
    sellTokenAddress: EVM_TOKEN.address,
  } as ConstructorParameters<typeof BitcoinPreview>[1])
  const store = setup(
    { outputCurrency: NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN], recipient: null },
    { ...QUOTE, error },
  )
  expect(store.get(currentTradeQuoteAtom)).toMatchObject({ error, quote: null, bridgeQuote: null })
})
