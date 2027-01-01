import { HYPEREVM_CHAIN_ID, NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { AdditionalTargetChainId, areAddressesEqual, getAddressKey, SupportedChainId } from '@cowprotocol/cow-sdk'

import { BITCOIN_PRICE_KEY, defillamaFetchRateLimited, DEFILLAMA_PLATFORMS } from './getDefillamaUsdPrice'

/**
 * Historical USD price series from DefiLlama.
 *
 * Browser-direct on purpose. A Cloudflare Pages Function proxy is the obvious
 * shape for a keyless API, and it is known-broken for this class of endpoint:
 * see the note at `ophis/hooks/geckoTerminal.ts`, where the same idea was
 * reverted because CF's shared egress IPs get throttled by these free APIs.
 *
 * Shares `defillamaFetchRateLimited` with the spot-price client so the 2 req/s
 * budget and the 429 cool-off are one budget, not two against the same host.
 *
 * Response shape, verified live 2026-07-30:
 *   { coins: { "optimism:0x4200…0006": { symbol, confidence, decimals,
 *              prices: [ { timestamp: <unix SECONDS>, price: <number> } ] } } }
 * An unknown token is not an error: the API returns `{"coins":{}}` with HTTP 200.
 */

const CHART_BASE_URL = 'https://coins.llama.fi/chart'

export type PriceChartChain = SupportedChainId | AdditionalTargetChainId.SOLANA | AdditionalTargetChainId.BITCOIN
export type PriceChartRange = '1H' | '1D' | '7D' | '1M' | '1Y'

/**
 * span/period per range, each verified against the live API:
 *   1D -> 24 hourly points, 7D -> 7 daily, 1M -> 30 daily, 1Y -> 365 daily.
 */
const HALF_PERIOD_SECONDS = { '5m': 150, '1h': 1800, '1d': 43200 }
const RANGE_QUERY: Record<PriceChartRange, { span: number; period: keyof typeof HALF_PERIOD_SECONDS }> = {
  '1H': { span: 12, period: '5m' },
  '1D': { span: 24, period: '1h' },
  '7D': { span: 7, period: '1d' },
  '1M': { span: 30, period: '1d' },
  '1Y': { span: 365, period: '1d' },
}

export interface PricePoint {
  /** Unix SECONDS. lightweight-charts' UTCTimestamp is seconds, not millis. */
  readonly time: number
  readonly open?: number
  readonly high?: number
  readonly low?: number
  readonly value: number
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * Parse the chart body into points, total: any malformed shape yields `[]`
 * rather than throwing. Follows `parseTrending` in `ophis/hooks/geckoTerminal.ts`.
 *
 * Exported for tests. A price feed is third-party data reaching a render path,
 * so every field is checked rather than trusted.
 */
export function parseDefillamaPriceChart(body: unknown): PricePoint[] {
  if (typeof body !== 'object' || body === null) return []

  const coins = (body as { coins?: unknown }).coins
  if (typeof coins !== 'object' || coins === null) return []

  // One key was requested, but read the first entry rather than re-deriving the
  // key: the API echoes it back and a casing mismatch would silently yield [].
  const firstCoin = Object.values(coins as Record<string, unknown>)[0]
  if (typeof firstCoin !== 'object' || firstCoin === null) return []

  const prices = (firstCoin as { prices?: unknown }).prices
  if (!Array.isArray(prices)) return []

  const points = prices.reduce<PricePoint[]>((acc, entry) => {
    if (typeof entry !== 'object' || entry === null) return acc

    const { timestamp, price } = entry as { timestamp?: unknown; price?: unknown }
    // Drop non-positive prices too: a zero would flatten the whole series scale.
    if (!isFiniteNumber(timestamp) || !isFiniteNumber(price) || price <= 0) return acc

    acc.push({ time: Math.floor(timestamp), value: price })
    return acc
  }, [])

  // lightweight-charts THROWS on unsorted or duplicate times. The API returns
  // ascending today; sorting and de-duplicating here means a change on their
  // side degrades the chart instead of crashing the panel.
  points.sort((a, b) => a.time - b.time)

  return points.filter((point, index) => index === 0 || point.time !== points[index - 1].time)
}

function chartKey(chainId: PriceChartChain, address: string): string | undefined {
  if (chainId === AdditionalTargetChainId.BITCOIN)
    return areAddressesEqual(address, NATIVE_CURRENCIES[chainId].address) ? BITCOIN_PRICE_KEY : undefined
  if (chainId === AdditionalTargetChainId.SOLANA) return 'solana:' + address
  const platform = chainId === HYPEREVM_CHAIN_ID ? 'hyperevm' : DEFILLAMA_PLATFORMS[chainId]
  return platform ? platform + ':' + getAddressKey(address) : undefined
}

/**
 * Fetch a token's USD price history, or `[]` when unavailable.
 *
 * Never throws. Chains DefiLlama does not list (Robinhood 4663, MegaETH 4326)
 * map to `null` in DEFILLAMA_PLATFORMS and short-circuit without a request.
 */
export async function getDefillamaPriceChart(
  chainId: PriceChartChain,
  tokenAddress: string,
  range: PriceChartRange,
  signal?: AbortSignal,
  quoteAddress?: string,
): Promise<PricePoint[]> {
  const key = chartKey(chainId, tokenAddress)
  const quoteKey = quoteAddress ? chartKey(chainId, quoteAddress) : undefined
  if (!key || (quoteAddress && !quoteKey)) return []

  const { span, period } = RANGE_QUERY[range]
  const keys = [key, quoteKey].filter(Boolean).join(',')
  const tolerance = HALF_PERIOD_SECONDS[period]
  // HyperEVM samples often fall between ticks. Keep the lookup within half a period.
  const searchWidth = chainId === HYPEREVM_CHAIN_ID ? `&searchWidth=${tolerance}` : ''
  const url = `${CHART_BASE_URL}/${keys}?span=${span}&period=${period}${searchWidth}`

  try {
    const response = await defillamaFetchRateLimited(url, { signal })
    if (!response.ok) return []

    const body = await response.json()
    const series = (id: string): PricePoint[] => parseDefillamaPriceChart({ coins: { [id]: body?.coins?.[id] } })
    if (!quoteKey) return series(key)
    return pairChartPoints(series(key), series(quoteKey), tolerance)
  } catch {
    // Includes the abort on unmount or range change. A price chart is
    // decoration: it must never surface an error into the swap page.
    return []
  }
}

// The feed samples each asset independently. Match nearby observations and leave gaps in sparse markets.
export function pairChartPoints(base: PricePoint[], quote: PricePoint[], tolerance: number): PricePoint[] {
  const result: PricePoint[] = []
  let index = 0
  for (const point of base) {
    while (
      index + 1 < quote.length &&
      Math.abs(quote[index + 1].time - point.time) <= Math.abs(quote[index].time - point.time)
    )
      index++
    const other = quote[index]
    if (other && Math.abs(other.time - point.time) <= tolerance) {
      const rate = point.value / other.value
      if (Number.isFinite(rate) && rate > 0) result.push({ time: point.time, value: rate })
    }
  }
  return result
}
