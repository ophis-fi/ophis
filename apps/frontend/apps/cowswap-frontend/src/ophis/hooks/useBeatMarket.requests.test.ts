import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { renderHook } from '@testing-library/react'

import { buildBeatMarketRequest, useBeatMarket } from './useBeatMarket'
import { advance, response, sellInfo, setupBeatMarketTests, USDC, WETH } from './useBeatMarket.test.utils'

const USDG_ROBINHOOD = new Token(4663, '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', 6, 'USDG')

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

describe('useBeatMarket inputs and responses', () => {
  setupBeatMarketTests()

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
