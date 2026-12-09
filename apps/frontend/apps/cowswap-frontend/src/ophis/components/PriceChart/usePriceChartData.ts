import { useEffect, useState } from 'react'

import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { getDefillamaPriceChart, PriceChartRange, PricePoint } from 'modules/usdAmount'

export interface PriceChartData {
  readonly points: readonly PricePoint[]
  readonly isLoading: boolean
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
): PriceChartData {
  const key = chainId && tokenAddress ? `${chainId}:${tokenAddress}:${range}` : null
  const [loaded, setLoaded] = useState<{ key: string; points: readonly PricePoint[] }>()

  useEffect(() => {
    if (!chainId || !tokenAddress || !key) return
    const controller = new AbortController()
    getDefillamaPriceChart(chainId, tokenAddress, range, controller.signal).then((points) => {
      if (!controller.signal.aborted) setLoaded({ key, points })
    })
    return () => controller.abort()
  }, [chainId, tokenAddress, range, key])

  return loaded && loaded.key === key
    ? { points: loaded.points, isLoading: false }
    : { points: [], isLoading: Boolean(key) }
}
