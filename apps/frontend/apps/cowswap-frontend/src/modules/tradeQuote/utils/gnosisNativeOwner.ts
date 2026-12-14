import { areAddressesEqual, EVM_NATIVE_CURRENCY_ADDRESS, OrderKind, SupportedChainId } from '@cowprotocol/cow-sdk'
import type { QuoteBridgeRequest } from '@cowprotocol/sdk-bridging'

export function gnosisNativeOwner(params: QuoteBridgeRequest): string | undefined {
  const chain = SupportedChainId.GNOSIS_CHAIN
  return params.sellTokenChainId === chain &&
    params.buyTokenChainId === chain &&
    params.kind === OrderKind.SELL &&
    areAddressesEqual(params.sellTokenAddress, EVM_NATIVE_CURRENCY_ADDRESS)
    ? params.ethFlowContractOverride?.[chain]
    : undefined
}
