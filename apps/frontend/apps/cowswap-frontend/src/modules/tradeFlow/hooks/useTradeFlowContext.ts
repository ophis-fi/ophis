import { useMemo } from 'react'

import { COW_API_UNSUPPORTED_CHAIN_IDS, TokenWithLogo } from '@cowprotocol/common-const'
import { OrderClass, PriceQuality } from '@cowprotocol/cow-sdk'
import { useIsSafeWallet, useWalletDetails, useWalletInfo } from '@cowprotocol/wallet'
import { useWalletProvider } from '@cowprotocol/wallet-provider'

import { useAddBridgeOrder } from 'entities/bridgeOrders'
import { useDispatch } from 'react-redux'

import { AppDispatch } from 'legacy/state'
import { useCloseModals } from 'legacy/state/application/hooks'

import { useAppData, useAppDataHooks } from 'modules/appData'
import { useBridgeQuoteAmounts } from 'modules/bridge'
import { useGetAmountToSignApprove } from 'modules/erc20Approve'
import { useGeneratePermitHook, useGetCachedPermit, usePermitInfo } from 'modules/permit'
import {
  TradeTypeToUiOrderType,
  useDerivedTradeState,
  useGetReceiveAmountInfo,
  useIsHooksTradeType,
  useTradeConfirmActions,
  useTradeTypeInfo,
} from 'modules/trade'
import { getOrderValidTo, useTradeQuote } from 'modules/tradeQuote'
import { useWaitOrder } from 'modules/waitAndSave'

import { useGP2SettlementContract } from 'common/hooks/useContract'
import { useEnoughAllowance } from 'common/hooks/useEnoughAllowance'
import { useVerifyOphisRecipientName } from 'common/hooks/useVerifyOphisRecipientName'

import { useSetSigningStep } from './useSetSigningStep'

import { TradeFlowContext } from '../types/TradeFlowContext'

export interface TradeFlowParams {
  deadline: number
}

