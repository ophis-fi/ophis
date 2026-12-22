import { createElement, type ReactElement, type ReactNode } from 'react'

import { NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import { Token } from '@cowprotocol/currency'

import { act, renderHook } from '@testing-library/react'

import { BitcoinNetworkContext } from 'common/state/bitcoinNetwork'

import { useBitcoinDepositQuote } from './useBitcoinDepositQuote'

const mockRequest = jest.fn()
const mockPreview = jest.fn()
jest.mock('../nearDirect.service', () => ({
  previewBitcoinDeposit: (...args: unknown[]) => mockPreview(...args),
  requestNearQuote: (...args: unknown[]) => mockRequest(...args),
  getNearFundingDeadline: () => Date.now() + 120000,
  isNearAddress: (_chain: string, value: string) => !!value,
}))

const selection = {
  slippage: 42,
  source: { blockchain: 'btc', symbol: 'BTC', assetId: 'native', decimals: 8, price: 1 },
  destination: { blockchain: 'arb', symbol: 'USDC', assetId: 'usdc', decimals: 6, price: 1 },
  input: NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN],
  output: new Token(42161, '0x1111111111111111111111111111111111111111', 6, 'USDC'),
  amount: '0.001',
  recipient: 'receiver',
  refundTo: 'refund',
  disabled: false,
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.replaceProperty(process, 'env', { ...process.env, REACT_APP_NEAR_API_KEY: 'test' })
  mockPreview.mockReset().mockResolvedValue({ amountOut: '51789000', timeEstimate: 30 })
  mockRequest.mockReset().mockResolvedValue({ response: { quote: { amountOut: '51789000' } } })
})

afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

it('only compares a current quote with both addresses and drops it on edits and expiry', async () => {
  const { result, rerender } = renderHook(useBitcoinDepositQuote, { initialProps: { ...selection, refundTo: '' } })
  expect(result.current.comparing).toBe(true)
  await act(async () => jest.advanceTimersByTimeAsync(500))
  expect(mockRequest).not.toHaveBeenCalled()
  expect(mockPreview).toHaveBeenCalledWith(selection.source, selection.destination, '0.001', 42)
  expect(result.current.preview?.toExact()).toBe('51.789')
  expect(result.current.transfer).toBeUndefined()
  rerender(selection)
  expect(result.current.preview).toBeUndefined()
  expect(result.current.comparing).toBe(true)
  await act(async () => jest.advanceTimersByTimeAsync(500))
  expect(mockRequest).toHaveBeenCalledWith(selection.source, selection.destination, '0.001', 'receiver', 'refund', 42)
  expect(result.current.alternative?.toExact()).toBe('51.789')
  rerender({ ...selection, recipient: 'new' })
  expect(result.current.alternative).toBeUndefined()
  await act(async () => jest.advanceTimersByTimeAsync(500))
  expect(result.current.alternative?.toExact()).toBe('51.789')
  await act(async () => jest.advanceTimersByTimeAsync(60000))
  expect(result.current.alternative).toBeUndefined()
  expect(result.current.comparing).toBe(true)
  mockRequest.mockResolvedValueOnce({ response: { quote: { amountOut: '52000000' } } })
  await act(async () => jest.advanceTimersByTimeAsync(500))
  expect(mockRequest).toHaveBeenCalledTimes(3)
  expect(result.current.alternative?.toExact()).toBe('52')
})

it('never requests a Bitcoin deposit on Lightning', async () => {
  function wrapper({ children }: { children: ReactNode }): ReactElement {
    return createElement(BitcoinNetworkContext.Provider, { value: ['Lightning', jest.fn()] }, children)
  }
  const { result } = renderHook(useBitcoinDepositQuote, { initialProps: selection, wrapper })
  await act(async () => jest.advanceTimersByTimeAsync(500))
  expect(result.current.eligible).toBe(false)
  expect(mockPreview).not.toHaveBeenCalled()
  expect(mockRequest).not.toHaveBeenCalled()
})

it('ignores a superseded request even after the response arrives', async () => {
  let complete: (value: unknown) => void = () => undefined
  mockRequest.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  const { result, rerender } = renderHook(useBitcoinDepositQuote, { initialProps: selection })
  await act(async () => jest.advanceTimersByTimeAsync(500))
  rerender({ ...selection, amount: '0.0001' })
  await act(async () => complete({ response: { quote: { amountOut: '99000000' } } }))
  expect(result.current.alternative).toBeUndefined()
  expect(result.current.comparing).toBe(true)
})
