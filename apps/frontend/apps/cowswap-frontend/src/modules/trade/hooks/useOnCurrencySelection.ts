import { useCallback } from 'react'

import { FractionUtils } from '@cowprotocol/common-utils'
import { Currency } from '@cowprotocol/currency'
import { Command } from '@cowprotocol/types'

import { Field } from 'legacy/state/types'

import { convertAmountToCurrency } from 'utils/orderUtils/calculateExecutionPrice'

import { useDerivedTradeState } from './useDerivedTradeState'
import { useNavigateOnCurrencySelection } from './useNavigateOnCurrencySelection'
import { useTradeState } from './useTradeState'

export function useOnCurrencySelection(): (field: Field, currency: Currency | null, callback?: Command) => void {
  const { inputCurrencyAmount, outputCurrencyAmount, outputCurrency } = useDerivedTradeState() || {}
  const navigateOnCurrencySelection = useNavigateOnCurrencySelection()
  const { state, updateState } = useTradeState()
  const pendingOutput = !outputCurrency && !!state?.outputCurrencyId

  return useCallback(
    (field: Field, currency: Currency | null, callback?: Command) => {
      if (!currency) return
      /**
       * Since we store quotient value in the store, we must adjust the value regarding a currency decimals
       * For example, we selected USDC (6 decimals) as input currency and entered "6" as amount
       * Then we change the input currency from USDC to WETH (18 decimals)
       * In the store we have inputCurrencyAmount = 6000000
       * Before changing the input currency we must adjust the inputCurrencyAmount for the new currency decimals
       * 6000000 must be converted to 6000000000000000000
       */
      const amountField = field === Field.INPUT ? 'inputCurrencyAmount' : 'outputCurrencyAmount'

      const amount = field === Field.INPUT ? inputCurrencyAmount : outputCurrencyAmount

      if (amount) {
        const converted = convertAmountToCurrency(amount, currency)

        return navigateOnCurrencySelection(field, currency, () => {
          updateState?.({
            [amountField]: FractionUtils.serializeFractionToJSON(converted),
          })
          callback?.()
        })
      }

      // Discard the pending link amount when the user picks a replacement token.
      if (field === Field.OUTPUT && pendingOutput) {
        return navigateOnCurrencySelection(field, currency, callback, { amount: '' })
      }

      return navigateOnCurrencySelection(field, currency, callback)
    },
    [navigateOnCurrencySelection, updateState, inputCurrencyAmount, outputCurrencyAmount, pendingOutput],
  )
}
