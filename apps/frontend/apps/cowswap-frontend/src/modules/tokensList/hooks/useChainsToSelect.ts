import { useMemo } from 'react'

import { CHAIN_INFO } from '@cowprotocol/common-const'
import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { useWalletInfo } from '@cowprotocol/wallet'

import { useBridgeSupportedNetworks, useRoutesAvailability } from 'entities/bridgeProvider'
import { useIsCctpEnabled } from 'entities/cctp'

import { Field } from 'legacy/state/types'

import { TradeType } from 'modules/trade'

import { useDirectSwapRoutes } from 'common/hooks/useDirectSwapRoutes'
import { useShouldHideNetworkSelector } from 'common/hooks/useShouldHideNetworkSelector'
import { isBitcoinCctpToken } from 'common/state/bitcoinNetwork'

import { useSelectTokenWidgetState } from './useSelectTokenWidgetState'
import { useSupportedChains } from './useSupportedChains'
import { useSupportedTargetChains } from './useSupportedTargetChains'

import { ChainsToSelectState } from '../types'
import { createOutputChainsState, resolveDefaultChainId } from '../utils/chainsState'
import { mapChainInfo } from '../utils/mapChainInfo'
import { sortChainsByDisplayOrder } from '../utils/sortChainsByDisplayOrder'

// Re-export for tests and external usage
export { createInputChainsState, createOutputChainsState } from '../utils/chainsState'

/**
 * Returns an array of chains to select in the token selector widget.
 * The array depends on sell/buy token selection.
 * For the sell token we return all supported chains.
 * For the buy token we return all app-supported chains with disabled state for non-bridgeable targets.
 * based on runtime checks (swap route + wallet compatibility).
 */
export function useChainsToSelect(): ChainsToSelectState | undefined {
  const { chainId } = useWalletInfo()
  const { field, selectedTargetChainId = chainId, tradeType, oppositeToken, tokenOptions } = useSelectTokenWidgetState()
  const bitcoinCctp = useDirectSwapRoutes() && isBitcoinCctpToken(oppositeToken)
  const { data: bridgeSupportedNetworks, isLoading } = useBridgeSupportedNetworks()
  const isBridgingEnabled = useIsBridgingEnabled() // Reads from Jotai atom
  const cctpEnabled = useIsCctpEnabled()
  const isAdvancedTradeType = (
    [TradeType.LIMIT_ORDER, TradeType.ADVANCED_ORDERS] as (TradeType | undefined)[]
  ).includes(tradeType)
  const shouldHideNetworkSelector = useShouldHideNetworkSelector()

  const supportedChains = useSupportedChains()
  const supportedTargetChains = useSupportedTargetChains()
  const selectableChains = field === Field.INPUT ? supportedChains : supportedTargetChains

  // When selecting the BUY token, the bridge "source chain" is the SELL token's chain (oppositeToken),
  // not necessarily the wallet network. This keeps chain availability accurate when wallet network != trade network.
  const sourceChainId =
    field === Field.OUTPUT && oppositeToken?.chainId ? (oppositeToken.chainId as SupportedChainId) : chainId

  const destinationChainIds = useMemo(() => supportedTargetChains.map((c) => c.id), [supportedTargetChains])
  const isBuyField = field === Field.OUTPUT
  const routeSourceChainId = useMemo(
    () => (isBuyField && oppositeToken && isBridgingEnabled && !tokenOptions ? sourceChainId : undefined),
    [isBuyField, oppositeToken, isBridgingEnabled, tokenOptions, sourceChainId],
  )
  const routesAvailability = useRoutesAvailability(routeSourceChainId, destinationChainIds)

  const defaultState = useMemo(() => {
    // TODO: Limit/TWAP orders currently disable chain selection; revisit when SC wallet bridging supports advanced trades.
    if (!field || !chainId || !sourceChainId || !isBridgingEnabled || isAdvancedTradeType) return undefined

    const chainInfo = CHAIN_INFO[sourceChainId]
    if (!chainInfo) return undefined

    if (field === Field.INPUT || !oppositeToken) {
      const chains = sortChainsByDisplayOrder(selectableChains)
      return {
        defaultChainId: resolveDefaultChainId(chains, selectedTargetChainId, sourceChainId, new Set()),
        chains: shouldHideNetworkSelector ? [] : chains,
        isLoading: false,
      }
    }

    // BUY token selection - include disabled chains info
    return createOutputChainsState({
      selectedTargetChainId,
      chainId: sourceChainId,
      currentChainInfo: mapChainInfo(sourceChainId, chainInfo),
      bridgeSupportedNetworks,
      supportedChains: supportedTargetChains,
      isLoading,
      routesAvailability,
      bitcoinCctp,
      cctpEnabled,
    })
  }, [
    bitcoinCctp,
    field,
    oppositeToken,
    selectedTargetChainId,
    chainId,
    sourceChainId,
    bridgeSupportedNetworks,
    selectableChains,
    supportedTargetChains,
    isLoading,
    isBridgingEnabled,
    cctpEnabled,
    isAdvancedTradeType,
    routesAvailability,
    shouldHideNetworkSelector,
  ])
  const pickerState = useMemo(() => {
    if (tokenOptions && !isAdvancedTradeType) {
      const defaults = tokenOptions.includeDefaultTokens ? selectableChains : []
      const chains = sortChainsByDisplayOrder([
        ...new Map([...defaults, ...tokenOptions.chains].map((c) => [c.id, c])).values(),
      ])
      return {
        chains,
        defaultChainId: resolveDefaultChainId(chains, selectedTargetChainId, sourceChainId, new Set()),
        isLoading: false,
      }
    }
    return undefined
  }, [tokenOptions, isAdvancedTradeType, selectableChains, selectedTargetChainId, sourceChainId])
  return pickerState ?? defaultState
}
