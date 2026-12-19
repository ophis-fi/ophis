import { useAtomValue } from 'jotai'

import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { useIsSafeWallet, useWalletDetails, useWalletInfo } from '@cowprotocol/wallet'

import { orderBookApi, solverRegistryEnvironment } from 'cowSdk'
import { isVolumeOnlyChain } from 'ophis/partnerFeeDefault'

import { TradeType, useDerivedTradeState, useIsHooksTradeType, useIsWrapOrUnwrap } from 'modules/trade'
import { hostFeeKindAtom, useVolumeFee } from 'modules/volumeFee'

import { useIsProviderNetworkDeprecated } from 'common/hooks/useIsProviderNetworkDeprecated'
import { useIsProviderNetworkUnsupported } from 'common/hooks/useIsProviderNetworkUnsupported'
import { isOphisBaseFee } from 'common/utils/isWaitAndSave'

import { isOphisOrderbook } from './schedule.service'

export function useEligibleBase(): string | undefined {
  const { chainId, account } = useWalletInfo()
  const { allowsOffchainSigning, isSmartContractWallet } = useWalletDetails()
  const { inputCurrency, outputCurrency, tradeType } = useDerivedTradeState() || {}
  const excluded = [
    useIsSafeWallet(),
    useIsWrapOrUnwrap(),
    useIsHooksTradeType(),
    useIsProviderNetworkDeprecated(),
    useIsProviderNetworkUnsupported(),
    useAtomValue(hostFeeKindAtom),
    !account,
    !allowsOffchainSigning,
    isSmartContractWallet !== false,
    inputCurrency?.isNative,
    tradeType !== TradeType.SWAP,
    inputCurrency?.chainId !== chainId,
    outputCurrency?.chainId !== chainId,
  ]
  const fee = useVolumeFee()
  return excluded.some(Boolean) ? undefined : eligibleBase(chainId, fee)
}

function eligibleBase(chainId: SupportedChainId, fee: ReturnType<typeof useVolumeFee>): string | undefined {
  const base = orderBookApi.context.baseUrls?.[chainId]
  if (!base) return undefined
  if (isVolumeOnlyChain(chainId)) {
    return isOphisOrderbook(base, chainId) && isOphisBaseFee(fee) ? base : undefined
  }
  if (chainId === SupportedChainId.SEPOLIA || !base.startsWith('https://api.cow.fi/')) return undefined
  return solverRegistryEnvironment(chainId) === 'prod' ? base : undefined
}
