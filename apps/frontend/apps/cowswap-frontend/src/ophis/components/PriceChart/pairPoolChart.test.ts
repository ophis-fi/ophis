import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'

import { fetchPairPoolChart, readCandles } from './pairPoolChart.service'
it('displays ordered candles from the selected period, with real highs and lows', () => {
  const valid = [120, 10, 12, 9, 11, 50]
  expect(
    readCandles([[5, 10, 12, 9, 10, 100], valid, valid, [115, 10, 7, 9, 11, 0], [200, 9, 12, 8, 10, 100]], 100, 130),
  ).toEqual([{ time: 120, value: 11, open: 10, high: 12, low: 9 }])
})

it.each([
  [42161, 'arbitrum'],
  [999, 'hyperevm'],
] as const)('prices the sold pool quote token in the buy token on %i', async (chain, network) => {
  const sold = '0x' + '11'.repeat(20)
  const bought = '0x' + '22'.repeat(20)
  const pool = '0x' + '33'.repeat(20)
  const now = Math.floor(Date.now() / 1000)
  const pools = {
    data: [
      {
        attributes: { address: pool },
        relationships: {
          base_token: { data: { id: network + '_' + bought } },
          quote_token: { data: { id: network + '_' + sold } },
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
    const result = await fetchPairPoolChart(chain, sold, bought, '1D', new AbortController().signal)
    expect(fetcher.mock.calls[0][0]).toContain('/networks/' + network + '/tokens/' + sold)
    expect(fetcher.mock.calls[1][0]).toContain('token=quote')
    expect(result?.points.map((point) => point.value)).toEqual([11, 12])
  } finally {
    fetcher.mockRestore()
  }
})

it('requires the exact Solana mint and USDC quote in both the pool and candles', async () => {
  const sold = 'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8'
  const bought = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const pool = 'EJreqSHEfEP2JkKJFfKzHF7gqW3W6PwsaZrNTStWRDT7'
  const now = Math.floor(Date.now() / 1000)
  const fetcher = jest.spyOn(globalThis, 'fetch')
  const query = (): ReturnType<typeof fetchPairPoolChart> =>
    fetchPairPoolChart(AdditionalTargetChainId.SOLANA, sold, bought, '1D', new AbortController().signal)
  const pools = {
    data: [
      {
        attributes: { address: pool },
        relationships: {
          base_token: { data: { id: 'solana_' + sold } },
          quote_token: { data: { id: 'solana_' + bought } },
        },
      },
    ],
  }
  const candles = {
    meta: { base: { address: sold }, quote: { address: bought } },
    data: {
      attributes: {
        ohlcv_list: [
          [now - 900, 10, 12, 9, 11],
          [now, 11, 12, 10, 12],
        ],
      },
    },
  }
  try {
    fetcher.mockImplementation(
      async (url) => ({ ok: true, json: async () => (String(url).includes('/ohlcv/') ? candles : pools) }) as Response,
    )
    expect((await query())?.points.map((p) => p.value)).toEqual([11, 12])
    expect(fetcher.mock.calls[0][0]).toContain('/solana/tokens/' + sold + '/pools')
    candles.meta.base.address = sold.toLowerCase()
    expect(await query()).toBeNull()
    candles.meta.base.address = sold
    pools.data[0].relationships.quote_token.data.id = 'solana_' + bought.toLowerCase()
    expect(await query()).toBeNull()
  } finally {
    fetcher.mockRestore()
  }
})
