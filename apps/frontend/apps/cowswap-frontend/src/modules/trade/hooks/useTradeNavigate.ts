import { useCallback } from 'react'

import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { useLocation } from 'react-router'

import { RoutesValues } from 'common/constants/routes'
import { useNavigate } from 'common/hooks/useNavigate'

import { useTradeTypeInfoFromUrl } from './useTradeTypeInfoFromUrl'

import { TradeCurrenciesIds } from '../types/TradeRawState'
import { addChainIdToRoute, parameterizeTradeRoute } from '../utils/parameterizeTradeRoute'
import { parameterizeTradeSearch, TradeSearchParams } from '../utils/parameterizeTradeSearch'

interface UseTradeNavigateCallback {
  (
    chainId: SupportedChainId | null | undefined,
    { inputCurrencyId, outputCurrencyId }: TradeCurrenciesIds,
    searchParams?: TradeSearchParams,
    customRoute?: RoutesValues,
  ): void | Promise<void>
}

export function useTradeNavigate(): UseTradeNavigateCallback {
  const navigate = useNavigate()
  const location = useLocation()
  const tradeTypeInfo = useTradeTypeInfoFromUrl()
  const tradeRoute = tradeTypeInfo?.route

  return useCallback(
    (
      chainId: SupportedChainId | null | undefined,
      { inputCurrencyId, outputCurrencyId }: TradeCurrenciesIds,
      searchParams?: TradeSearchParams,
      customRoute?: RoutesValues,
    ) => {
      const targetRoute = customRoute || tradeRoute
      if (!targetRoute) return

      const chainIdParam = chainId?.toString()
      const route = parameterizeTradeRoute(
        {
          chainId: chainIdParam,
          inputCurrencyId: inputCurrencyId || undefined,
          outputCurrencyId: outputCurrencyId || undefined,
          inputCurrencyAmount: undefined,
          outputCurrencyAmount: undefined,
          orderKind: undefined,
        },
        targetRoute,
      )

      const search = parameterizeTradeSearch(location.search, searchParams)

      // Don't navigate if we're already on this route
      if (location.pathname === route && location.search.slice(1) === search) return

      const bareRoute = addChainIdToRoute(targetRoute, chainIdParam)
      const isDefaultsFill = isFillingTradeDefaults(location.pathname, route, bareRoute)

      return navigate({ pathname: route, search }, isDefaultsFill ? { replace: true } : undefined)
    },
    [tradeRoute, navigate, location.pathname, location.search],
  )
}

// Canonicalizing a bare URL must preserve both Back and Forward history.
function isFillingTradeDefaults(pathname: string, destination: string, bareRoute: string): boolean {
  const withChainId = /^\/\d+\//
  return pathname.replace(/\/$/, '') === bareRoute || (!withChainId.test(pathname) && withChainId.test(destination))
}
