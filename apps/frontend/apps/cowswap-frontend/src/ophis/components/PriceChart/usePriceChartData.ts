import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import type { AdditionalTargetChainId, SupportedChainId } from '@cowprotocol/cow-sdk'

import { atomWithQuery } from 'jotai-tanstack-query'

import { getDefillamaPriceChart, PriceChartRange, PricePoint } from 'modules/usdAmount'

import { fetchPairPoolChart } from './pairPoolChart.service'

export interface PriceChartData {
  readonly points: readonly PricePoint[]
  readonly isLoading: boolean
  readonly poolUrl?: string
  readonly poolVolume?: number
}

export function usePriceChartData(
  chainId: SupportedChainId | AdditionalTargetChainId.SOLANA | undefined,
  tokenAddress: string | undefined,
  range: PriceChartRange,
  quoteAddress?: string,
): PriceChartData {
  const query = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['ophis-price-chart', chainId, tokenAddress, quoteAddress, range],
        enabled: !!chainId && !!tokenAddress,
        staleTime: 60000,
        retry: false,
        queryFn: async ({ signal }): Promise<Omit<PriceChartData, 'isLoading'>> => {
          if (!chainId || !tokenAddress) return { points: [] }
          const pool = quoteAddress
            ? await fetchPairPoolChart(chainId, tokenAddress, quoteAddress, range, signal)
            : null
          if (pool) return pool
          signal.throwIfAborted()
          return { points: await getDefillamaPriceChart(chainId, tokenAddress, range, signal, quoteAddress) }
        },
      })),
    [chainId, tokenAddress, quoteAddress, range],
  )
  const { data, isLoading } = useAtomValue(query)
  return useMemo(
    () => ({ points: data?.points ?? [], poolVolume: data?.poolVolume, poolUrl: data?.poolUrl, isLoading }),
    [data, isLoading],
  )
}