// TODO: Break down this large function into smaller functions
// TODO: Reduce function complexity by extracting logic
// eslint-disable-next-line max-lines-per-function, complexity
export function useTradeFlowContext({ deadline }: TradeFlowParams): TradeFlowContext | null {
  const { account } = useWalletInfo()
  // TODO M-6 COW-573
  // This flow will be reviewed and updated later, to include a wagmi alternative
  const provider = useWalletProvider()
  const { allowsOffchainSigning } = useWalletDetails()
  const isSafeWallet = useIsSafeWallet()
  const derivedTradeState = useDerivedTradeState()
  const receiveAmountInfo = useGetReceiveAmountInfo()
  const tradeTypeInfo = useTradeTypeInfo()
  const tradeType = tradeTypeInfo?.tradeType
  const uiOrderType = tradeType ? TradeTypeToUiOrderType[tradeType] : null
  const isHooksTradeType = useIsHooksTradeType()
  const setSigningStep = useSetSigningStep()

  const tradeQuote = useTradeQuote()
  const quote = tradeQuote.quote
  const bridgeContext = useBridgeQuoteAmounts()

  const sellCurrency = derivedTradeState?.inputCurrency
  const { sellAmount: inputAmount, buyAmount: outputAmount } = receiveAmountInfo?.amountsToSign ?? {}
  const bridgeOutputAmount = bridgeContext?.bridgeMinReceiveAmount

  const sellAmountBeforeFee = receiveAmountInfo?.afterNetworkCosts.sellAmount
  const networkFee = receiveAmountInfo?.costs.networkFee.amountInSellCurrency

  const permitInfo = usePermitInfo(sellCurrency, tradeType)
  const generatePermitHook = useGeneratePermitHook()
  const getCachedPermit = useGetCachedPermit()
  const closeModals = useCloseModals()
  const dispatch = useDispatch<AppDispatch>()
  const tradeConfirmActions = useTradeConfirmActions()
  const { contract: settlementContract, chainId: settlementChainId } = useGP2SettlementContract()
  const appData = useAppData()
  const typedHooks = useAppDataHooks()
  const addBridgeOrder = useAddBridgeOrder()
  const bridgeQuoteAmounts = useBridgeQuoteAmounts()
  const amountToSignApprove = useGetAmountToSignApprove()
  const permitAmountToSign = amountToSignApprove ? BigInt(amountToSignApprove.quotient.toString()) : undefined
  const verifyRecipientName = useVerifyOphisRecipientName()

  const enoughAllowance = useEnoughAllowance(inputAmount)

  const {
    inputCurrency: sellToken,
    outputCurrency: buyToken,
    recipient,
    recipientAddress,
    orderKind,
  } = derivedTradeState || {}

  const wait = useWaitOrder()
  const ophisWaitBatch = wait?.batch
  const validTo = wait === undefined ? getOrderValidTo(deadline, tradeQuote) : (wait?.validTo ?? 0)
  const ready =
    inputAmount &&
    outputAmount &&
    sellAmountBeforeFee &&
    networkFee &&
    sellToken &&
    buyToken &&
    account &&
    provider &&
    appData &&
    quote &&
    tradeQuote.fetchParams?.priceQuality === PriceQuality.OPTIMAL &&
    (sellToken.chainId !== buyToken.chainId ||
      COW_API_UNSUPPORTED_CHAIN_IDS.has(sellToken.chainId) ||
      !tradeQuote.error) &&
    orderKind &&
    settlementContract &&
    uiOrderType &&
    validTo > 0

  // This is synchronous derived state. SWR serializes the live wallet/contract graph
  // into huge cache keys and retains another entry whenever the deadline changes.
  return useMemo(() => {
    if (!ready) {
      return null
    }

    const destinationChainId = (bridgeOutputAmount ?? outputAmount).currency.chainId
    return {
      tradeQuoteState: tradeQuote,
      tradeQuote: quote,
      bridgeQuoteAmounts,
      context: {
        chainId: settlementChainId,
        inputAmount,
        outputAmount,
        inputAmountWithSlippage: inputAmount,
      },
      flags: { allowsOffchainSigning },
      callbacks: { closeModals, getCachedPermit, dispatch, addBridgeOrder, setSigningStep, verifyRecipientName },
      tradeConfirmActions,
      swapFlowAnalyticsContext: {
        chainId: settlementChainId,
        destinationChainId,
        account,
        recipient,
        recipientAddress,
        marketLabel: [inputAmount.currency.symbol, outputAmount.currency.symbol].join(','),
        orderType: uiOrderType,
        isBridgeOrder: settlementChainId !== destinationChainId,
      },
      contract: settlementContract,
      permitInfo: !enoughAllowance ? permitInfo : undefined,
      generatePermitHook,
      permitAmountToSign,
      typedHooks,
      orderParams: {
        account,
        chainId: settlementChainId,
        signer: provider.getUncheckedSigner(),
        kind: orderKind,
        inputAmount,
        outputAmount,
        bridgeOutputAmount,
        sellAmountBeforeFee,
        feeAmount: networkFee,
        sellToken: sellToken as TokenWithLogo,
        buyToken: buyToken as TokenWithLogo,
        validTo,
        ophisWaitBatch,
        recipient: recipientAddress || recipient || account,
        recipientAddressOrName: recipient || null,
        allowsOffchainSigning,
        appData,
        class: OrderClass.MARKET,
        // Bridge orders are fill-or-kill (see useQuoteParams).
        partiallyFillable: isHooksTradeType && inputAmount.currency.chainId === outputAmount.currency.chainId,
        quoteId: quote.quoteResults.quoteResponse.id,
        isSafeWallet,
      },
    }
  }, [
    ready,
    account,
    allowsOffchainSigning,
    appData,
    tradeQuote,
    quote,
    buyToken,
    settlementChainId,
    closeModals,
    dispatch,
    enoughAllowance,
    generatePermitHook,
    getCachedPermit,
    permitAmountToSign,
    inputAmount,
    networkFee,
    outputAmount,
    permitInfo,
    provider,
    recipient,
    recipientAddress,
    sellAmountBeforeFee,
    sellToken,
    settlementContract,
    tradeConfirmActions,
    typedHooks,
    validTo,
    ophisWaitBatch,
    orderKind,
    uiOrderType,
    bridgeQuoteAmounts,
    bridgeOutputAmount,
    addBridgeOrder,
    setSigningStep,
    verifyRecipientName,
    isHooksTradeType,
    isSafeWallet,
  ])
}
