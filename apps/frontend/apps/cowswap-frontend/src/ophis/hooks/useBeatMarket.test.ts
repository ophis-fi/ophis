import { getDefaultStore } from 'jotai'

import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { act, cleanup, renderHook } from '@testing-library/react'
import { queryClientAtom } from 'jotai-tanstack-query'

import type { ReceiveAmountInfo } from 'modules/trade'

import { buildBeatMarketRequest, useBeatMarket } from './useBeatMarket'

const USDC = new Token(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6, 'USDC')
const WETH = new Token(1, '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 18, 'WETH')
const USDG_ROBINHOOD = new Token(4663, '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', 6, 'USDG')

const sellInfo = (buy: Token, buyAtoms = '1', sellAtoms = '100000000'): ReceiveAmountInfo =>
  ({
    isSell: true,
    amountsToSign: { sellAmount: CurrencyAmount.fromRawAmount(USDC, sellAtoms) },
    afterPartnerFees: { buyAmount: CurrencyAmount.fromRawAmount(buy, buyAtoms) },
  }) as unknown as ReceiveAmountInfo

describe('buildBeatMarketRequest', () => {
  it('builds a same-chain reference request', () => {
    expect(buildBeatMarketRequest(sellInfo(WETH))).toMatchObject({
      chainId: 1,
      sellToken: USDC.address,
      buyToken: WETH.address,
      sellAmount: '100000000',
    })
  })

  it('asks for no reference on a bridge trade (buy token on another chain)', () => {
    // Sending the destination-chain address to the sell chain's aggregator only
    // produced "token not found" -> 502 in every bridge session.
    expect(buildBeatMarketRequest(sellInfo(USDG_ROBINHOOD))).toBeNull()
  })
})

const response = (source = 'velora', amountOut = '100', ttl = '5000'): Response =>
  new Response(JSON.stringify({ ok: true, data: { source, amountOut } }), {
    headers: { 'X-Reference-TTL-Ms': ttl },
  })

const advance = async (ms: number): Promise<void> => {
  await act(() => jest.advanceTimersByTimeAsync(ms))
  await act(() => jest.advanceTimersByTimeAsync(1))
}

describe('useBeatMarket', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(global, 'fetch').mockResolvedValue(response())
  })

  afterEach(() => {
    cleanup()
    getDefaultStore().get(queryClientAtom).clear()
    jest.restoreAllMocks()
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  it('shares one request across mounts and recalculates the difference using the current output', async () => {
    const first = renderHook((out) => useBeatMarket(sellInfo(WETH, out), 1), { initialProps: '110' })
    const second = renderHook(() => useBeatMarket(sellInfo(WETH, '120'), 1))
    await advance(510)
    expect(first.result.current).toMatchObject({ status: 'ok', source: 'velora', savingBps: 1000 })
    expect(second.result.current.savingBps).toBe(2000)
    first.rerender('105')
    await advance(5)
    expect(first.result.current.savingBps).toBe(500)
    first.rerender('99')
    await advance(5)
    expect(first.result.current.marketAmount).toBeNull()
    await advance(510)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(jest.mocked(fetch).mock.calls[0]?.[1]?.body))).toEqual({
      chainId: 1,
      sellToken: USDC.address,
      buyToken: WETH.address,
      sellAmount: '100000000',
    })
  })

  it('quotes the full signed sell amount and hides an apparent edge consumed by fees', async () => {
    const info = {
      ...sellInfo(WETH, '9999', '100000000'),
      afterNetworkCosts: {
        sellAmount: CurrencyAmount.fromRawAmount(USDC, '99900000'),
        buyAmount: CurrencyAmount.fromRawAmount(WETH, '10001'),
      },
    }
    jest.mocked(fetch).mockResolvedValueOnce(response('velora', '10000'))
    const { result } = renderHook(() => useBeatMarket(info, 1))
    await advance(510)
    expect(JSON.parse(String(jest.mocked(fetch).mock.calls[0]?.[1]?.body)).sellAmount).toBe('100000000')
    expect(result.current).toMatchObject({ status: 'idle', savingBps: null })
  })

  it('ignores a late response for the previous input and clears the comparison when disabled', async () => {
    jest
      .mocked(fetch)
      .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(response('kyberswap')), 600)))
    const { result, rerender } = renderHook(
      (sell: string | null) => useBeatMarket(sell ? sellInfo(WETH, '110', sell) : null, 1),
      { initialProps: '1' as string | null },
    )
    await advance(510)
    rerender('2')
    await advance(510)
    expect(result.current.source).toBe('velora')
    await advance(100)
    expect(result.current.source).toBe('velora')
    rerender(null)
    expect(result.current).toMatchObject({ status: 'idle', ophisAmount: null, marketAmount: null })
    await advance(510)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('uses the remaining server lifetime and refreshes only on a new quote after expiry', async () => {
    jest.mocked(fetch).mockResolvedValueOnce(response('kyberswap', '100', '1500'))
    const { result, rerender } = renderHook((time) => useBeatMarket(sellInfo(WETH, '110'), time), { initialProps: 1 })
    await advance(510)
    expect(result.current.source).toBe('kyberswap')
    rerender(2)
    await advance(1510)
    expect(result.current.source).toBe('kyberswap')
    expect(fetch).toHaveBeenCalledTimes(1)
    rerender(3)
    expect(result.current.marketAmount).toBeNull()
    await advance(10)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(result.current.source).toBe('velora')
  })

  it('discards a response that expires while reading the body', async () => {
    const late = response('kyberswap', '100', '1500')
    const read = late.json.bind(late)
    jest.spyOn(late, 'json').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1600))
      return read()
    })
    jest.mocked(fetch).mockResolvedValueOnce(late)
    const { result } = renderHook(() => useBeatMarket(sellInfo(WETH, '110'), 1))
    await advance(510)
    await advance(1650)
    expect(result.current).toMatchObject({ status: 'idle', marketAmount: null })
  })

  it('counts provider wait once and subtracts transport time from cross-quote reuse', async () => {
    const fallback = response('kyberswap', '100', '1000')
    fallback.headers.set('X-Reference-Elapsed-Ms', '4000')
    jest.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(fallback), 4500)))
    const { result, rerender } = renderHook((time) => useBeatMarket(sellInfo(WETH, '110'), time), { initialProps: 1 })
    await advance(510)
    await advance(4510)
    expect(result.current.source).toBe('kyberswap')
    await advance(500)
    rerender(2)
    await advance(10)
    expect(result.current.source).toBe('velora')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('restores the same quote immediately after approval without refreshing its paired estimate', async () => {
    jest.mocked(fetch).mockResolvedValueOnce(response('kyberswap'))
    const first = renderHook(() => useBeatMarket(sellInfo(WETH, '110'), 1))
    await advance(510)
    expect(first.result.current.source).toBe('kyberswap')
    first.unmount()
    await advance(25000)
    const review = renderHook((time) => useBeatMarket(sellInfo(WETH, '110'), time), { initialProps: 1 })
    expect(review.result.current.source).toBe('kyberswap')
    await advance(510)
    expect(fetch).toHaveBeenCalledTimes(1)
    review.rerender(2)
    expect(review.result.current.marketAmount).toBeNull()
    await advance(10)
    expect(review.result.current.source).toBe('velora')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([200, 502])('retries a missing comparison after remount for HTTP %s', async (status) => {
    const body = JSON.stringify({ ok: false, error: { code: 'UPSTREAM' } })
    jest.mocked(fetch).mockResolvedValueOnce(new Response(body, { status }))
    const first = renderHook(() => useBeatMarket(sellInfo(WETH, '110'), 1))
    await advance(510)
    expect(first.result.current.status).toBe(status === 200 ? 'idle' : 'error')
    first.unmount()
    await advance(6000)
    const review = renderHook(() => useBeatMarket(sellInfo(WETH, '110'), 1))
    await advance(510)
    expect(review.result.current.source).toBe('velora')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('shares a fresh success across remounts for no more than five seconds', async () => {
    jest.mocked(fetch).mockResolvedValueOnce(response('kyberswap', '100', '60000'))
    const first = renderHook(() => useBeatMarket(sellInfo(WETH, '110'), 1))
    await advance(510)
    first.unmount()
    const { result } = renderHook(() => useBeatMarket(sellInfo(WETH, '120'), 2))
    await advance(510)
    expect(result.current.savingBps).toBe(2000)
    expect(fetch).toHaveBeenCalledTimes(1)
    await advance(25000)
    expect(result.current.source).toBe('kyberswap')
    expect(fetch).toHaveBeenCalledTimes(1)
    const next = renderHook(() => useBeatMarket(sellInfo(WETH, '120'), 3))
    expect(next.result.current.marketAmount).toBeNull()
    await advance(510)
    expect(next.result.current.source).toBe('velora')
    expect(result.current.source).toBe('kyberswap')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('clears the previous amounts immediately and keeps no route separate from an outage', async () => {
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: { code: 'UPSTREAM' } })))
      .mockResolvedValueOnce(new Response('', { status: 502 }))
    const { result, rerender } = renderHook((sell) => useBeatMarket(sellInfo(WETH, '110', sell), 1), {
      initialProps: '1',
    })
    await advance(510)
    expect(result.current.status).toBe('ok')
    rerender('2')
    expect(result.current).toMatchObject({ status: 'pending', savingBps: null, marketAmount: null })
    await advance(510)
    expect(result.current.status).toBe('idle')
    rerender('3')
    await advance(510)
    expect(result.current.status).toBe('error')
  })

  it('allows another input to use a healthy provider during an upstream cooldown', async () => {
    jest.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 503, headers: { 'Retry-After': '60' } }))
    const { result, rerender } = renderHook((sell) => useBeatMarket(sellInfo(WETH, '110', sell), 1), {
      initialProps: '1',
    })
    await advance(510)
    expect(result.current.status).toBe('error')
    rerender('2')
    await advance(510)
    expect(result.current.source).toBe('velora')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('honors endpoint admission limits across different inputs through the retry deadline', async () => {
    jest.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '310' } }))
    const { result, rerender } = renderHook((sell) => useBeatMarket(sellInfo(WETH, '110', sell), 1), {
      initialProps: '1',
    })
    await advance(510)
    rerender('2')
    await advance(510)
    expect(result.current.status).toBe('error')
    expect(fetch).toHaveBeenCalledTimes(1)
    await advance(307000)
    rerender('3')
    await advance(510)
    expect(fetch).toHaveBeenCalledTimes(1)
    await advance(2500)
    rerender('4')
    await advance(510)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe('ok')
  })

  it.each([
    ['unknown', '100'],
    ['velora', '0'],
    ['kyberswap', '-1'],
    ['velora', (2n ** 256n).toString()],
  ])('rejects invalid %s output %s', async (source, amount) => {
    jest.mocked(fetch).mockResolvedValueOnce(response(source, amount))
    const { result } = renderHook(() => useBeatMarket(sellInfo(WETH, '110'), 1))
    await advance(510)
    expect(result.current).toMatchObject({ status: 'error', marketAmount: null })
  })
})
