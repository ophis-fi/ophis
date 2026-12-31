import { useMemo } from 'react'

import { HYPEREVM_CHAIN_ID, HYPEREVM_ENABLED } from '@cowprotocol/common-const'
import { getIsNativeToken, getWrappedToken } from '@cowprotocol/common-utils'
import { areAddressesEqual, getAddressKey } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'
import { useTokenByAddress } from '@cowprotocol/tokens'
import { Nullish } from '@cowprotocol/types'

import { useAppDataVolumeFeeBps } from 'modules/appData'
import { useTradeQuote, useTradeQuoteProtocolFee } from 'modules/tradeQuote'
import { useVolumeFee } from 'modules/volumeFee'

import { useDerivedTradeState } from './useDerivedTradeState'

import { ReceiveAmountInfo } from '../types'
import { getReceiveAmountInfo } from '../utils/getReceiveAmountInfo'
import { ReceiveAmountInfoParams } from '../utils/types'

interface ReceiveAmountCurrencies {
  inputCurrency: Nullish<Currency>
  outputCurrency: Nullish<Currency>
}

export function useGetSwapReceiveAmountInfo(): ReceiveAmountInfo | null {
  const params = useSwapReceiveAmountInfoParams()

  return useMemo(() => (params ? getReceiveAmountInfo(params) : null), [params])
}

export function useSwapReceiveAmountInfoParams(): ReceiveAmountInfoParams | null {
  const derivedTradeState = useDerivedTradeState()
  const tradeQuote = useTradeQuote()
  // Disclose what the order signs: every stacked Volume entry, not the pipeline's one.
  const appDataVolumeFeeBps = useAppDataVolumeFeeBps()
  const pipelineVolumeFeeBps = useVolumeFee()?.volumeBps
  const volumeFeeBps = appDataVolumeFeeBps ?? pipelineVolumeFeeBps
  const orderKind = derivedTradeState?.orderKind
  const derivedSlippage = derivedTradeState?.slippage

  const quoteResults = tradeQuote?.quote?.quoteResults
  const quoteResponse = quoteResults?.quoteResponse
  const orderParams = quoteResponse?.quote
  const protocolFeeBps = useTradeQuoteProtocolFee()

  const { inputCurrency, outputCurrency } = useQuoteCurrencies(derivedTradeState?.inputCurrency)

  return useMemo(() => {
    // Avoid states mismatch
    if (orderKind !== orderParams?.kind) return null
    if (!orderParams || !inputCurrency || !outputCurrency || !derivedSlippage) return null

    return {
      orderParams,
      inputCurrency,
      outputCurrency,
      slippagePercent: derivedSlippage,
      partnerFeeBps: volumeFeeBps,
      protocolFeeBps,
    }
  }, [orderKind, orderParams, volumeFeeBps, inputCurrency, outputCurrency, protocolFeeBps, derivedSlippage])
}

function useQuoteCurrencies(selectedSell: Nullish<Currency>): ReceiveAmountCurrencies {
  const tradeQuote = useTradeQuote()
  const quoteResponse = tradeQuote?.quote?.quoteResults.quoteResponse

  const sellToken = quoteResponse?.quote?.sellToken
  const inputCurrency = useTokenByAddress(sellToken ? getAddressKey(sellToken) : undefined)
  const outputCurrency = useTokenByAddress(
    quoteResponse?.quote?.buyToken ? getAddressKey(quoteResponse.quote.buyToken) : undefined,
  )

  return useMemo(
    () => ({ inputCurrency: nativeHypeDeposit(selectedSell, sellToken) ?? inputCurrency, outputCurrency }),
    [selectedSell, sellToken, inputCurrency, outputCurrency],
  )
}

// EthFlow sells WHYPE internally while the user's deposit is HYPE.
function nativeHypeDeposit(selectedSell: Nullish<Currency>, sellToken: string | undefined): Nullish<Currency> {
  return HYPEREVM_ENABLED &&
    selectedSell?.chainId === HYPEREVM_CHAIN_ID &&
    getIsNativeToken(selectedSell) &&
    sellToken &&
    areAddressesEqual(sellToken, getWrappedToken(selectedSell).address)
    ? selectedSell
    : undefined
}
