import { useEffect, useMemo, useRef } from 'react'

import { DEFAULT_APP_CODE } from '@cowprotocol/common-const'
import { useDebounce, useFeatureFlags } from '@cowprotocol/common-hooks'
import { COW_PROTOCOL_ETH_FLOW_ADDRESS, getCurrencyAddress } from '@cowprotocol/common-utils'
import { getPartnerFeeBps, OrderKind } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'
import { QuoteBridgeRequest } from '@cowprotocol/sdk-bridging'
import { isTradeAllowedByTokenPolicy, TokenPolicyProfile } from '@cowprotocol/tokens'
import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletProvider } from '@cowprotocol/wallet-provider'

import ms from 'ms.macro'
import { OPHIS_PARTNER_FEE_RECIPIENT } from 'ophis/partnerFeeDefault'
import { Nullish } from 'types'

import { AppDataInfo, useAppData } from 'modules/appData'
import { useIsWrapOrUnwrap, useDerivedTradeState } from 'modules/trade'
import { useTradeSlippageValueAndType } from 'modules/tradeSlippage'
import { useVolumeFee } from 'modules/volumeFee'

import { useDirectSwapRoutes } from 'common/hooks/useDirectSwapRoutes'
import { useIsLightning } from 'common/hooks/useIsLightning'
import { useIsProviderNetworkDeprecated } from 'common/hooks/useIsProviderNetworkDeprecated'
import { useIsProviderNetworkUnsupported } from 'common/hooks/useIsProviderNetworkUnsupported'
import { useSafeMemo } from 'common/hooks/useSafeMemo'
import { isBitcoinCctpToken, isNativeBitcoin } from 'common/state/bitcoinNetwork'
import { getWaitMode } from 'common/utils/isWaitAndSave.utils'
import { quoteSellCurrency } from 'common/utils/quoteSellCurrency.utils'
import { isNonEvmRecipientChain } from 'common/utils/recipientAddress.utils'

import { useQuoteParamsRecipient } from './useQuoteParamsRecipient'

import { BRIDGE_QUOTE_ACCOUNT, getBridgeQuoteSigner } from '../utils/getBridgeQuoteSigner'

const DEFAULT_QUOTE_TTL = ms`30m` / 1000
const AMOUNT_CHANGE_DEBOUNCE_TIME = ms`350ms`

export interface QuoteParams {
  quoteParams: QuoteBridgeRequest | undefined
  inputCurrency: Currency
  appData: AppDataInfo['doc'] | undefined
  hasSmartSlippage?: boolean
}

function getQuoteCurrencies(state: ReturnType<typeof useDerivedTradeState>): {
  readonly inputCurrency: Currency | null | undefined
  readonly outputCurrency: Currency | null | undefined
  readonly orderKind: OrderKind | undefined
  readonly isTokenPolicyAllowed: boolean
} {
  const { inputCurrency, outputCurrency, orderKind } = state || {}

  return {
    inputCurrency,
    outputCurrency,
    orderKind,
    isTokenPolicyAllowed: isTradeAllowedByTokenPolicy(
      inputCurrency,
      outputCurrency,
      TokenPolicyProfile.ESTABLISHED_SETTLEMENT,
    ),
  }
}

function useBitcoinPreview(output: Currency | null | undefined, kind?: OrderKind, receiver?: string): boolean {
  const { isNearIntentsBridgeProviderEnabled } = useFeatureFlags()
  const directRoutes = useDirectSwapRoutes()
  const lightning = useIsLightning(output)
  return (
    isNearIntentsBridgeProviderEnabled !== false &&
    directRoutes &&
    isNativeBitcoin(output) &&
    !lightning &&
    kind === OrderKind.SELL &&
    !receiver
  )
}

