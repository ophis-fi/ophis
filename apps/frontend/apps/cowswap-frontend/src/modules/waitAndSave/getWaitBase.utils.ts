import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { orderBookApi, solverRegistryEnvironment } from 'cowSdk'
import { isVolumeOnlyChain } from 'ophis/partnerFeeDefault'

import { isOphisOrderbook } from './schedule.service'

export function getWaitBase(chainId: SupportedChainId): string | undefined {
  const base = orderBookApi.context.baseUrls?.[chainId]
  if (!base) return undefined
  if (isVolumeOnlyChain(chainId)) return isOphisOrderbook(base, chainId) ? base : undefined
  if (chainId === SupportedChainId.SEPOLIA || !base.startsWith('https://api.cow.fi/')) return undefined
  return solverRegistryEnvironment(chainId) === 'prod' ? base : undefined
}
