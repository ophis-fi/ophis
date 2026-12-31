import { HYPEREVM_CHAIN_ID, HYPEREVM_TRADING } from '@cowprotocol/common-const'
import type { PartialApiContext, SupportedChainId } from '@cowprotocol/cow-sdk'

const backoffOpts = { numOfAttempts: 2 } as const

export function orderbookContexts(chainId: SupportedChainId): { prod: PartialApiContext; barn?: PartialApiContext } {
  const prod = { chainId, backoffOpts }
  // Chain 999 has one Ophis orderbook. A second lookup would duplicate fills.
  if (chainId === HYPEREVM_CHAIN_ID) {
    if (!HYPEREVM_TRADING) throw new Error('HyperEVM is disabled')
    return { prod }
  }
  return { prod, barn: { ...prod, env: 'staging' } }
}
