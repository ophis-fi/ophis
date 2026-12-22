import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect } from 'react'

import { components } from '@cowprotocol/cms'
import { isSupportedChainId } from '@cowprotocol/common-utils'
import { getCmsClient } from '@cowprotocol/core'
import { getAddressKey, mapSupportedNetworks } from '@cowprotocol/cow-sdk'

import { atomWithQuery } from 'jotai-tanstack-query'
import ms from 'ms.macro'
import qs from 'qs'

import { CorrelatedTokens, correlatedTokensAtom } from '../state/correlatedTokensAtom'

type CorrelatedTokenItem = components['schemas']['CorrelatedTokenListResponseDataItem']

const UPDATE_INTERVAL = ms`10m`

const UPDATE_TIME_KEY = 'correlatedTokensUpdateTime'

const cmsClient = getCmsClient()

const querySerializer = (params: unknown): string => {
  return qs.stringify(params, { encodeValuesOnly: true, arrayFormat: 'brackets' })
}

const correlatedTokensQueryAtom = atomWithQuery(() => ({
  queryKey: ['/correlated-tokens'],
  refetchInterval: UPDATE_INTERVAL,
  refetchOnWindowFocus: false,
  gcTime: 0,
  retry: false,
  queryFn: async () => {
    const lastUpdateTime = localStorage.getItem(UPDATE_TIME_KEY)
    if (lastUpdateTime !== null && Date.now() - Number(lastUpdateTime) < UPDATE_INTERVAL) return null

    try {
      const { data, error } = await cmsClient.GET('/correlated-tokens', {
        params: {
          query: {
            fields: ['tokens'],
            populate: {
              network: {
                fields: ['chainId'],
              },
            },
          },
          pagination: { pageSize: 500 },
        },
        querySerializer,
      })

      if (error) throw error

      const items = data.data as CorrelatedTokenItem[]

      return items.reduce(
        (acc, item) => {
          const chainId = item.attributes?.network?.data?.attributes?.chainId

          if (!chainId || !item.attributes?.tokens || !isSupportedChainId(chainId)) {
            return acc
          }

          // It's possible checksummed token addresses were manually added
          const tokens = item.attributes.tokens as CorrelatedTokens
          const lowerCasedTokens = Object.keys(tokens).reduce<CorrelatedTokens>((acc, address) => {
            acc[getAddressKey(address)] = tokens[address]
            return acc
          }, {})

          // Ophis supports additional chains that the SDK does not preallocate.
          acc[chainId] ??= []
          acc[chainId].push(lowerCasedTokens)
          return acc
        },
        mapSupportedNetworks<CorrelatedTokens[]>(() => []),
      )
    } catch (error) {
      localStorage.removeItem(UPDATE_TIME_KEY)
      console.error('Failed to fetch correlated tokens', error)
      return null
    }
  },
}))

export function CorrelatedTokensUpdater(): null {
  const { data, dataUpdatedAt } = useAtomValue(correlatedTokensQueryAtom)
  const setTokens = useSetAtom(correlatedTokensAtom)

  useEffect(() => {
    if (!data) return
    try {
      setTokens(data)
      localStorage.setItem(UPDATE_TIME_KEY, String(dataUpdatedAt))
    } catch (error) {
      console.error('Failed to persist correlated tokens', error)
    }
  }, [data, dataUpdatedAt, setTokens])

  return null
}
