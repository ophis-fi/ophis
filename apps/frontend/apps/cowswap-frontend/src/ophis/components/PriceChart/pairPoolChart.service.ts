import { HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'
import { AdditionalTargetChainId, areAddressesEqual, getAddressKey } from '@cowprotocol/cow-sdk'

import { z } from 'zod'

import type { PriceChartRange, PricePoint } from 'modules/usdAmount'

import { GECKO_BASE, GECKO_NETWORK } from '../../hooks/geckoTerminal'

type Candle = [number, number, number, number, number, number]
const ref = z.object({ data: z.object({ id: z.string() }) })
const poolsSchema = z.object({
  data: z.array(
    z.object({
      attributes: z.object({
        address: z.string(),
        volume_usd: z.object({ h24: z.string() }).optional(),
      }),
      relationships: z.object({ base_token: ref, quote_token: ref }),
    }),
  ),
})
const token = z.object({ address: z.string() })
const ohlcvSchema = z.object({
  meta: z.object({ base: token, quote: token }),
  data: z.object({ attributes: z.object({ ohlcv_list: z.array(z.unknown()) }) }),
})
interface PoolChart {
  points: PricePoint[]
  poolUrl: string
  poolVolume?: number
}

async function get(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, credentials: 'omit' })
  if (!response.ok) throw new Error('Pool chart unavailable')
  return response.json()
}
function finiteVolume(raw?: string): number | undefined {
  const number = Number(raw)
  return raw && Number.isFinite(number) && number >= 0 ? number : undefined
}
export function readCandles(rows: unknown, since: number, now: number): PricePoint[] {
  if (!Array.isArray(rows)) return []
  const candles = rows.filter(
    (x): x is Candle =>
      Array.isArray(x) &&
      x.length >= 5 &&
      x.slice(0, 5).every((n) => typeof n === 'number' && Number.isFinite(n)) &&
      Number.isInteger(x[0]) &&
      x[0] >= since &&
      x[0] <= now &&
      x[3] > 0 &&
      x[3] <= Math.min(x[1], x[4]) &&
      Math.max(x[1], x[4]) <= x[2],
  )
  return [
    ...new Map(candles.map(([time, open, high, low, value]) => [time, { time, open, high, low, value }])).values(),
  ].sort((a, b) => a.time - b.time)
}

function matchesTokens(meta: z.infer<typeof ohlcvSchema>['meta'], sell: string, buy: string): boolean {
  return areAddressesEqual(meta.base.address, sell) && areAddressesEqual(meta.quote.address, buy)
}

const periods = {
  '1H': { period: 'aggregate=1&limit=60', duration: 3600 },
  '1D': { period: 'aggregate=15&limit=96', duration: 86400 },
} as const

function networkForChart(chainId: number): string | undefined {
  if (chainId === HYPEREVM_CHAIN_ID) return 'hyperevm'
  return chainId === AdditionalTargetChainId.SOLANA ? 'solana' : GECKO_NETWORK[chainId]
}

export async function fetchPairPoolChart(
  chainId: number,
  sell: string,
  buy: string,
  range: PriceChartRange,
  signal: AbortSignal,
): Promise<PoolChart | null> {
  const solana = chainId === AdditionalTargetChainId.SOLANA
  const net = networkForChart(chainId)
  const key = (address: string): string => (solana ? address : getAddressKey(address))
  if (!net || (range !== '1D' && range !== '1H')) return null
  const root = GECKO_BASE + '/networks/' + net
  try {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(6000)])
    const { data: pools } = poolsSchema.parse(
      await get(root + '/tokens/' + encodeURIComponent(sell) + '/pools', timeout),
    )
    const baseId = net + '_' + key(sell),
      quoteId = net + '_' + key(buy)
    const pool = pools.find(({ attributes, relationships: r }) => {
      const pattern = solana ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-f]{40}$/i
      if (!pattern.test(attributes.address)) return false
      const a = r.base_token.data.id,
        b = r.quote_token.data.id
      return (a === baseId && b === quoteId) || (a === quoteId && b === baseId)
    })
    if (!pool) return null
    const side = pool.relationships.base_token.data.id === baseId ? 'base' : 'quote'
    const { period, duration } = periods[range]
    const candles = ohlcvSchema.parse(
      await get(
        root + '/pools/' + pool.attributes.address + '/ohlcv/minute?currency=token&token=' + side + '&' + period,
        timeout,
      ),
    )
    // The OHLCV response reports the requested token as meta.base even on the quote side of the pool.
    if (!matchesTokens(candles.meta, sell, buy)) return null
    const now = Math.floor(Date.now() / 1000)
    const points = readCandles(candles.data.attributes.ohlcv_list, now - duration, now)
    if (points.length < 2) return null
    return {
      points,
      poolUrl: 'https://www.geckoterminal.com/' + net + '/pools/' + pool.attributes.address,
      poolVolume: finiteVolume(pool.attributes.volume_usd?.h24),
    }
  } catch {
    return null
  }
}
