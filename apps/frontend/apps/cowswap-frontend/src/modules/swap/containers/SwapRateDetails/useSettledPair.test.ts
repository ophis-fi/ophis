import { getDefaultStore } from 'jotai'

import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { act, renderHook, waitFor } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'

import { fetchSettledPair, SettledPair } from './settledPair.service'
import { useSettledPair } from './useSettledPair'

jest.mock('cowSdk', () => ({ orderBookApi: { context: { baseUrls: { 42161: 'https://orderbook.test' } } } }))
jest.mock('./settledPair.service', () => ({ fetchSettledPair: jest.fn() }))

const fetchPair = jest.mocked(fetchSettledPair)
const client = getDefaultStore().get(queryClientAtom)
const chain = SupportedChainId.ARBITRUM_ONE
const sell = '0x' + '1'.repeat(40),
  buy = '0x' + '2'.repeat(40)
beforeEach(() => {
  client.clear()
  fetchPair.mockReset()
})

it('recovers from a failed history request and distinguishes an empty batch from loading', async () => {
  fetchPair.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(null)
  const { result } = renderHook(() => useSettledPair(chain, sell, buy))
  expect(result.current).toEqual({ data: undefined, failed: false })
  await waitFor(() => expect(result.current.failed).toBe(true))
  await act(async () => {
    await client.invalidateQueries()
  })
  await waitFor(() => expect(result.current).toEqual({ data: null, failed: false }))
})

it('discards a late history result after changing the pair', async () => {
  let finish: (value: SettledPair | null) => void = () => {
    throw new Error('Request not started')
  }
  fetchPair
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValueOnce(null)
  const { result, rerender } = renderHook(({ output }) => useSettledPair(chain, sell, output), {
    initialProps: { output: buy },
  })
  await waitFor(() => expect(fetchPair).toHaveBeenCalledTimes(1))
  rerender({ output: sell })
  await waitFor(() => expect(result.current.data).toBeNull())
  await act(async () => {
    finish({ auctionId: 4 } as SettledPair)
  })
  expect(result.current.data).toBeNull()
})
