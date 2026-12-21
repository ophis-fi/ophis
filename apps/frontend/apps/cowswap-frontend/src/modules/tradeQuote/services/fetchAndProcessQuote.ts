import { COW_API_UNSUPPORTED_CHAIN_IDS, readAcrossV5Order } from '@cowprotocol/common-const'
import { onlyResolvesLast } from '@cowprotocol/common-utils'
import { PriceQuality, SwapAdvancedSettings, QuoteAndPost } from '@cowprotocol/cow-sdk'
import {
  BridgeProviderQuoteError,
  BridgeQuoteErrors,
  CrossChainQuoteAndPost,
  MultiQuoteRequest,
  MultiQuoteResult,
  QuoteBridgeRequest,
} from '@cowprotocol/sdk-bridging'

import { PATH_VIZ_CHAIN_ID } from 'ophis/pathViz.const'
import { BitcoinPreview, BitcoinQuoteIssue } from 'tradingSdk/bitcoinQuoteIssue'
import { bridgingSdk } from 'tradingSdk/bridgingSdk'

import { AppDataInfo } from 'modules/appData'

import { mapOperatorErrorToQuoteError, QuoteApiError, QuoteApiErrorCodes } from 'api/cowProtocol/errors/QuoteError'
import { getIsOrderBookTypedError } from 'api/cowProtocol/getIsOrderBookTypedError'
import { coWBFFClient } from 'common/services/bff'
import { isWaitAndSave } from 'common/utils/isWaitAndSave.utils'

import { getSwapQuote } from './getSwapQuote'

import { TradeQuoteManager } from '../hooks/useTradeQuoteManager'
import { TradeQuoteFetchParams, TradeQuotePollingParameters } from '../types'
import { getBridgeQuoteSigner } from '../utils/getBridgeQuoteSigner'

const getFastQuote = onlyResolvesLast<CrossChainQuoteAndPost>(getSwapQuote)
const getOptimalQuote = onlyResolvesLast<CrossChainQuoteAndPost>(getSwapQuote)
const getBestQuote = onlyResolvesLast<MultiQuoteResult | null>(bridgingSdk.getBestQuote.bind(bridgingSdk))

function slippageSuggestion(
  enabled: boolean,
  appData?: AppDataInfo['doc'],
): SwapAdvancedSettings['getSlippageSuggestion'] {
  if (!enabled || isWaitAndSave(appData?.metadata)) return undefined
  return coWBFFClient.getSlippageTolerance.bind(coWBFFClient)
}

export async function fetchAndProcessQuote(
  fetchParams: TradeQuoteFetchParams,
  quoteParams: QuoteBridgeRequest,
  { useSuggestedSlippageApi, verifySwapQuote }: TradeQuotePollingParameters,
  appData: AppDataInfo['doc'] | undefined,
  tradeQuoteManager: TradeQuoteManager,
  getCorrelatedTokens?: SwapAdvancedSettings['getCorrelatedTokens'],
): Promise<void> {
  const { hasParamsChanged, priceQuality } = fetchParams

  const chainId = quoteParams.sellTokenChainId
  const isBridge = quoteParams.sellTokenChainId !== quoteParams.buyTokenChainId
  const verify = verifySwapQuote && !isBridge && !COW_API_UNSUPPORTED_CHAIN_IDS.has(chainId)

  const advancedSettings: SwapAdvancedSettings = {
    quoteRequest: {
      ...(!isBridge && Number(chainId) === PATH_VIZ_CHAIN_ID ? { pathViz: true } : {}),
      // Prefer a simulated route when available. CoW can still return a final quote without simulation.
      priceQuality: verify && priceQuality === PriceQuality.OPTIMAL ? PriceQuality.VERIFIED : priceQuality,
    },
    appData,
    quoteSigner: isBridge ? getBridgeQuoteSigner(chainId) : undefined,
    getSlippageSuggestion: slippageSuggestion(useSuggestedSlippageApi, appData),
    getCorrelatedTokens,
    // TODO: sell=buy feature. Set allowIntermediateEqSellToken: true once the feature is ready
    // allowIntermediateEqSellToken: true
  }

  const processQuoteError = (errorLocation: string, error: unknown): void => {
    if (error instanceof BitcoinQuoteIssue && error.reason === 'preview' && error.sats) {
      const preview = new BitcoinPreview(error.sats, quoteParams, error.seconds, error.withdrawal)
      tradeQuoteManager.onError(preview, chainId, quoteParams, fetchParams)
      return
    }
    const parsedError = parseError(errorLocation, error)

    console.error(`[fetchAndProcessQuote]:: ${errorLocation} error`, parsedError)

    tradeQuoteManager.onError(parsedError, chainId, quoteParams, fetchParams)
  }

  tradeQuoteManager.setLoading(hasParamsChanged, quoteParams)

  if (isBridge) {
    await fetchBridgingQuote(fetchParams, quoteParams, advancedSettings, tradeQuoteManager, processQuoteError)
  } else {
    await fetchSwapQuote(fetchParams, quoteParams, advancedSettings, tradeQuoteManager, processQuoteError)
  }
}

