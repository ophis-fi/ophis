import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { atomWithQuery } from 'jotai-tanstack-query'

import type { BitcoinRail, BitcoinRoute } from './bitcoinRates.service'

export type Rates = typeof import('./bitcoinRates.service')
export type Catalog = Awaited<ReturnType<Rates['discoverBitcoinPairs']>>

export function useBitcoinRoutes(
  asset: string | undefined,
  sellBtc: boolean,
  rail: BitcoinRail,
): {
  sdk?: Rates
  catalog?: Catalog
  loading: boolean
  route?: BitcoinRoute
} {
  const enabled = !!asset
  const sdkAtom = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['bitcoin-rates'],
        queryFn: () => import('./bitcoinRates.service'),
        enabled,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: false,
      })),
    [enabled],
  )
  const { data: sdk, isLoading: loadingSdk } = useAtomValue(sdkAtom)
  const coin = sdk?.coins.find((c) => sdk.coinId(c) === asset && (sellBtc || c.bridge !== 'LayerZero'))
  const discover = coin && sdk?.discoverBitcoinPairs
  const pairsAtom = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['bitcoin-pairs'],
        queryFn: discover,
        enabled: !!discover,
        staleTime: 60000,
        refetchOnWindowFocus: false,
        retry: false,
      })),
    [discover],
  )
  const { data: catalog, isLoading: loadingPairs } = useAtomValue(pairsAtom)
  const supported = !!(coin && catalog && sdk?.pairFor({ coin, sellBtc, rail }, catalog.pairs))
  const route = useMemo<BitcoinRoute | undefined>(
    () => (coin && supported ? { coin, sellBtc, rail } : undefined),
    [coin, sellBtc, rail, supported],
  )
  const loading = (enabled && loadingSdk) || (!!coin && loadingPairs)
  return useMemo(() => ({ sdk, catalog, loading, route }), [sdk, catalog, loading, route])
}
