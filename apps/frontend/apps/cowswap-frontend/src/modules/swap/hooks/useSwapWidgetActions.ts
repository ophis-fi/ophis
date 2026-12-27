import { useCallback, useMemo } from 'react'

import { tryParseCurrencyAmount } from '@cowprotocol/common-utils'

import { useSearchParams } from 'react-router'

import { Field } from 'legacy/state/types'

import {
  TRADE_URL_BUY_AMOUNT_KEY,
  TRADE_URL_ORDER_KIND_KEY,
  TRADE_URL_SELL_AMOUNT_KEY,
  TradeWidgetActions,
} from 'modules/trade'

import { useOnCurrencySelection } from './useOnCurrencySelection'
import { useOnSwitchTokens } from './useOnSwitchTokens'
import { useSwapDerivedState } from './useSwapDerivedState'
import { useUpdateCurrencyAmount } from './useUpdateCurrencyAmount'
import { useUpdateSwapRawState } from './useUpdateSwapRawState'

export function useSwapWidgetActions(): TradeWidgetActions {
  const { inputCurrency, outputCurrency } = useSwapDerivedState()
  const updateSwapState = useUpdateSwapRawState()
  const onCurrencySelection = useOnCurrencySelection()
  const updateCurrencyAmount = useUpdateCurrencyAmount()
  const [params, setParams] = useSearchParams()

  const onUserInput = useCallback(
    (field: Field, typedValue: string | undefined) => {
      const currency = field === Field.INPUT ? inputCurrency : outputCurrency

      if (!currency) return

      const value = tryParseCurrencyAmount(typedValue, currency)

      updateCurrencyAmount(field, value)
      if (!outputCurrency && params.has(TRADE_URL_BUY_AMOUNT_KEY)) {
        const next = new URLSearchParams(params)
        next.delete(TRADE_URL_BUY_AMOUNT_KEY)
        next.delete(TRADE_URL_SELL_AMOUNT_KEY)
        next.delete(TRADE_URL_ORDER_KIND_KEY)
        setParams(next, { replace: true })
      }
    },
    [updateCurrencyAmount, inputCurrency, outputCurrency, params, setParams],
  )

  const onSwitchTokens = useOnSwitchTokens()

  const onChangeRecipient = useCallback((recipient: string | null) => updateSwapState({ recipient }), [updateSwapState])

  return useMemo(
    () => ({ onUserInput, onSwitchTokens, onChangeRecipient, onCurrencySelection }),
    [onUserInput, onSwitchTokens, onChangeRecipient, onCurrencySelection],
  )
}
