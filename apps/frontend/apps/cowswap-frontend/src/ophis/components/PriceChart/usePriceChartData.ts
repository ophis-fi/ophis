import { useEffect, useState } from 'react'

import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { getDefillamaPriceChart, PriceChartRange, PricePoint } from 'modules/usdAmount'

import { fetchPairPoolChart } from './pairPoolChart'

export interface PriceChartData {
  readonly points: readonly PricePoint[]
  readonly isLoading: boolean
  readonly poolVolume?: number
}

/**
 * Fetch a token's price history for one range.
 *
 * Deliberately plain state rather than SWR: the panel is decoration, a stale
 * series is harmless, and this avoids adding a cache key that another surface
 * could accidentally share and invalidate.
 *
 * Aborts the in-flight request on unmount and on any input change, and guards
 * the setState with the same signal so a slow response for the previous range
 * cannot overwrite a newer one.
 */
export function usePriceChartData(
  chainId: SupportedChainId | undefined,
  tokenAddress: string | undefined,
  range: PriceChartRange,
  quoteAddress?: string,
): PriceChartData {
  const key = chainId && tokenAddress ? `${chainId}:${tokenAddress}:${quoteAddress ?? 'USD'}:${range}` : null
  const [loaded, setLoaded] = useState<{ key: string; points: readonly PricePoint[]; poolVolume?: number }>()

  useEffect(() => {
    if (!chainId || !tokenAddress || !key) return
    const controller = new AbortController()
    async function load(chain: SupportedChainId, address: string, requestKey: string): Promise<void> {
      const pool = quoteAddress
        ? await fetchPairPoolChart(chain, address, quoteAddress, range, controller.signal)
        : null
      if (controller.signal.aborted) return
      const points =
        pool?.points ?? (await getDefillamaPriceChart(chain, address, range, controller.signal, quoteAddress))
      if (!controller.signal.aborted) setLoaded({ key: requestKey, points, poolVolume: pool?.poolVolume })
    }
    void load(chainId, tokenAddress, key)
    return () => controller.abort()
  }, [chainId, tokenAddress, range, key, quoteAddress])

  return loaded && loaded.key === key
    ? { points: loaded.points, poolVolume: loaded.poolVolume, isLoading: false }
    : { points: [], isLoading: Boolean(key) }
}