async function fetchSwapQuote(
  fetchParams: TradeQuoteFetchParams,
  quoteParams: QuoteBridgeRequest,
  advancedSettings: SwapAdvancedSettings,
  tradeQuoteManager: TradeQuoteManager,
  processQuoteError: (errorLocation: string, error: unknown) => void,
): Promise<void> {
  const { priceQuality } = fetchParams
  const isOptimalQuote = priceQuality === PriceQuality.OPTIMAL

  const request = isOptimalQuote
    ? getOptimalQuote(quoteParams, advancedSettings)
    : getFastQuote(quoteParams, advancedSettings)

  try {
    const { cancelled, data } = await request

    if (cancelled) {
      return
    }

    const quoteAndPost = data as QuoteAndPost
    tradeQuoteManager.onResponse(quoteAndPost, null, fetchParams, quoteParams)
  } catch (error) {
    processQuoteError('fetchSwapQuote', error)
  }
}

async function fetchBridgingQuote(
  fetchParams: TradeQuoteFetchParams,
  quoteParams: QuoteBridgeRequest,
  advancedSettings: SwapAdvancedSettings,
  tradeQuoteManager: TradeQuoteManager,
  processQuoteError: (errorLocation: string, error: unknown) => void,
): Promise<void> {
  let isRequestCancelled = false

  const multiQuoteRequest: MultiQuoteRequest = {
    // The SDK funds the bridge from this minimum; posting recalculates it from signed appData.
    quoteBridgeRequest: {
      ...quoteParams,
      swapSlippageBps: advancedSettings.appData?.metadata?.quote?.slippageBips ?? quoteParams.swapSlippageBps,
    },
    advancedSettings,
    options: {
      onQuoteResult(result: MultiQuoteResult) {
        if (isRequestCancelled) return

        if (result.quote) {
          const { swap, bridge, postSwapOrderFromQuote } = result.quote
          const quoteAndPost: QuoteAndPost = {
            quoteResults: swap,
            postSwapOrderFromQuote(settings, ...args) {
              const slippage = settings?.appData?.metadata?.quote?.slippageBips
              if (slippage !== undefined && slippage !== swap.tradeParameters.slippageBps) {
                throw new Error('Slippage changed. Refresh the bridge quote before signing.')
              }
              const fixed = readAcrossV5Order(bridge.quoteBody)
              if (fixed && BigInt(fixed.amount) > BigInt(swap.orderToSign.buyAmount)) {
                throw new Error('The swap minimum does not cover the bridge deposit. Refresh the quote before signing.')
              }
              return postSwapOrderFromQuote(settings, ...args)
            },
          }

          tradeQuoteManager.onResponse(quoteAndPost, bridge, fetchParams, quoteParams)
        }
      },
    },
  }

  try {
    const { cancelled, data } = await getBestQuote(multiQuoteRequest)

    if (cancelled) {
      isRequestCancelled = true
      return
    }

    const error = data?.error

    if (error) {
      throw error
    }
    // bridgingSdk.getBestQuote() is not supposed to throw any error
    // we only expect error to be returned as promise result
  } catch (error) {
    processQuoteError('fetchBridgingQuote', error)
  }
}

function parseError(errorLocation: string, error: unknown): QuoteApiError | BridgeProviderQuoteError {
  if (error instanceof QuoteApiError || error instanceof BridgeProviderQuoteError) {
    return error
  }

  if (error instanceof Error) {
    if (getIsOrderBookTypedError(error)) {
      const errorObject = mapOperatorErrorToQuoteError(error.body)

      if (errorObject) return new QuoteApiError(errorObject)
    }
  }

  return errorLocation === 'fetchSwapQuote'
    ? new QuoteApiError({
        errorType: QuoteApiErrorCodes.UNHANDLED_ERROR,
        description: String(error),
      })
    : new BridgeProviderQuoteError(BridgeQuoteErrors.API_ERROR, { context: error })
}
