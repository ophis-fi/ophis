import { ARC_USDC, USDC_MAINNET, WETH_MAINNET } from '@cowprotocol/common-const'
import { FractionUtils } from '@cowprotocol/common-utils'
import { OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount } from '@cowprotocol/currency'

import { renderHook } from '@testing-library/react'
import { useLocation } from 'react-router'

import { useDerivedTradeState } from './useDerivedTradeState'
import { useSetupTradeAmountsFromUrl } from './useSetupTradeAmountsFromUrl'
import { useTradeState } from './useTradeState'

import { DEFAULT_TRADE_DERIVED_STATE } from '../types/TradeDerivedState'
import { TradeType } from '../types/TradeType'

jest.mock('react-router', () => ({ useLocation: jest.fn() }))
jest.mock('common/hooks/useNavigate', () => ({ useNavigate: () => jest.fn() }))
jest.mock('./useDerivedTradeState')
jest.mock('./useTradeState')

const updateState = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(useLocation).mockReturnValue({ search: '' } as ReturnType<typeof useLocation>)
  jest.mocked(useTradeState).mockReturnValue({ updateState } as ReturnType<typeof useTradeState>)
  jest.mocked(useDerivedTradeState).mockReturnValue({
    ...DEFAULT_TRADE_DERIVED_STATE,
    inputCurrency: ARC_USDC,
    outputCurrency: ARC_USDC,
    tradeType: TradeType.SWAP,
  })
})

it('does not request an unsolicited one-token quote on an empty Arc swap', () => {
  renderHook(() => useSetupTradeAmountsFromUrl({}))
  expect(updateState).not.toHaveBeenCalled()
})

it('preserves an explicitly entered Arc amount', () => {
  jest.mocked(useDerivedTradeState).mockReturnValue({
    ...DEFAULT_TRADE_DERIVED_STATE,
    inputCurrency: ARC_USDC,
    inputCurrencyAmount: CurrencyAmount.fromRawAmount(ARC_USDC, 10_000_000),
    tradeType: TradeType.SWAP,
  })
  renderHook(() => useSetupTradeAmountsFromUrl({}))
  expect(updateState).not.toHaveBeenCalled()
})

it.each(['sellAmount', 'buyAmount'])('still restores an explicit Arc URL %s', (field) => {
  jest.mocked(useLocation).mockReturnValue({ search: `?${field}=10` } as ReturnType<typeof useLocation>)
  renderHook(() => useSetupTradeAmountsFromUrl({}))
  expect(updateState).toHaveBeenCalledWith(
    expect.objectContaining({
      [field === 'sellAmount' ? 'inputCurrencyAmount' : 'outputCurrencyAmount']: expect.anything(),
    }),
  )
})

it.each([
  [USDC_MAINNET, TradeType.SWAP],
  [ARC_USDC, TradeType.LIMIT_ORDER],
])('preserves default price discovery outside Arc swaps', (inputCurrency, tradeType) => {
  jest.mocked(useDerivedTradeState).mockReturnValue({ ...DEFAULT_TRADE_DERIVED_STATE, inputCurrency, tradeType })
  renderHook(() => useSetupTradeAmountsFromUrl({}))
  expect(updateState).toHaveBeenCalledWith(expect.objectContaining({ inputCurrencyAmount: expect.anything() }))
})

it('keeps the URL sell amount when the URL is cleaned before the parsed amount updates', () => {
  jest.mocked(useDerivedTradeState).mockReturnValue({
    ...DEFAULT_TRADE_DERIVED_STATE,
    inputCurrency: USDC_MAINNET,
    tradeType: TradeType.SWAP,
  })
  jest.mocked(useLocation).mockReturnValue({ search: '?sellAmount=50' } as ReturnType<typeof useLocation>)
  let stored = false
  const { rerender } = renderHook(() => useSetupTradeAmountsFromUrl({ hasStoredAmount: () => stored }))
  expect(updateState).toHaveBeenCalledTimes(1)
  stored = true
  jest.mocked(useLocation).mockReturnValue({ search: '' } as ReturnType<typeof useLocation>)
  rerender()
  expect(updateState).toHaveBeenCalledTimes(1)
})

it('waits for the buy token before applying a URL buy amount without a default sell amount', () => {
  const swap = { ...DEFAULT_TRADE_DERIVED_STATE, inputCurrency: WETH_MAINNET, tradeType: TradeType.SWAP }
  jest.mocked(useDerivedTradeState).mockReturnValue(swap)
  jest.mocked(useLocation).mockReturnValue({ search: '?buyAmount=100' } as ReturnType<typeof useLocation>)

  const { rerender } = renderHook(() => useSetupTradeAmountsFromUrl({}))
  expect(updateState).not.toHaveBeenCalled()

  jest.mocked(useDerivedTradeState).mockReturnValue({ ...swap, outputCurrency: USDC_MAINNET })
  rerender()
  expect(updateState).toHaveBeenCalledTimes(1)
  expect(updateState).toHaveBeenCalledWith({
    orderKind: OrderKind.BUY,
    outputCurrencyAmount: FractionUtils.serializeFractionToJSON(
      CurrencyAmount.fromRawAmount(USDC_MAINNET, 100_000_000),
    ),
  })
})
