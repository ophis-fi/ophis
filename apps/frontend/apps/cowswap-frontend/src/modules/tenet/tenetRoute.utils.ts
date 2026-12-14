import { isIframe } from '@cowprotocol/common-utils'
import { AdditionalTargetChainId, areAddressesEqual, OrderKind } from '@cowprotocol/cow-sdk'

import { SOLANA_USDT, meshSource, deployment, tenetNetwork, tenetPairs, type TenetPair } from 'entities/tenet'

import { type BridgeSelection } from 'modules/cctp'

import { TENET_ENABLED } from 'common/constants/featureFlags'

export function canUseTenet(enabled: boolean, onSwapPage: boolean, blocked: string | null): boolean {
  return TENET_ENABLED && enabled && onSwapPage && !isIframe() && !blocked
}

export function pairFor({
  input,
  output,
  enabled,
  orderKind,
}: Pick<BridgeSelection, 'input' | 'output' | 'enabled' | 'orderKind'>): TenetPair | undefined {
  if (
    !enabled ||
    orderKind !== OrderKind.SELL ||
    !input?.isToken ||
    !output?.isToken ||
    input.decimals !== 6 ||
    output.decimals !== 6
  )
    return
  return tenetPairs(input.chainId, output.chainId, input.address).find((pair) =>
    areAddressesEqual(deployment(tenetNetwork(pair.destination), pair.asset).token, output.address),
  )
}

export function meshFor({ input, output, enabled, orderKind, recipient }: BridgeSelection): 1 | 42161 | undefined {
  if (!enabled || recipient || orderKind !== OrderKind.SELL || !input?.isToken || !output?.isToken) return
  if (![input.decimals === 6, output.decimals === 6, output.chainId === AdditionalTargetChainId.SOLANA].every(Boolean))
    return
  return output.address === SOLANA_USDT ? meshSource(input.chainId, input.address) : undefined
}
