import { renderHook } from '@testing-library/react'

import { useBeatMarket } from './useBeatMarket'
import { advance, response, sellInfo, setupBeatMarketTests, WETH } from './useBeatMarket.test.utils'

describe('useBeatMarket cache and cooldowns', () => {
  setupBeatMarketTests()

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
})
