import { TokenWithLogo } from '@cowprotocol/common-const'
import { isIframe } from '@cowprotocol/common-utils'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'
import { BuyTokensParams } from '@cowprotocol/sdk-bridging'

import { PAXOS_PATH_ENABLED } from 'common/constants/featureFlags'

import {
  PAXOS_PATH_ASSETS,
  PAXOS_PATH_ASSET_SYMBOLS,
  PAXOS_PATH_NETWORKS,
  type PaxosPathAsset,
} from './paxosPath.const'

// Recovery depends on this browser's storage, which a browser partitions, and may clear, for a
// page embedded in another site: a transfer started there could not be followed from the app.
function isPaxosPathOffered(): boolean {
  return PAXOS_PATH_ENABLED && !isIframe()
}

function paxosPathRouteAssets(source: number, destination: number): PaxosPathAsset[] {
  if (!isPaxosPathOffered() || source === destination) return []
  return PAXOS_PATH_ASSET_SYMBOLS.filter(
    (asset) => PAXOS_PATH_ASSETS[asset].tokens[source] && PAXOS_PATH_ASSETS[asset].tokens[destination],
  )
}

export function hasPaxosPathRoute(source: number, destination: number): boolean {
  return paxosPathRouteAssets(source, destination).length > 0
}

/** Networks PATH adds to the bridge network list. None while the feature is off. */
export function paxosPathBridgeChainIds(): number[] {
  return isPaxosPathOffered() ? PAXOS_PATH_NETWORKS.map(({ chain }) => chain.id) : []
}

export function paxosPathRouteAsset(
  input: Currency | null | undefined,
  output: Currency | null | undefined,
): PaxosPathAsset | undefined {
  if (!input?.isToken || !output?.isToken) return undefined
  return paxosPathRouteAssets(input.chainId, output.chainId).find((asset) => {
    const { decimals, tokens } = PAXOS_PATH_ASSETS[asset]
    return (
      input.decimals === decimals &&
      output.decimals === decimals &&
      areAddressesEqual(input.address, tokens[input.chainId]) &&
      areAddressesEqual(output.address, tokens[output.chainId])
    )
  })
}

export function paxosPathBuyTokens(params: BuyTokensParams | undefined): TokenWithLogo[] {
  if (!params?.sellChainId) return []
  const { sellChainId, buyChainId, sellTokenAddress } = params
  return paxosPathRouteAssets(sellChainId, buyChainId)
    .filter(
      (asset) => !sellTokenAddress || areAddressesEqual(sellTokenAddress, PAXOS_PATH_ASSETS[asset].tokens[sellChainId]),
    )
    .map((asset) => {
      const { decimals, name, logo, tokens } = PAXOS_PATH_ASSETS[asset]
      return TokenWithLogo.fromToken(
        { chainId: buyChainId, address: tokens[buyChainId] ?? '', decimals, symbol: asset, name },
        logo,
      )
    })
}
