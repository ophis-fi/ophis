import { useAtomValue } from 'jotai'

import { useIsSafeWallet, useWalletDetails, useWalletInfo } from '@cowprotocol/wallet'
import { TradeType as WidgetTradeType } from '@cowprotocol/widget-lib'

import { isVolumeOnlyChain } from 'ophis/partnerFeeDefault'

import { useInjectedWidgetDeadline } from 'modules/injectedWidget'
import { TradeType, useDerivedTradeState, useIsHooksTradeType, useIsWrapOrUnwrap } from 'modules/trade'
import { hostFeeKindAtom, useVolumeFee } from 'modules/volumeFee'

import { useIsProviderNetworkDeprecated } from 'common/hooks/useIsProviderNetworkDeprecated'
import { useIsProviderNetworkUnsupported } from 'common/hooks/useIsProviderNetworkUnsupported'
import { isOphisBaseFee } from 'common/utils/isWaitAndSave.utils'

import { getWaitBase } from '../getWaitBase.utils'

export function useEligibleBase(): string | undefined {
  const { chainId, account } = useWalletInfo()
  const { allowsOffchainSigning, isSmartContractWallet } = useWalletDetails()
  const { inputCurrency, outputCurrency, tradeType } = useDerivedTradeState() || {}
  const hostFee = useAtomValue(hostFeeKindAtom)
  const excluded = [
    useInjectedWidgetDeadline(WidgetTradeType.SWAP) !== undefined,
    useIsSafeWallet(),
    useIsWrapOrUnwrap(),
    useIsHooksTradeType(),
    useIsProviderNetworkDeprecated(),
    useIsProviderNetworkUnsupported(),
    !account,
    !allowsOffchainSigning,
    isSmartContractWallet !== false,
    inputCurrency?.isNative,
    tradeType !== TradeType.SWAP,
    inputCurrency?.chainId !== chainId,
    outputCurrency?.chainId !== chainId,
  ]
  const fee = useVolumeFee()
  if (isVolumeOnlyChain(chainId) && (hostFee || !isOphisBaseFee(fee))) return undefined
  return excluded.some(Boolean) ? undefined : getWaitBase(chainId)
}
