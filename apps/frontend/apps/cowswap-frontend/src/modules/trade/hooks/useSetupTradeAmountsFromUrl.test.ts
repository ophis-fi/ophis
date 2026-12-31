import { ARC_USDC, HYPEREVM_USDT0, USDC_MAINNET, WETH_MAINNET } from '@cowprotocol/common-const'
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

it.each([ARC_USDC, HYPEREVM_USDT0])('waits for a swap amount on $chainId', (inputCurrency) => {
  jest.mocked(useDerivedTradeState).mockReturnValue({
    ...DEFAULT_TRADE_DERIVED_STATE,
    inputCurrency,
    tradeType: TradeType.SWAP,
  })
  renderHook(() => useSetupTradeAmountsFromUrl({}))
  expect(updateState).not.toHaveBeenCalled()
})

it('preserves the HyperEVM amount from a swap link', () => {
  jest.mocked(useDerivedTradeState).mockReturnValue({
    ...DEFAULT_TRADE_DERIVED_STATE,
    inputCurrency: HYPEREVM_USDT0,
    tradeType: TradeType.SWAP,
  })
  jest.mocked(useLocation).mockReturnValue({ search: '?sellAmount=10' } as ReturnType<typeof useLocation>)
  renderHook(() => useSetupTradeAmountsFromUrl({}))
  const amount = CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, 10_000_000)
  expect(updateState).toHaveBeenCalledWith(
    expect.objectContaining({ inputCurrencyAmount: FractionUtils.serializeFractionToJSON(amount) }),
  )
})

it.each(['?buyAmount=1', '?orderKind=buy', '?orderKind=buy&buyAmount=1&sellAmount=10'])(
  'keeps HyperEVM links in exact-input mode for %s',
  (search) => {
    jest.mocked(useDerivedTradeState).mockReturnValue({
      ...DEFAULT_TRADE_DERIVED_STATE,
      inputCurrency: HYPEREVM_USDT0,
      outputCurrency: HYPEREVM_USDT0,
      tradeType: TradeType.SWAP,
    })
    jest.mocked(useLocation).mockReturnValue({ search } as ReturnType<typeof useLocation>)
    const onAmountsUpdate = jest.fn()
    renderHook(() => useSetupTradeAmountsFromUrl({ onAmountsUpdate }))
    const amount = CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, 10_000_000)
    expect(updateState).toHaveBeenCalledWith({
      orderKind: OrderKind.SELL,
      ...(search.includes('sellAmount') ? { inputCurrencyAmount: FractionUtils.serializeFractionToJSON(amount) } : {}),
    })
    expect(onAmountsUpdate).not.toHaveBeenCalled()
  },
)

it.each(['', '?sellAmount=10'])('drops persisted BUY amounts when entering HyperEVM with %s', (search) => {
  const amount = CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, 10_000_000)
  jest.mocked(useDerivedTradeState).mockReturnValue({
    ...DEFAULT_TRADE_DERIVED_STATE,
    inputCurrency: HYPEREVM_USDT0,
    orderKind: OrderKind.BUY,
    inputCurrencyAmount: CurrencyAmount.fromRawAmount(HYPEREVM_USDT0, 1_000_000),
    outputCurrencyAmount: amount,
    tradeType: TradeType.SWAP,
  })
  jest.mocked(useLocation).mockReturnValue({ search } as ReturnType<typeof useLocation>)
  renderHook(() => useSetupTradeAmountsFromUrl({ hasStoredAmount: () => true }))
  expect(updateState).toHaveBeenCalledWith({
    orderKind: OrderKind.SELL,
    outputCurrencyAmount: null,
    inputCurrencyAmount: search ? FractionUtils.serializeFractionToJSON(amount) : null,
  })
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
])('preserves default price discovery on other routes', (inputCurrency, tradeType) => {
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
  const amount = CurrencyAmount.fromRawAmount(USDC_MAINNET, 100_000_000)
  const outputCurrencyAmount = FractionUtils.serializeFractionToJSON(amount)
  expect(updateState.mock.calls).toEqual([[{ orderKind: OrderKind.BUY, outputCurrencyAmount }]])
})
