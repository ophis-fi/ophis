import { isFractionFalsy } from '@cowprotocol/common-utils'
import { useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'

import { getBridgeRecipient } from 'common/utils/recipientAddress.utils'

import { useSwapDerivedState } from './useSwapDerivedState'

import { useIsCurrentTradeBridging } from '../../trade/hooks/useIsCurrentTradeBridging'
import { isBlockingQuoteLoad, useTradeQuote } from '../../tradeQuote'

export function useBridgingRecipientToConfirm(): string | undefined {
  const { outputCurrency, outputCurrencyAmount, recipient, recipientAddress } = useSwapDerivedState()
  const { account } = useWalletInfo()
  const isLoading = isBlockingQuoteLoad(useTradeQuote())
  const isCurrentTradeBridging = useIsCurrentTradeBridging()
  const isSmartContractWallet = useIsSmartContractWallet()

  if (!isSmartContractWallet || !isCurrentTradeBridging || isLoading || !account || !outputCurrency) return
  if (isFractionFalsy(outputCurrencyAmount) || !outputCurrencyAmount?.currency.equals(outputCurrency)) return
  return getBridgeRecipient(outputCurrency.chainId, recipient, account, recipientAddress)
}
