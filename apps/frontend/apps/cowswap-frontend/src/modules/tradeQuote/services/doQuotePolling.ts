import { ARC_CHAIN_ID, HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'
import { PriceQuality } from '@cowprotocol/cow-sdk'
import { QuoteBridgeRequest } from '@cowprotocol/sdk-bridging'

import { AppDataInfo } from '../../appData'
import { TradeQuoteState } from '../state/tradeQuoteAtom'
import { TradeQuoteFetchParams } from '../types'
import { isQuoteExpired } from '../utils/quoteDeadline'
import { quoteUsingSameParameters } from '../utils/quoteUsingSameParameters'

function isQuoteCached({
  currentQuote,
  quoteParams,
  appData,
  hasSmartSlippage,
  forceUpdate,
}: QuoteUpdateContext): boolean {
  if (forceUpdate) return false
  const doc = currentQuote.quote?.quoteResults.appDataInfo.doc
  return (
    Boolean(currentQuote.quote || currentQuote.error) &&
    isQuoteExpired(currentQuote) !== true &&
    quoteUsingSameParameters(currentQuote, quoteParams, doc, appData, hasSmartSlippage)
  )
}

function canUseFastQuote(
  { quoteParams: params, isConfirmOpen, fastQuote }: QuoteUpdateContext,
  refreshing: boolean,
): boolean {
  return (
    !!fastQuote &&
    !refreshing &&
    !isConfirmOpen &&
    !!params &&
    params.sellTokenChainId !== ARC_CHAIN_ID &&
    params.sellTokenChainId !== HYPEREVM_CHAIN_ID &&
    params.sellTokenChainId === params.buyTokenChainId
  )
}

export interface QuoteUpdateContext {
  currentQuote: TradeQuoteState
  quoteParams: QuoteBridgeRequest | undefined
  appData: AppDataInfo['doc'] | undefined
  fetchQuote(fetchParams: TradeQuoteFetchParams): Promise<void>
  hasParamsChanged: boolean
  forceUpdate: boolean
  isBrowserOnline: boolean
  isConfirmOpen: boolean
  fastQuote?: boolean
  hasSmartSlippage?: boolean
}

export function doQuotePolling(context: QuoteUpdateContext): boolean {
  const { currentQuote, hasParamsChanged, isBrowserOnline, isConfirmOpen, fetchQuote } = context

  // Forced refreshes bypass the cache, never the hidden/offline-tab guard.
  if (!isBrowserOnline) return false
  if (currentQuote.isLoading && !hasParamsChanged) return false
  const refreshing = !hasParamsChanged && !currentQuote.error && isQuoteExpired(currentQuote) === false
  if (isConfirmOpen && refreshing) return false

  if (isQuoteCached(context)) return false

  const fetchStartTimestamp = Date.now()

  // Arc and HyperEVM run the same solver work for both requests. Only the final quote can be used.
  if (canUseFastQuote(context, refreshing)) {
    fetchQuote({ hasParamsChanged, priceQuality: PriceQuality.FAST, fetchStartTimestamp })
  }
  fetchQuote({ hasParamsChanged, priceQuality: PriceQuality.OPTIMAL, fetchStartTimestamp })

  return true
}
