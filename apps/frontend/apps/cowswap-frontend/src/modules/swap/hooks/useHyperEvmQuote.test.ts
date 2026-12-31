import { act, renderHook } from '@testing-library/react'

import { useHyperEvmQuote } from './useHyperEvmQuote'

function reply(fields: object = {}): Response {
  const data = {
    amount: '1',
    sell: 'HYPE',
    buyAmount: '70.12',
    venue: 'HyperSwap',
    block: 55102419,
    expiresAt: Date.now() + 5000,
    ...fields,
  }
  return { ok: true, json: async () => data } as Response
}

async function settle(): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(400)
  })
}

beforeEach(() => {
  jest.useFakeTimers()
})
afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

it('debounces edits, posts only sell and amount and removes an expired quote', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(reply())
  const { result, rerender } = renderHook((amount: string) => useHyperEvmQuote('HYPE', amount), { initialProps: '10' })
  rerender('1')
  await settle()
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledWith(
    '/api/hyperevm/market',
    expect.objectContaining({
      method: 'POST',
      credentials: 'omit',
      body: JSON.stringify({ sell: 'HYPE', amount: '1' }),
    }),
  )
  expect(result.current.quote?.buyAmount).toBe('70.12')
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5000)
  })
  expect(result.current.quote).toBeUndefined()
  expect(result.current.error).toMatch(/expired/)
  expect(fetcher).toHaveBeenCalledTimes(1)
  fetcher.mockResolvedValueOnce(reply({ buyAmount: '68.64' }))
  act(() => result.current.refresh())
  await settle()
  expect(result.current.quote?.buyAmount).toBe('68.64')
})

it('clears the old result on reversal and enforces six USDT0 decimals', async () => {
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(reply({ sell: 'USDT0', amount: '60', buyAmount: '0.85' }))
  const { result, rerender } = renderHook(
    ({ sell, amount }: { sell: 'HYPE' | 'USDT0'; amount: string }) => useHyperEvmQuote(sell, amount),
    { initialProps: { sell: 'HYPE' as const, amount: '1' } },
  )
  await settle()
  expect(result.current.quote?.buyAmount).toBe('70.12')
  rerender({ sell: 'USDT0', amount: '1.0000001' })
  expect(result.current.quote).toBeUndefined()
  await settle()
  rerender({ sell: 'USDT0', amount: '60' })
  await settle()
  expect(result.current.quote?.buyAmount).toBe('0.85')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it.each(['Project X', 'Nest', 'UltraSolid'])('accepts a verified %s comparison', async (venue) => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(reply({ venue }))
  const { result } = renderHook(() => useHyperEvmQuote('HYPE', '1'))
  await settle()
  expect(result.current.quote?.venue).toBe(venue)
})

it.each([
  { amount: '2' },
  { sell: 'USDT0' },
  { buyAmount: '0' },
  { buyAmount: '0.1234567' },
  { expiresAt: 1 },
  { venue: 'ProjectX' },
  { block: 0 },
  { expiresAt: Number.MAX_SAFE_INTEGER },
  { venue: undefined, fee: '0.001' },
])('hides stale or mismatched quotes %#', async (data) => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(reply(data))
  const { result } = renderHook(() => useHyperEvmQuote('HYPE', '1'))
  await settle()
  expect(result.current.quote).toBeUndefined()
  expect(result.current.error).toMatch(/unavailable/)
})

it('aborts on edits and ignores a late reply even if the transport ignores cancellation', async () => {
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(reply()), 900)))
    .mockResolvedValueOnce(reply({ amount: '2', buyAmount: '140' }))
  const { result, rerender } = renderHook((amount: string) => useHyperEvmQuote('HYPE', amount), { initialProps: '1' })
  await settle()
  rerender('2')
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(result.current.quote).toBeUndefined()
  await settle()
  expect(result.current.quote?.buyAmount).toBe('140')
  await settle()
  await settle()
  expect(result.current.quote?.buyAmount).toBe('140')
})

it('uses the deployed HyperEVM settlement, spender and native order contract in the trading app', () => {
  const env = process.env
  try {
    process.env = {
      ...env,
      REACT_APP_HYPEREVM_ENABLED: 'true',
      REACT_APP_HYPEREVM_ORDERBOOK_URL: 'https://hyperevm.ophis.fi',
    }
    jest.isolateModules(() => {
      const contracts = jest.requireActual('@cowprotocol/common-utils')
      expect(contracts.COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[999]).toBe('0x0864b65F1EFe752a699d119Ae0419E7331a8Bfce')
      expect(contracts.COW_PROTOCOL_VAULT_RELAYER_ADDRESS[999]).toBe('0x842F655C9310C32e5932A0eBFa80c4Cd358c0205')
      expect(contracts.COW_PROTOCOL_ETH_FLOW_ADDRESS[999]).toBe('0xd031ce1c577cad1530bd8283caa6a6a106a5b61b')
    })
  } finally {
    process.env = env
  }
})
