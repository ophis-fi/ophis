import { atom, useAtomValue, useSetAtom } from 'jotai'
import { useCallback } from 'react'

import { isFractionFalsy } from '@cowprotocol/common-utils'
import { useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'

import { getBridgeRecipient } from 'common/utils/recipientAddress.utils'

import { useSwapDerivedState } from './useSwapDerivedState'

import { useIsCurrentTradeBridging } from '../../trade/hooks/useIsCurrentTradeBridging'
import { useTradeQuote } from '../../tradeQuote'

const smartContractRecipientConfirmedAtom = atom(false)

export function useSmartContractRecipientConfirmed(): boolean {
  return useAtomValue(smartContractRecipientConfirmedAtom)
}

export function useToggleSmartContractRecipientConfirmed(): (state: boolean) => void {
  const setState = useSetAtom(smartContractRecipientConfirmedAtom)

  return useCallback(
    (state: boolean) => {
      setState(state)
    },
    [setState],
  )
}

export function useBridgingRecipientToConfirm(): string | undefined {
  const { outputCurrency, outputCurrencyAmount, recipient, recipientAddress } = useSwapDerivedState()
  const { account } = useWalletInfo()
  const { isLoading } = useTradeQuote()
  const isCurrentTradeBridging = useIsCurrentTradeBridging()
  const isSmartContractWallet = useIsSmartContractWallet()

  if (!isSmartContractWallet || !isCurrentTradeBridging || isLoading || !account || !outputCurrency) return
  if (isFractionFalsy(outputCurrencyAmount) || !outputCurrencyAmount?.currency.equals(outputCurrency)) return
  return getBridgeRecipient(outputCurrency.chainId, recipient, account, recipientAddress)
}
