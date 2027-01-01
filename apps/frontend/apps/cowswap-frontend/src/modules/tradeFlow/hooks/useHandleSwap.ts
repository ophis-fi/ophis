import { useCallback, useMemo } from 'react'

import { HYPEREVM_CHAIN_ID, isHyperEvmToken, NATIVE_CURRENCY_ADDRESS } from '@cowprotocol/common-const'
import { getCurrencyAddress } from '@cowprotocol/common-utils'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import type { Currency } from '@cowprotocol/currency'
import { WidgetHookEvents } from '@cowprotocol/widget-lib'

import { useLingui } from '@lingui/react/macro'

import { Field } from 'legacy/state/types'

import { useGetAmountToSignApprove } from 'modules/erc20Approve'
import { ethFlow, useEthFlowContext } from 'modules/ethFlow'
import { buildTradeWidgetHookPayload, callWidgetHook } from 'modules/injectedWidget'
import {
  logTradeFlow,
  TradeWidgetActions,
  useAmountsToSignFromQuote,
  useTradeFlowAnalytics,
  useTradePriceImpact,
  useSwapFundingAmount,
} from 'modules/trade'
import { isQuoteExpired } from 'modules/tradeQuote'
import type { WaitTiming } from 'modules/waitAndSave'

import { useConfirmationRequest } from 'common/hooks/useConfirmationRequest'
import { useConfirmPriceImpactWithoutFee } from 'common/hooks/useConfirmPriceImpactWithoutFee'
import { useNeedsApproval } from 'common/hooks/useNeedsApproval'
import { getAreBridgeCurrencies } from 'common/utils/getAreBridgeCurrencies'

import { useSafeBundleFlowContext } from './useSafeBundleFlowContext'
import { TradeFlowParams, useTradeFlowContext } from './useTradeFlowContext'
import { useTradeFlowType } from './useTradeFlowType'

import { safeBundleApprovalFlow, safeBundleEthFlow } from '../services/safeBundleFlow'
import { swapFlow } from '../services/swapFlow'
import { FlowType, TradeFlowContext } from '../types/TradeFlowContext'
import { isBridgeQuoteRecipientCurrent } from '../utils/isBridgeQuoteRecipientCurrent.utils'

