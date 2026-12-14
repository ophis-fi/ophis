import { getDefaultStore } from 'jotai'

import { OrderKind } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { act, renderHook, waitFor } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'

import { usdcForwardFee } from 'modules/cctp'

import { useBridgePreview } from './useBridgePreview'

jest.mock('modules/cctp', () => ({ usdcForwardFee: jest.fn() }))

const input = new Token(1, '0x' + '1'.repeat(40), 6)
const output = new Token(42161, '0x' + '2'.repeat(40), 6)
const client = getDefaultStore().get(queryClientAtom)
const fee = jest.mocked(usdcForwardFee)
const send: () => Promise<void> = jest.fn()
type Args = Parameters<typeof useBridgePreview>

function usePreview({ raw, circle }: { raw: string; circle: boolean }): ReturnType<typeof useBridgePreview> {
  const amount = CurrencyAmount.fromRawAmount(input, raw)
  return useBridgePreview(
    { input, output, amount, enabled: true, recipient: null, recipientAddress: null, orderKind: OrderKind.SELL },
    { active: false, sign: send } as Args[1],
    { active: true, asset: 'USDC', circle, flow: { bridge: send } } as Args[2],
    undefined,
  )
}

beforeEach(() => {
  client.clear()
  fee.mockReset()
})
afterEach(() => expect(send).not.toHaveBeenCalled())

it('ignores a late Circle fee during debounce and skips Circle for Across', async () => {
  let finish!: (fee: bigint) => void
  const pending = new Promise<bigint>((resolve) => {
    finish = resolve
  })
  fee.mockReturnValueOnce(pending).mockResolvedValueOnce(2n)
  const { result, rerender } = renderHook(usePreview, { initialProps: { raw: '100', circle: true } })
  await waitFor(() => expect(fee).toHaveBeenCalledTimes(1))
  rerender({ raw: '200', circle: true })
  await act(async () => finish(1n))
  expect(fee).toHaveBeenCalledTimes(1)
  expect(result.current.output).toBeNull()
  await waitFor(() => expect(result.current.output?.quotient.toString()).toBe('198'))
  rerender({ raw: '200', circle: false })
  expect(result.current.output).toBeNull()
  expect(fee).toHaveBeenCalledTimes(2)
})

it('recovers after a failed fee request and retry', async () => {
  fee.mockRejectedValue(new Error('offline'))
  const { result } = renderHook(usePreview, { initialProps: { raw: '300', circle: true } })
  await waitFor(() => expect(result.current.failed).toBe(true), { timeout: 3000 })
  expect(result.current.output).toBeNull()
  fee.mockResolvedValue(3n)
  await act(() => client.invalidateQueries())
  await waitFor(() => expect(result.current.output?.quotient.toString()).toBe('297'))
  expect(result.current.failed).toBe(false)
})
