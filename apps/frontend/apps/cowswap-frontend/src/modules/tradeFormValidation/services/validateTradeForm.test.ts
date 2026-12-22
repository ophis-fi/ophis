import { AdditionalTargetChainId, OrderKind, PriceQuality } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount, Percent } from '@cowprotocol/currency'

import { TradeType } from 'modules/trade'
import type { TradeQuoteState } from 'modules/tradeQuote'

import { validateTradeForm } from './validateTradeForm'

import { ApproveRequiredReason } from '../../erc20Approve/types'
import { TradeFormValidation, TradeFormValidationContext } from '../types'

const mockCurrencyAmount = (value: string): CurrencyAmount<Currency> =>
  ({
    toExact: () => value,
    equalTo: (other: unknown) => value === String(other),
    quotient: { toString: () => value },
    lessThan: (other: unknown) => Number(value) < Number((other as CurrencyAmount<Currency>).toExact()),
  }) as unknown as CurrencyAmount<Currency>

describe('validateTradeForm - xStock logic', () => {
  const baseContext: Partial<TradeFormValidationContext> = {
    derivedTradeState: {
      orderKind: OrderKind.SELL,
      slippage: null,
      inputCurrencyAmount: mockCurrencyAmount('100'),
      outputCurrencyAmount: mockCurrencyAmount('100'),
      inputCurrency: { address: '0x1', chainId: 1 } as unknown as Currency,
      outputCurrency: { address: '0x2', chainId: 1 } as unknown as Currency,
      inputCurrencyBalance: mockCurrencyAmount('1000'),
      outputCurrencyBalance: mockCurrencyAmount('1000'),
      inputCurrencyFiatAmount: null,
      outputCurrencyFiatAmount: null,
      recipient: '0x123',
      isQuoteBasedOrder: true,
      tradeType: TradeType.SWAP,
    },
    tradeQuote: { isLoading: false } as unknown as TradeQuoteState,
    isOnline: true,
    isSupportedWallet: true,
    account: '0x123',
    isApproveRequired: ApproveRequiredReason.NotRequired,
    isWrapUnwrap: false,
    isSafeReadonlyUser: false,
    isSwapUnsupported: false,
    isTokenPolicyDenied: false,
    recipientEnsAddress: null,
    isInsufficientBalanceOrderAllowed: false,
    isProviderNetworkUnsupported: false,
    isProviderNetworkDeprecated: false,
    intermediateTokenToBeImported: false,
    isAccountProxyLoading: false,
    isProxySetupValid: true,
    customTokenError: undefined,
    isRestrictedForCountry: false,
    isBalancesLoading: false,
    isBundlingSupported: true,
    isInputCurrencyXstock: false,
    isOutputCurrencyXstock: false,
  }

  test.each([
    ['loading', TradeFormValidation.AllowanceLoading],
    ['unavailable', TradeFormValidation.AllowanceUnavailable],
  ] as const)('blocks an ERC-20 swap when the allowance is %s', (allowanceStatus, expected) => {
    const context = { ...baseContext, allowanceStatus } as TradeFormValidationContext
    expect(validateTradeForm(context)).toContain(expected)
    expect(validateTradeForm({ ...context, isWrapUnwrap: true })).not.toContain(expected)
    expect(validateTradeForm({ ...context, allowanceStatus: undefined })).not.toContain(expected)
  })

  test.each([false, true])('an expired quote stays blocked while refreshing: %s', (isLoading) => {
    const now = Math.ceil(Date.now() / 1000)
    const context = {
      ...baseContext,
      tradeQuote: {
        isLoading,
        localQuoteTimestamp: now,
        fetchParams: { priceQuality: PriceQuality.OPTIMAL },
        quote: {
          quoteResults: {
            tradeParameters: { validFor: 1800 },
            quoteResponse: { expiration: new Date((now - 5) * 1000).toISOString(), quote: { validTo: now + 1800 } },
          },
        },
      },
    } as TradeFormValidationContext
    expect(validateTradeForm(context)).toContain(TradeFormValidation.QuoteExpired)
  })

  test('keeps an unchanged bridge actionable while refreshing and still enforces proxy checks', () => {
    const now = Math.ceil(Date.now() / 1000)
    const context = {
      ...baseContext,
      derivedTradeState: { ...baseContext.derivedTradeState, outputCurrency: { chainId: 42161 }, recipient: null },
      tradeQuote: {
        isLoading: true,
        hasParamsChanged: false,
        bridgeQuote: { providerInfo: { dappId: 'test' } },
        localQuoteTimestamp: now,
        fetchParams: { priceQuality: PriceQuality.OPTIMAL },
        quote: {
          quoteResults: {
            tradeParameters: { validFor: 1800 },
            quoteResponse: { expiration: new Date((now + 50) * 1000).toISOString(), quote: { validTo: now + 1800 } },
          },
        },
      },
    } as TradeFormValidationContext
    expect(validateTradeForm(context) ?? []).not.toContain(TradeFormValidation.QuoteLoading)
    expect(validateTradeForm({ ...context, isAccountProxyLoading: true })).toContain(
      TradeFormValidation.ProxyAccountLoading,
    )
    context.tradeQuote.hasParamsChanged = true
    expect(validateTradeForm(context)).toContain(TradeFormValidation.QuoteLoading)
  })

  test.each([false, true])('only a changed-input refresh blocks a current same-chain quote: %s', (hasParamsChanged) => {
    const context = {
      ...baseContext,
      tradeQuote: { isLoading: true, hasParamsChanged, quote: {} },
    } as TradeFormValidationContext
    expect(validateTradeForm(context)?.includes(TradeFormValidation.QuoteLoading)).toBe(hasParamsChanged)
  })

  test('shows xStock minimum trade size for sell orders when xStock sell amount is below $10', () => {
    const context = {
      ...baseContext,
      isInputCurrencyXstock: true,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        inputCurrencyFiatAmount: mockCurrencyAmount('5'),
        outputCurrencyFiatAmount: mockCurrencyAmount('50'),
      },
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result).toContain(TradeFormValidation.XstockMinimumTradeSize)
  })

  test('does not show xStock minimum trade size for sell orders when xStock sell amount is exactly $10', () => {
    const context = {
      ...baseContext,
      isInputCurrencyXstock: true,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        inputCurrencyFiatAmount: mockCurrencyAmount('10'),
        outputCurrencyFiatAmount: mockCurrencyAmount('50'),
      },
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result).not.toContain(TradeFormValidation.XstockMinimumTradeSize)
  })

  test('does not show xStock minimum trade size for sell orders when xStock sell amount is above $10', () => {
    const context = {
      ...baseContext,
      isInputCurrencyXstock: true,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        inputCurrencyFiatAmount: mockCurrencyAmount('15'),
        outputCurrencyFiatAmount: mockCurrencyAmount('5'),
      },
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result || []).not.toContain(TradeFormValidation.XstockMinimumTradeSize)
  })

  test('shows xStock minimum trade size for buy orders when xStock buy amount is below $10', () => {
    const context = {
      ...baseContext,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        orderKind: OrderKind.BUY,
        inputCurrencyFiatAmount: mockCurrencyAmount('50'),
        outputCurrencyFiatAmount: mockCurrencyAmount('5'),
      },
      isOutputCurrencyXstock: true,
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result).toContain(TradeFormValidation.XstockMinimumTradeSize)
  })

  test('does not show xStock minimum trade size for buy orders when xStock buy amount is above $10', () => {
    const context = {
      ...baseContext,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        orderKind: OrderKind.BUY,
        inputCurrencyFiatAmount: mockCurrencyAmount('5'),
        outputCurrencyFiatAmount: mockCurrencyAmount('15'),
      },
      isOutputCurrencyXstock: true,
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result || []).not.toContain(TradeFormValidation.XstockMinimumTradeSize)
  })

  test('shows xStock minimum trade size for sell orders when xStock is only on the buy side', () => {
    const context = {
      ...baseContext,
      isOutputCurrencyXstock: true,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        inputCurrencyFiatAmount: mockCurrencyAmount('5'),
        outputCurrencyFiatAmount: mockCurrencyAmount('5'),
      },
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result).toContain(TradeFormValidation.XstockMinimumTradeSize)
  })

  test('shows xStock minimum trade size for buy orders when xStock is only on the sell side', () => {
    const context = {
      ...baseContext,
      isInputCurrencyXstock: true,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        orderKind: OrderKind.BUY,
        inputCurrencyFiatAmount: mockCurrencyAmount('5'),
        outputCurrencyFiatAmount: mockCurrencyAmount('5'),
      },
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result).toContain(TradeFormValidation.XstockMinimumTradeSize)
  })

  test('prioritizes xStock minimum trade size over quote errors', () => {
    const context = {
      ...baseContext,
      isInputCurrencyXstock: true,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        inputCurrencyFiatAmount: mockCurrencyAmount('5'),
        outputCurrencyFiatAmount: mockCurrencyAmount('50'),
      },
      tradeQuote: {
        isLoading: false,
        error: new Error('Insufficient liquidity'),
      },
    } as unknown as TradeFormValidationContext

    const result = validateTradeForm(context)
    expect(result).toEqual([TradeFormValidation.XstockMinimumTradeSize])
  })

  test.each([undefined, 20, 1])('enforces the widget price-impact policy for %s percent', (impact) => {
    const context = {
      ...baseContext,
      injectedWidgetParams: { disableTrade: { whenPriceImpactIsHigherThan: 10 } },
      tradePriceImpact: { loading: false, priceImpact: impact === undefined ? undefined : new Percent(impact, 100) },
    } as TradeFormValidationContext
    const violations = validateTradeForm(context)
    expect(violations?.includes(TradeFormValidation.DisableTradeWithHighPriceImpact)).toBe(impact === 20)
    expect(violations?.includes(TradeFormValidation.DisableTradeWithUnknownPriceImpact)).toBe(impact === undefined)
  })

  test('blocks a trade denied by the Ophis token policy', () => {
    const context = { ...baseContext, isTokenPolicyDenied: true } as unknown as TradeFormValidationContext

    expect(validateTradeForm(context)).toContain(TradeFormValidation.TokenPolicyDenied)
  })

  test.each([
    [AdditionalTargetChainId.SOLANA, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', false],
    [AdditionalTargetChainId.BITCOIN, '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', false],
    [AdditionalTargetChainId.SOLANA, '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', true],
    [AdditionalTargetChainId.BITCOIN, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', true],
    [AdditionalTargetChainId.SOLANA, '', true],
    [AdditionalTargetChainId.BITCOIN, undefined, true],
    [AdditionalTargetChainId.SOLANA, '0x1234567890123456789012345678901234567890', true],
  ])('validates recipient for destination %s', (chainId, recipient, invalid) => {
    const context = {
      ...baseContext,
      derivedTradeState: {
        ...baseContext.derivedTradeState,
        outputCurrency: { address: 'destination-token', chainId },
        recipient,
      },
    } as TradeFormValidationContext
    expect(validateTradeForm(context)?.includes(TradeFormValidation.RecipientInvalid) ?? false).toBe(invalid)
  })
})
