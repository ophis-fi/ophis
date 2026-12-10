import { fetchPairPoolChart, readCandles } from './pairPoolChart.service'
it('displays ordered candles from the selected period, with real highs and lows', () => {
  const valid = [120, 10, 12, 9, 11, 50]
  expect(
    readCandles([[5, 10, 12, 9, 10, 100], valid, valid, [115, 10, 7, 9, 11, 0], [200, 9, 12, 8, 10, 100]], 100, 130),
  ).toEqual([{ time: 120, value: 11, open: 10, high: 12, low: 9 }])
})

it('accepts candles denominated in the buy token when selling the pool quote token', async () => {
  const sold = '0x' + '11'.repeat(20)
  const bought = '0x' + '22'.repeat(20)
  const pool = '0x' + '33'.repeat(20)
  const now = Math.floor(Date.now() / 1000)
  const pools = {
    data: [
      {
        attributes: { address: pool },
        relationships: {
          base_token: { data: { id: 'arbitrum_' + bought } },
          quote_token: { data: { id: 'arbitrum_' + sold } },
        },
      },
    ],
  }
  const candles = {
    meta: { base: { address: sold }, quote: { address: bought } },
    data: {
      attributes: {
        ohlcv_list: [
          [now - 60, 10, 12, 9, 11],
          [now, 11, 12, 10, 12],
        ],
      },
    },
  }
  const fetcher = jest.spyOn(globalThis, 'fetch')
  try {
    fetcher
      .mockResolvedValueOnce({ ok: true, json: async () => pools } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => candles } as Response)
    const result = await fetchPairPoolChart(42161, sold, bought, '1H', new AbortController().signal)
    expect(fetcher.mock.calls[1][0]).toContain('token=quote')
    expect(result?.points.map((point) => point.value)).toEqual([11, 12])
  } finally {
    fetcher.mockRestore()
  }
})