export function useQuoteParams(amount: Nullish<string>, partiallyFillable = false): QuoteParams | undefined {
  const { account } = useWalletInfo()
  // TODO M-6 COW-573
  // This flow will be reviewed and updated later, to include a wagmi alternative
  const provider = useWalletProvider()
  const appData = useAppData()
  const isWrapOrUnwrap = useIsWrapOrUnwrap()
  const isProviderNetworkUnsupported = useIsProviderNetworkUnsupported()
  const isProviderNetworkDeprecated = useIsProviderNetworkDeprecated()

  const state = useDerivedTradeState()
  const tradeSlippage = useTradeSlippageValueAndType()

  const userSlippageBps = tradeSlippage.type === 'user' ? tradeSlippage.value : undefined
  const smartSlippageBps = tradeSlippage.type === 'smart' ? tradeSlippage.value : undefined

  /**
   * Smart-slippage change should not trigger quote fetching. Only user entered value should trigger it
   * Because of that, we use smartSlippageBps as ref
   */
  const smartSlippageBpsRef = useRef(smartSlippageBps)
  useEffect(() => {
    smartSlippageBpsRef.current = smartSlippageBps
  }, [smartSlippageBps])

  const { inputCurrency, outputCurrency, orderKind, isTokenPolicyAllowed } = getQuoteCurrencies(state)

  const receiver = useQuoteParamsRecipient()
  const bitcoinPreview = useBitcoinPreview(outputCurrency, orderKind, receiver)
  const appDataDoc = appData?.doc
  const volumeFee = useQuoteVolumeFee(appDataDoc)

  // eslint-disable-next-line complexity
  const params = useSafeMemo(() => {
    if (isWrapOrUnwrap || isProviderNetworkUnsupported || isProviderNetworkDeprecated || !isTokenPolicyAllowed) return
    if (!inputCurrency || !outputCurrency || !orderKind || !provider) return
    if (isNativeBitcoin(outputCurrency) && isBitcoinCctpToken(inputCurrency)) return
    if (isNonEvmRecipientChain(outputCurrency.chainId) && !receiver && !bitcoinPreview) return

    const sellCurrency = quoteSellCurrency(inputCurrency, outputCurrency, orderKind)
    const sellTokenAddress = getCurrencyAddress(sellCurrency)
    const buyTokenAddress = getCurrencyAddress(outputCurrency)

    if (!amount) {
      return {
        quoteParams: undefined,
        inputCurrency,
        appData: appDataDoc,
      }
    }

    /**
     * BridgingSDK validates route, and they need a wallet for that, so we should provide a hardcoded wallet
     * Whe real one is not connected
     * See `SocketVerifier.callStatic.validateRotueId` in BridgingSDK
     */
    const signer = account && !bitcoinPreview ? provider.getSigner() : getBridgeQuoteSigner(inputCurrency.chainId)
    const owner = (bitcoinPreview ? BRIDGE_QUOTE_ACCOUNT : account || BRIDGE_QUOTE_ACCOUNT) as `0x${string}`

    const quoteParams: QuoteBridgeRequest = {
      kind: orderKind,
      amount: BigInt(amount),
      owner,

      sellTokenChainId: inputCurrency.chainId,
      sellTokenAddress,
      sellTokenDecimals: inputCurrency.decimals,

      buyTokenChainId: outputCurrency.chainId,
      buyTokenAddress,
      buyTokenDecimals: outputCurrency.decimals,

      account: owner,
      appCode: appDataDoc?.appCode || DEFAULT_APP_CODE,
      signer,

      ethFlowContractOverride: COW_PROTOCOL_ETH_FLOW_ADDRESS,
      receiver,
      validFor: DEFAULT_QUOTE_TTL,
      ...(volumeFee ? { partnerFee: volumeFee } : undefined),
      // A bridge order is fill-or-kill: the bridge leg is quoted on the full buy
      // amount (NEAR's deposit address is the order receiver), so a partial fill
      // would land below the quoted deposit and be refunded, not delivered.
      partiallyFillable: partiallyFillable && inputCurrency.chainId === outputCurrency.chainId,
      /**
       * Specify only the user entered slippage
       * Because if it's not specified, SDK will suggest a slippage, so no need to pass it in quote request
       */
      ...(typeof userSlippageBps === 'number' ? { swapSlippageBps: userSlippageBps } : undefined),
    }

    const hasSmartSlippage = typeof smartSlippageBpsRef.current === 'number'
    return { quoteParams, inputCurrency, appData: appDataDoc, hasSmartSlippage }
  }, [
    provider,
    inputCurrency,
    outputCurrency,
    amount,
    partiallyFillable,
    orderKind,
    appDataDoc,
    receiver,
    bitcoinPreview,
    account,
    isWrapOrUnwrap,
    isProviderNetworkUnsupported,
    isProviderNetworkDeprecated,
    isTokenPolicyAllowed,
    userSlippageBps,
  ])

  return useDebounce(params, AMOUNT_CHANGE_DEBOUNCE_TIME)
}

function useQuoteVolumeFee(appDataDoc: AppDataInfo['doc'] | undefined): ReturnType<typeof useVolumeFee> {
  const fee = useVolumeFee()
  const pipelineVolumeFee = getWaitMode(appDataDoc?.metadata) === 'ophis' ? undefined : fee
  // Quote with the flat fee the order will actually SIGN: with a third-party host
  // fee the appData stacks it with the Ophis 1 bp base, and quoting the pipeline's
  // single entry would leave the shown buy amount 1 bp optimistic.
  const signedVolumeBps = getPartnerFeeBps(appDataDoc?.metadata?.partnerFee)
  return useMemo(() => {
    if (signedVolumeBps === undefined) return pipelineVolumeFee
    if (pipelineVolumeFee) {
      return signedVolumeBps === pipelineVolumeFee.volumeBps
        ? pipelineVolumeFee
        : { ...pipelineVolumeFee, volumeBps: signedVolumeBps }
    }
    // Pipeline has nothing (e.g. a third-party embed configured bps: 0) but the order
    // still signs the Ophis policy: quote that, or the buy amount is optimistic.
    return { volumeBps: signedVolumeBps, recipient: OPHIS_PARTNER_FEE_RECIPIENT }
  }, [pipelineVolumeFee, signedVolumeBps])
}
