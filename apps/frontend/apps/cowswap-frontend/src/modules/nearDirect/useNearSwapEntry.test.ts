import { NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import { Token } from '@cowprotocol/currency'

import { act, renderHook } from '@testing-library/react'

import { Field } from 'legacy/state/types'

import { useNearSwapEntry } from './useNearSwapEntry'

const mockInput = NATIVE_CURRENCIES[1]
let mockOutput: Token | undefined
let mockDirectRoutes = true
let mockEnabled = true
const mockRead = jest.fn((_value: unknown): { data?: unknown[]; error?: Error; refetch?: () => void } => ({ data: [] }))
jest.mock('jotai', () => ({ ...jest.requireActual('jotai'), useAtomValue: (value: unknown) => mockRead(value) }))
jest.mock('@cowprotocol/common-hooks', () => ({
  useIsBridgingEnabled: () => true,
  useFeatureFlags: () => ({ isNearIntentsBridgeProviderEnabled: mockEnabled }),
}))
jest.mock('common/hooks/useDirectSwapRoutes', () => ({ useDirectSwapRoutes: () => mockDirectRoutes }))
jest.mock('common/hooks/useSwapRecoveryPage', () => ({ useSwapRecoveryPage: () => true }))
jest.mock('modules/trade', () => ({
  useDerivedTradeState: () => ({
    inputCurrency: mockInput,
    outputCurrency: mockOutput,
    inputCurrencyAmount: { toExact: () => '0.123456789' },
  }),
}))
jest.mock('./nearDirect.atoms', () => ({ nearTokensAtom: 'tokens' }))
jest.mock('./nearSwapAssets.utils', () => ({ nearTokenPickerOptions: () => ({ tokens: [], chains: [] }) }))

it('keeps recovery available on eligible swap pages, including while paused', () => {
  const { result, rerender } = renderHook(() => useNearSwapEntry())
  expect(result.current.showRecovery).toBe(true)
  mockEnabled = false
  rerender()
  expect(result.current.showRecovery).toBe(true)
  expect(result.current.enabled).toBe(false)
  mockEnabled = true
  mockDirectRoutes = false
  rerender()
  expect(result.current.showRecovery).toBe(true)
  expect(result.current.enabled).toBe(false)
  expect(result.current.tokenOptions).toBeUndefined()
})

it('starts a newly selected external source with an empty amount', () => {
  mockDirectRoutes = true
  mockEnabled = true
  const { result } = renderHook(() => useNearSwapEntry())
  act(() => result.current.enter(Field.INPUT, new Token(143, '0x1111111111111111111111111111111111111111', 6, 'USDC')))
  expect(result.current.selection?.amount).toBe('')
})

it.each([
  [true, false],
  [false, true],
])('does not subscribe to the external query when directRoutes=%s enabled=%s', (directRoutes, enabled) => {
  mockDirectRoutes = directRoutes
  mockEnabled = enabled
  mockRead.mockClear()
  renderHook(() => useNearSwapEntry())
  expect(mockRead).not.toHaveBeenCalledWith('tokens')
})

it('keeps picker options stable while the asset query is pending or failed', () => {
  mockDirectRoutes = true
  mockEnabled = true
  mockRead.mockReturnValue({ data: undefined })
  const { result, rerender } = renderHook(() => useNearSwapEntry())
  const options = result.current.tokenOptions
  rerender()
  expect(result.current.tokenOptions).toBe(options)
})

it('exposes a retryable asset failure before any direct swap is selected', () => {
  mockDirectRoutes = true
  mockEnabled = true
  const refetch = jest.fn()
  mockRead.mockReturnValue({ error: new Error('unavailable'), refetch })
  const { result } = renderHook(() => useNearSwapEntry())
  expect(result.current.selection).toBeNull()
  expect(result.current.tokenError).toBe(true)
  act(() => result.current.retryTokens())
  expect(refetch).toHaveBeenCalledTimes(1)
})

it('keeps the entry result and callbacks stable when its inputs are unchanged', () => {
  mockDirectRoutes = true
  mockEnabled = true
  mockRead.mockReturnValue({ data: [] })
  const { result, rerender } = renderHook(() => useNearSwapEntry())
  const previous = result.current
  rerender()
  expect(result.current).toBe(previous)
})

it('reverses a Bitcoin destination to the original sell asset and clears the amount', () => {
  mockDirectRoutes = true
  mockEnabled = true
  mockOutput = NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN]
  const { result } = renderHook(() => useNearSwapEntry())
  act(() => {
    result.current.enter(Field.INPUT, NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN])
  })
  expect(result.current.selection).toEqual({ input: mockOutput, output: NATIVE_CURRENCIES[1], amount: '' })
  mockOutput = undefined
})
