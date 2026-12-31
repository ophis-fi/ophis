import { useCallback, useMemo } from 'react'

import { ARC_CHAIN_ID, isHyperEvmCurrency } from '@cowprotocol/common-const'
import { FractionUtils, getIntOrFloat, isFractionFalsy, tryParseCurrencyAmount } from '@cowprotocol/common-utils'
import { OrderKind } from '@cowprotocol/cow-sdk'

import { useLocation } from 'react-router'
import { Writeable } from 'types'

import { useNavigate } from 'common/hooks/useNavigate'
import { useSafeEffect } from 'common/hooks/useSafeMemo'
import { TradeAmounts } from 'common/types'

import { useDerivedTradeState } from './useDerivedTradeState'
import { useTradeState } from './useTradeState'

import { TRADE_URL_BUY_AMOUNT_KEY, TRADE_URL_ORDER_KIND_KEY, TRADE_URL_SELL_AMOUNT_KEY } from '../const/tradeUrl'
import { ExtendedTradeRawState } from '../types'
import { TradeType } from '../types/TradeType'

interface SetupTradeAmountsParams {
  onlySell?: boolean
  hasStoredAmount?: () => boolean
  onAmountsUpdate?: (amounts: TradeAmounts) => void
}

/**
 * Parse sell/buy amount from URL and apply to Limit orders widget
 * Example:
 * /#/1/limit/WETH/COW?sellAmount=4&buyAmount=360000
 *
 * In case when both sellAmount and buyAmount specified, the price will be automatically calculated
 */
export function useSetupTradeAmountsFromUrl(options: SetupTradeAmountsParams): void {
  const { onAmountsUpdate, onlySell, hasStoredAmount } = options
  const navigate = useNavigate()
  const { search } = useLocation()
  const params = useMemo(() => new URLSearchParams(search), [search])
  const { updateState } = useTradeState()
  const state = useDerivedTradeState()
  const { inputCurrency, outputCurrency, inputCurrencyAmount, outputCurrencyAmount } = state || {}

  const hyperEvmSwap = state?.tradeType === TradeType.SWAP && isHyperEvmCurrency(inputCurrency ?? outputCurrency)
  const resetBuy = hyperEvmSwap && state.orderKind === OrderKind.BUY

  const cleanParams = useCallback(() => {
    // Using browser API to have synchronous value of URL
    // Because cleanParams is called in setTimeout() which is not in sync with React rendering cycle
    const [pathname, search] = location.hash.split('?')

    if (!search) return

    const queryParams = new URLSearchParams(search)

    // Do nothing if queryParams are already clear
    if (
      !queryParams.has(TRADE_URL_BUY_AMOUNT_KEY) &&
      !queryParams.has(TRADE_URL_SELL_AMOUNT_KEY) &&
      !queryParams.has(TRADE_URL_ORDER_KIND_KEY)
    ) {
      return
    }

    queryParams.delete(TRADE_URL_BUY_AMOUNT_KEY)
    queryParams.delete(TRADE_URL_SELL_AMOUNT_KEY)
    queryParams.delete(TRADE_URL_ORDER_KIND_KEY)

    navigate({ pathname: pathname.slice(1), search: queryParams.toString() }, { replace: true })
  }, [navigate])

  // TODO: Reduce function complexity by extracting logic
  // eslint-disable-next-line complexity
  useSafeEffect(() => {
    const orderKind = params.get(TRADE_URL_ORDER_KIND_KEY) as OrderKind | null
    const sellAmount = getIntOrFloat(params.get(TRADE_URL_SELL_AMOUNT_KEY))
    const buyAmount = getIntOrFloat(params.get(TRADE_URL_BUY_AMOUNT_KEY))
    // Discard both legs of a previous BUY before restoring an explicit sell amount.
    const update: Partial<Writeable<ExtendedTradeRawState>> = resetBuy
      ? { inputCurrencyAmount: null, outputCurrencyAmount: null }
      : {}
    if (hyperEvmSwap && sellAmount && !inputCurrency) return

    const isSellAmountValid = inputCurrency && sellAmount && +sellAmount > 0
    const isBuyAmountValid = !hyperEvmSwap && outputCurrency && buyAmount && +buyAmount > 0

    // A default sell quote would clear the requested buy amount before token import finishes.
    if (!onlySell && !hyperEvmSwap && !outputCurrency && buyAmount && +buyAmount > 0) return

    const sellCurrencyAmount = isSellAmountValid ? tryParseCurrencyAmount(sellAmount, inputCurrency) : null
    const buyCurrencyAmount = isBuyAmountValid ? tryParseCurrencyAmount(buyAmount, outputCurrency) : null

    const hasSellAmount = !isFractionFalsy(sellCurrencyAmount)
    const hasBuyAmount = !isFractionFalsy(buyCurrencyAmount)

    if (hasBuyAmount && !onlySell) {
      update.outputCurrencyAmount = FractionUtils.serializeFractionToJSON(buyCurrencyAmount)
    }

    if (hasSellAmount) {
      update.inputCurrencyAmount = FractionUtils.serializeFractionToJSON(sellCurrencyAmount)
    }

    if (onlySell || resetBuy || (hyperEvmSwap && (orderKind || buyAmount))) {
      update.orderKind = OrderKind.SELL
    } else if (orderKind) {
      update.orderKind = orderKind
    } else if (hasSellAmount || hasBuyAmount) {
      update.orderKind = !hasSellAmount && hasBuyAmount ? OrderKind.BUY : OrderKind.SELL
    }

    // Reserve shared quote capacity for amounts entered by the user or supplied in the URL.
    const needsEnteredAmount =
      hyperEvmSwap || (state?.tradeType === TradeType.SWAP && inputCurrency?.chainId === ARC_CHAIN_ID)
    if (
      !needsEnteredAmount &&
      !inputCurrencyAmount &&
      !outputCurrencyAmount &&
      !update.inputCurrencyAmount &&
      !update.outputCurrencyAmount &&
      inputCurrency &&
      !hasStoredAmount?.()
    ) {
      update.inputCurrencyAmount = FractionUtils.serializeFractionToJSON(tryParseCurrencyAmount('1', inputCurrency))
    }

    const hasUpdates = Object.keys(update).length > 0

    if (hasUpdates) {
      // Clean params only when an update was applied or currencies are loaded
      if (inputCurrency || outputCurrency) {
        const linkedHash = location.hash
        setTimeout(() => location.hash === linkedHash && cleanParams())
      }

      updateState?.(update)

      if (sellCurrencyAmount && buyCurrencyAmount) {
        onAmountsUpdate?.({ inputAmount: sellCurrencyAmount, outputAmount: buyCurrencyAmount })
      }
    }
    // Include late hydration of a stored BUY on a sell-only network.
  }, [params, inputCurrency, outputCurrency, cleanParams, onlySell, state?.tradeType, hyperEvmSwap, resetBuy])
}
