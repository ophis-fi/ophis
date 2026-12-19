import { useMemo } from 'react'

import { getAddress } from '@cowprotocol/common-utils'
import { getAddressKey } from '@cowprotocol/cow-sdk'
import { UiOrderType } from '@cowprotocol/types'
import { useWalletInfo } from '@cowprotocol/wallet'

import { useOnlyPendingOrders } from 'legacy/state/orders/hooks'

import { getUiOrderType } from 'utils/orderUtils/getUiOrderType'

import { useDerivedTradeState } from './useDerivedTradeState'

export function usePriorityTokenAddresses(): Set<string> {
  const { chainId, account } = useWalletInfo()
  const state = useDerivedTradeState()

  const pending = useOnlyPendingOrders(chainId, account)

  const inputCurrency = state?.inputCurrency
  const outputCurrency = state?.outputCurrency

  const inputCurrencyAddress = getAddress(inputCurrency)
  const outputCurrencyAddress = outputCurrency?.chainId === inputCurrency?.chainId ? getAddress(outputCurrency) : null

  return useMemo(() => {
    const setOfTokens = new Set(
      pending.reduce((acc, order) => {
        if (order && getUiOrderType(order) === UiOrderType.SWAP) {
          acc.push(getAddressKey(order.inputToken.address))
          acc.push(getAddressKey(order.outputToken.address))
        }
        return acc
      }, [] as string[]),
    )

    if (inputCurrencyAddress) {
      setOfTokens.add(getAddressKey(inputCurrencyAddress))
    }

    if (outputCurrencyAddress) {
      setOfTokens.add(getAddressKey(outputCurrencyAddress))
    }

    return setOfTokens
  }, [pending, inputCurrencyAddress, outputCurrencyAddress])
}