// eslint-disable-next-line max-lines-per-function
export function useHandleSwap(
  params: TradeFlowParams,
  actions: TradeWidgetActions,
): { callback(): Promise<false | void>; contextIsReady: boolean; waitTiming?: WaitTiming } {
  const tradeFlowType = useTradeFlowType()
  const amountToApprove = useGetAmountToSignApprove()
  const fundingAmount = useSwapFundingAmount()
  const { maximumSendSellAmount } = useAmountsToSignFromQuote() || {}
  const needsApproval = useNeedsApproval(maximumSendSellAmount) && tradeFlowType !== FlowType.EOA_ETH_FLOW
  const context = useTradeFlowContext(params)
  const tradeFlowContext = context && fundingAmount && supportsOrderFlow(context, tradeFlowType) ? context : null
  const safeBundleFlowContext = useSafeBundleFlowContext()
  const isBridge = getAreBridgeCurrencies(
    tradeFlowContext?.context.inputAmount.currency,
    tradeFlowContext?.context.outputAmount.currency,
  )
  const { confirmPriceImpactWithoutFee } = useConfirmPriceImpactWithoutFee(isBridge)
  const priceImpactParams = useTradePriceImpact()
  const confirmUnknown = useConfirmationRequest({})
  const ethFlowContext = useEthFlowContext()
  const { onUserInput, onChangeRecipient } = actions
  const analytics = useTradeFlowAnalytics()
  const { t } = useLingui()

  const contextIsReady =
    Boolean(
      [FlowType.SAFE_BUNDLE_ETH, FlowType.SAFE_BUNDLE_APPROVAL].includes(tradeFlowType)
        ? safeBundleFlowContext
        : tradeFlowContext,
    ) && !!tradeFlowContext

  const confirmQuote = useCallback(
    async (trade: TradeFlowContext) => {
      // Thin pools can return a valid quote even when the reference price is missing.
      if (
        trade.context.chainId === HYPEREVM_CHAIN_ID &&
        (priceImpactParams.loading || !priceImpactParams.priceImpact) &&
        !(await confirmUnknown({
          title: t`Price impact unavailable`,
          description: t`Price impact is unavailable. You may receive less value than expected.`,
          action: t`continue with this swap`,
          callToAction: t`Confirm Swap`,
          confirmWord: t`confirm`,
          skipInput: false,
        }))
      ) {
        return false
      }

      if (isQuoteExpired(trade.tradeQuoteState) !== false) {
        trade.tradeConfirmActions.onError(t`The quote has expired. Review the swap again.`)
        return false
      }

      return true
    },
    [confirmUnknown, priceImpactParams, t],
  )

  const callback = useCallback(async (): Promise<false | void> => {
    if (!tradeFlowContext) return

    // Gate every signing path, including permits and bundled approve + presign.
    if (
      needsApproval &&
      (!amountToApprove ||
        !maximumSendSellAmount ||
        !amountToApprove.currency.equals(maximumSendSellAmount.currency) ||
        amountToApprove.lessThan(maximumSendSellAmount))
    ) {
      tradeFlowContext.tradeConfirmActions.onError(t`Approved amount is not sufficient!`)
      return false
    }

    const isWidgetHookPassed = await callWidgetHook(
      WidgetHookEvents.ON_BEFORE_TRADE,
      buildTradeWidgetHookPayload({
        orderType: tradeFlowContext.swapFlowAnalyticsContext.orderType,
        inputAmount: tradeFlowContext.context.inputAmount,
        outputAmount: tradeFlowContext.context.outputAmount,
        recipient: tradeFlowContext.swapFlowAnalyticsContext.recipient,
        orderKind: tradeFlowContext.orderParams.kind,
      }),
    )

    if (!isWidgetHookPassed) {
      return
    }

    if (!(await confirmQuote(tradeFlowContext))) return false

    const result = await (() => {
      if (tradeFlowType === FlowType.EOA_ETH_FLOW) {
        if (!ethFlowContext) throw new Error(t`Eth flow context is not ready`)

        logTradeFlow('ETH FLOW', 'Start eth flow')
        return ethFlow({
          tradeContext: tradeFlowContext,
          ethFlowContext,
          priceImpactParams,
          confirmPriceImpactWithoutFee,
          analytics,
        })
      }

      if (tradeFlowType === FlowType.SAFE_BUNDLE_APPROVAL) {
        if (!safeBundleFlowContext) throw new Error(t`Safe bundle flow context is not ready`)

        logTradeFlow('SAFE BUNDLE APPROVAL FLOW', 'Start safe bundle approval flow')
        return safeBundleApprovalFlow(
          tradeFlowContext,
          safeBundleFlowContext,
          priceImpactParams,
          confirmPriceImpactWithoutFee,
          analytics,
        )
      }
      if (tradeFlowType === FlowType.SAFE_BUNDLE_ETH) {
        if (!safeBundleFlowContext) throw new Error(t`Safe bundle flow context is not ready`)

        logTradeFlow('SAFE BUNDLE ETH FLOW', 'Start safe bundle eth flow')
        return safeBundleEthFlow(
          tradeFlowContext,
          safeBundleFlowContext,
          priceImpactParams,
          confirmPriceImpactWithoutFee,
          analytics,
        )
      }

      logTradeFlow('SWAP FLOW', 'Start swap flow')
      return swapFlow(tradeFlowContext, priceImpactParams, confirmPriceImpactWithoutFee, analytics)
    })()

    // Clean up form fields after successful swap
    if (result === true) {
      onChangeRecipient(null)
      onUserInput(Field.INPUT, '')
    }
  }, [
    tradeFlowContext,
    tradeFlowType,
    amountToApprove,
    maximumSendSellAmount,
    needsApproval,
    priceImpactParams,
    confirmQuote,
    confirmPriceImpactWithoutFee,
    analytics,
    ethFlowContext,
    t,
    safeBundleFlowContext,
    onChangeRecipient,
    onUserInput,
  ])

  return useMemo(
    () => ({ callback, contextIsReady, waitTiming: getWaitTiming(tradeFlowContext) }),
    [callback, contextIsReady, tradeFlowContext],
  )
}

// Native HYPE orders must use EthFlow. A Safe wrap and presign cannot settle as a deposit.
function supportsOrderFlow(trade: TradeFlowContext, flow: FlowType): boolean {
  if (!isBridgeQuoteRecipientCurrent(trade)) return false
  const { context, orderParams } = trade
  const sell = context.inputAmount.currency
  const buy = context.outputAmount.currency
  const chains = [
    context.chainId,
    sell.chainId,
    buy.chainId,
    orderParams.sellToken.chainId,
    orderParams.buyToken.chainId,
  ]
  if (!chains.includes(HYPEREVM_CHAIN_ID)) return true
  if (!chains.every((id) => id === HYPEREVM_CHAIN_ID) || flow === FlowType.SAFE_BUNDLE_ETH) return false
  if (sell.equals(buy) || !matchesAsset(sell, orderParams.sellToken) || !matchesAsset(buy, orderParams.buyToken))
    return false
  if (isHyperEvmToken(sell)) return flow !== FlowType.EOA_ETH_FLOW
  return flow === FlowType.EOA_ETH_FLOW && !orderParams.isSafeWallet
}

function matchesAsset(shown: Currency, requested: Currency): boolean {
  if (!shown.equals(requested) || shown.decimals !== requested.decimals) return false
  return (
    isHyperEvmToken(shown) ||
    (shown.decimals === 18 && areAddressesEqual(getCurrencyAddress(shown), NATIVE_CURRENCY_ADDRESS))
  )
}

function getWaitTiming(context: TradeFlowContext | null): WaitTiming | undefined {
  const order = context?.orderParams
  return order?.ophisWaitBatch ? { batch: order.ophisWaitBatch, validTo: order.validTo } : undefined
}
