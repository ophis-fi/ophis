import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { orderBookApi } from 'cowSdk'
import { atomWithQuery } from 'jotai-tanstack-query'

import { fetchSettledPair, SettledPair } from './settledPair.service'

export function useSettledPair(
  chainId: SupportedChainId,
  sell: string,
  buy: string,
): { data?: SettledPair | null; failed: boolean } {
  const base = orderBookApi.context.baseUrls?.[chainId]
  const query = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['ophis-settled-pair', chainId, base, sell, buy],
        enabled: !!base,
        queryFn: ({ signal }) => (base ? fetchSettledPair(base, sell, buy, signal) : null),
        refetchInterval: 30000,
        staleTime: 30000,
        retry: false,
      })),
    [base, chainId, sell, buy],
  )
  const { data, isError } = useAtomValue(query)
  return useMemo(() => ({ data, failed: !base || isError }), [base, data, isError])
}
