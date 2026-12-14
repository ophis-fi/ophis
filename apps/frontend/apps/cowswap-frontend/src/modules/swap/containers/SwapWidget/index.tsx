import { lazy, ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react'

import { getIsNativeToken, getWrappedToken, isSellOrder } from '@cowprotocol/common-utils'
import { OrderKind } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { useTryFindToken } from '@cowprotocol/tokens'
import { InlineBanner, StatusColorVariant, LinkStyledButton } from '@cowprotocol/ui'
import { useIsEagerConnectInProgress, useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'

import { t } from '@lingui/core/macro'
import { AssetSwapFields } from 'ophis/components/AssetSwap/AssetSwapFields'

import { Field } from 'legacy/state/types'
import { useHooksEnabledManager } from 'legacy/state/user/hooks'

import { CctpSwapDetails, CctpSwapRecovery, useCctpSwapRoute } from 'modules/cctp'
import { TradeApproveWithAffectedOrderList } from 'modules/erc20Approve'
import { EthFlowModal, EthFlowProps } from 'modules/ethFlow'
import { NearDirectSwap, NearSwapRecovery, useNearSwapEntry } from 'modules/nearDirect'
import { PaxosPathSwapDetails, PaxosPathSwapRecovery, usePaxosPathSwapRoute } from 'modules/paxosPath'
import { useTokenSelectorConsentFlow } from 'modules/rwa'
import { readMesh, TenetDetails, TenetRecovery, useTenetRoute } from 'modules/tenet'
import { AddIntermediateTokenModal, SelectTokenWidget, TokenPickerOptions } from 'modules/tokensList'
import {
  TradeWidget,
  TradeWidgetSlots,
  useGetReceiveAmountInfo,
  useSwapFundingAmount,
  useTradePriceImpact,
  useWrapNativeFlow,
} from 'modules/trade'
import { useHandleSwap } from 'modules/tradeFlow'
import { useIsTradeFormValidationPassed, useShouldHideTradeRateDetails } from 'modules/tradeFormValidation'
import { currentQuoteResponse, useTradeQuote } from 'modules/tradeQuote'
import { SettingsTab } from 'modules/tradeWidgetAddons'
import { useUsdAmount } from 'modules/usdAmount'

import { useIsProviderNetworkDeprecated } from 'common/hooks/useIsProviderNetworkDeprecated'
import { useIsProviderNetworkUnsupported } from 'common/hooks/useIsProviderNetworkUnsupported'
import { useRateInfoParams } from 'common/hooks/useRateInfoParams'
import { useSafeMemoObject } from 'common/hooks/useSafeMemo'
import { CurrencyInfo } from 'common/pure/CurrencyInputPanel/types'
import { getBridgeIntermediateTokenAddress } from 'common/utils/getBridgeIntermediateTokenAddress'

import { Container } from './styled'

import { useHasEnoughWrappedBalanceForSwap } from '../../hooks/useHasEnoughWrappedBalanceForSwap'
import { useSwapDerivedState } from '../../hooks/useSwapDerivedState'
import {
  useSwapDeadlineState,
  useSwapPartialApprovalToggleState,
  useSwapRecipientToggleState,
  useSwapSettings,
} from '../../hooks/useSwapSettings'
import { useSwapWidgetActions } from '../../hooks/useSwapWidgetActions'
import { useUpdateSwapRawState } from '../../hooks/useUpdateSwapRawState'
import { useWholeTokenRoute } from '../../hooks/useWholeTokenRoute'
import { CrossChainUnlockScreen } from '../../pure/CrossChainUnlockScreen'
import { BottomBanners } from '../BottomBanners/BottomBanners.container'
import { SwapConfirmModal } from '../SwapConfirmModal'
import { SwapRateDetails } from '../SwapRateDetails'
import { ProQuoteFacts } from '../SwapRateDetails/ProQuoteFacts.container'
import { SwapQuotePanel } from '../SwapRateDetails/SwapQuotePanel.container'
import { TradeButtons } from '../TradeButtons'
import { Warnings } from '../Warnings'
import { WholeTokenReview } from '../WholeTokenRoute/WholeTokenReview.container'
import { WholeTokenRoute } from '../WholeTokenRoute/WholeTokenRoute.container'

export interface SwapWidgetProps {
  nativeSolana?: boolean
  standardUpdaters?: ReactNode
  headerContent?: ReactNode
  topContent?: ReactNode
  bottomContent?: ReactNode
  allowSwapSameToken?: boolean
  enableCctp?: boolean
}

const MeshBridge = lazy(() => import('modules/nativeSolana').then((module) => ({ default: module.MeshBridge })))

function SolanaRecovery({ enabled }: { enabled: boolean }): ReactNode {
  if (!enabled || readMesh() === null) return null
  return (
    <Suspense fallback={null}>
      <MeshBridge />
    </Suspense>
  )
}
const NativeSolanaWidget = lazy(() =>
  import('modules/nativeSolana').then((module) => ({ default: module.NativeSolanaWidget })),
)

export function SwapWidget({ nativeSolana, ...props }: SwapWidgetProps): ReactNode {
  return nativeSolana ? (
    <Suspense fallback={<p role="status">Loading swap…</p>}>
      <NativeSolanaWidget />
    </Suspense>
  ) : (
    <EvmAndBridgeSwapWidget {...props} />
  )
}

function EvmAndBridgeSwapWidget(props: SwapWidgetProps): ReactNode {
  const direct = useNearSwapEntry()
  const consentFlow = useTokenSelectorConsentFlow()
  return (
    <>
      {!direct.selection && props.standardUpdaters}
      {direct.selection ? (
        <Suspense fallback={<p role="status">Loading swap…</p>}>
          <NearDirectSwap initial={direct.selection} onExit={direct.exit} />
        </Suspense>
      ) : (
        <StandardSwapWidget
          {...props}
          sourceTokens={direct.tokenOptions}
          enterDirect={direct.enter}
          topContent={
            <>
              {props.topContent}
              {direct.tokenError && (
                <InlineBanner bannerType={StatusColorVariant.Alert}>
                  <span role="alert">Some networks could not load.</span>
                  <LinkStyledButton onClick={direct.retryTokens}>Retry loading assets</LinkStyledButton>
                </InlineBanner>
              )}
            </>
          }
        />
      )}
      {direct.selection && <SelectTokenWidget customFlows={consentFlow} />}
      {direct.showRecovery && (
        <Suspense fallback={null}>
          <NearSwapRecovery allowFunding={direct.enabled} />
        </Suspense>
      )}
    </>
  )
}

function isQuoteForPair(
  info: ReturnType<typeof useGetReceiveAmountInfo>,
  sell?: Currency | null,
  buy?: Currency | null,
): info is NonNullable<ReturnType<typeof useGetReceiveAmountInfo>> {
  return (
    !!info &&
    !!sell &&
    !!buy &&
    sell.chainId === buy.chainId &&
    getWrappedToken(info.beforeAllFees.sellAmount.currency).equals(getWrappedToken(sell)) &&
    info.beforeAllFees.buyAmount.currency.wrapped.equals(buy.wrapped)
  )
}

// TODO: Break down this large function into smaller functions
// eslint-disable-next-line max-lines-per-function
function StandardSwapWidget({
  headerContent,
  topContent,
  bottomContent,
  allowSwapSameToken,
  enableCctp,
  sourceTokens,
  enterDirect,
}: SwapWidgetProps & {
  sourceTokens?: TokenPickerOptions
  enterDirect(field: Field, currency: Currency | null): boolean
}): ReactNode {
  const direct = useWholeTokenRoute()
  const { showRecipient } = useSwapSettings()
  const deadlineState = useSwapDeadlineState()
  const recipientToggleState = useSwapRecipientToggleState()
  const hooksEnabledState = useHooksEnabledManager()
  const tradeQuote = useTradeQuote()
  const { isLoading: isRateLoading, bridgeQuote } = tradeQuote
  const hideQuoteAmount = useShouldHideTradeRateDetails()
  const priceImpact = useTradePriceImpact()
  const standardActions = useSwapWidgetActions()
  const widgetActions = {
    ...standardActions,
    onCurrencySelection: (field: Field, currency: Currency | null) => {
      if (currency && !enterDirect(field, currency)) standardActions.onCurrencySelection(field, currency)
    },
  }
  const receiveAmountInfo = useGetReceiveAmountInfo()
  const { token: intermediateBuyToken, toBeImported } = useTryFindToken(getBridgeIntermediateTokenAddress(bridgeQuote))
  const [{ wrap: nativeWrapAmount, approval: nativeApprovalAmount }, setNativeFunding] = useState<{
    wrap: CurrencyAmount<Currency> | null
    approval: CurrencyAmount<Currency> | undefined
  }>({ wrap: null, approval: undefined })
  const [showAddIntermediateTokenModal, setShowAddIntermediateTokenModal] = useState(false)

  const dismissNativeWrapModal = useCallback(() => setNativeFunding({ wrap: null, approval: undefined }), [])

  const updateSwapState = useUpdateSwapRawState()

  const {
    inputCurrency,
    outputCurrency,
    inputCurrencyAmount,
    outputCurrencyAmount,
    inputCurrencyBalance,
    outputCurrencyBalance,
    inputCurrencyFiatAmount,
    outputCurrencyFiatAmount,
    recipient,
    recipientAddress,
    orderKind,
    isUnlocked,
  } = useSwapDerivedState()
  const bridgeSelection = {
    enabled: !!enableCctp,
    input: inputCurrency,
    output: outputCurrency,
    amount: inputCurrencyAmount,
    recipient,
    recipientAddress,
    orderKind,
  }
  const cctp = useCctpSwapRoute(bridgeSelection)
  const paxosPath = usePaxosPathSwapRoute(bridgeSelection)
  const tenet = useTenetRoute(bridgeSelection)
  const walletBridge = [cctp, paxosPath, tenet].find((route) => route.active)
  const doTrade = useHandleSwap({ deadline: deadlineState[0] }, widgetActions)
  const nativeFundingAmount = useSwapFundingAmount(true)
  const signedFundingAmount = useSwapFundingAmount()
  const showNativeWrapModal = !!nativeWrapAmount
  const wrapCallback = useWrapNativeFlow(nativeWrapAmount)
  const hasEnoughWrappedBalanceForSwap = useHasEnoughWrappedBalanceForSwap(nativeWrapAmount ?? signedFundingAmount)
  const openNativeWrapModal = useCallback(() => {
    if (signedFundingAmount && nativeFundingAmount)
      setNativeFunding({
        wrap: hasEnoughWrappedBalanceForSwap ? signedFundingAmount : nativeFundingAmount,
        approval: nativeFundingAmount,
      })
  }, [hasEnoughWrappedBalanceForSwap, signedFundingAmount, nativeFundingAmount])
  const isSmartContractWallet = useIsSmartContractWallet()
  const { account } = useWalletInfo()
  const isEagerConnectInProgress = useIsEagerConnectInProgress()
  const [isHydrated, setIsHydrated] = useState(false)
  const handleUnlock = useCallback(() => updateSwapState({ isUnlocked: true }), [updateSwapState])
  const isPrimaryValidationPassed = useIsTradeFormValidationPassed()

  useEffect(() => {
    // Hydration guard: defer lock-screen until persisted state (isUnlocked) loads to prevent initial flash.
    setIsHydrated(true)
  }, [])

  useEffect(() => {
    // Exact-output editing is for same-chain swaps; native bridges remain SELL-only.
    if (
      inputCurrency &&
      outputCurrency &&
      inputCurrency.chainId !== outputCurrency.chainId &&
      (getIsNativeToken(inputCurrency) || cctp.arcPair) &&
      !isSmartContractWallet &&
      orderKind === OrderKind.BUY
    )
      updateSwapState({ orderKind: OrderKind.SELL, inputCurrencyAmount: null, outputCurrencyAmount: null })
  }, [inputCurrency, outputCurrency, isSmartContractWallet, orderKind, updateSwapState, cctp.arcPair])

  const isSellTrade = isSellOrder(orderKind)
  const visibleQuote = currentQuoteResponse(
    tradeQuote,
    hideQuoteAmount,
    inputCurrency,
    outputCurrency,
    inputCurrencyAmount,
    outputCurrencyAmount,
    orderKind,
  )

  const ethFlowProps: EthFlowProps = useSafeMemoObject({
    nativeInput: nativeWrapAmount || undefined,
    approvalInput: nativeApprovalAmount,
    onDismiss: dismissNativeWrapModal,
    wrapCallback,
    directSwapCallback: doTrade.callback,
    hasEnoughWrappedBalanceForSwap,
  })

  const inputCurrencyInfo: CurrencyInfo = {
    label: isSellTrade && outputCurrency?.decimals === 0 ? t`Spend up to` : undefined,
    field: Field.INPUT,
    currency: inputCurrency,
    amount: inputCurrencyAmount,
    isIndependent: isSellTrade,
    balance: inputCurrencyBalance,
    fiatAmount: inputCurrencyFiatAmount,
    receiveAmountInfo: !isSellTrade ? receiveAmountInfo : null,
  }

  const outputCurrencyInfo: CurrencyInfo = walletBridge
    ? {
        field: Field.OUTPUT,
        currency: outputCurrency,
        amount: walletBridge.output,
        isIndependent: false,
        balance: outputCurrencyBalance,
        fiatAmount: null,
        receiveAmountInfo: null,
      }
    : {
        field: Field.OUTPUT,
        currency: outputCurrency,
        amount: direct.quote ? direct.output : outputCurrencyAmount,
        isIndependent: !isSellTrade,
        balance: outputCurrencyBalance,
        fiatAmount: direct.quote ? direct.fiat : outputCurrencyFiatAmount,
        receiveAmountInfo: !direct.quote && isSellTrade ? receiveAmountInfo : null,
      }

  const previewInput = isSellTrade
    ? (receiveAmountInfo?.amountsToSign.sellAmount ?? inputCurrencyAmount)
    : inputCurrencyAmount
  const { value: previewFiat } = useUsdAmount(previewInput)
  const inputCurrencyPreviewInfo = {
    amount: previewInput,
    fiatAmount: previewFiat,
    balance: inputCurrencyBalance,
    label: isSellTrade ? t`Sell amount` : t`Expected sell amount`,
  }

  const outputCurrencyPreviewInfo = {
    amount: outputCurrencyAmount,
    fiatAmount: outputCurrencyFiatAmount,
    balance: outputCurrencyBalance,
    label: isSellTrade ? t`Receive (before fees)` : t`Buy exactly`,
  }

  const rateInfoParams = useRateInfoParams(inputCurrencyAmount, outputCurrencyAmount)

  const buyingFiatAmount = useMemo(
    () => (isSellTrade ? outputCurrencyInfo.fiatAmount : inputCurrencyInfo.fiatAmount),
    [isSellTrade, outputCurrencyInfo.fiatAmount, inputCurrencyInfo.fiatAmount],
  )

  const handleImport = useCallback(() => {
    setShowAddIntermediateTokenModal(false)
  }, [])

  const handleCloseImportModal = useCallback(() => {
    setShowAddIntermediateTokenModal(false)
  }, [])

  const enablePartialApprovalState = useSwapPartialApprovalToggleState()

  const isConnected = Boolean(account)
  const isNetworkUnsupported = useIsProviderNetworkUnsupported()
  const isNetworkDeprecated = useIsProviderNetworkDeprecated()

  // Ophis: suppress the upstream CoW cross-chain unlock-promo
  // ("Cross-chain swaps are here / Mooove between any chain..."). It's
  // CoW-marketing copy that doesn't belong on Ophis. Tracked in
  // apps/frontend/.ophis-divergences.md.
  const shouldShowLockScreen = false
  void [
    isHydrated,
    isUnlocked,
    isNetworkUnsupported,
    isNetworkDeprecated,
    isConnected,
    isSmartContractWallet,
    isEagerConnectInProgress,
  ]

  const slots: TradeWidgetSlots = {
    currencyFields: AssetSwapFields,
    headerContent,
    topContent: (
      <>
        {topContent}
        <CctpSwapRecovery route={cctp} />
        <PaxosPathSwapRecovery route={paxosPath} />
        <TenetRecovery route={tenet} />
        <SolanaRecovery enabled={tenet.showMeshRecovery} />
      </>
    ),
    lockScreen: shouldShowLockScreen ? <CrossChainUnlockScreen handleUnlock={handleUnlock} /> : undefined,
    settingsWidget: (
      <SettingsTab
        recipientToggleState={recipientToggleState}
        hooksEnabledState={hooksEnabledState}
        deadlineState={deadlineState}
        enablePartialApprovalState={enablePartialApprovalState}
      />
    ),
    bottomContent: useCallback(
      (tradeWarnings: ReactNode | null) => {
        if (cctp.active)
          return (
            <CctpSwapDetails
              route={cctp}
              source={inputCurrency?.chainId}
              destination={outputCurrency?.chainId}
              amount={inputCurrencyAmount?.toExact()}
            />
          )
        if (tenet.mesh)
          return (
            <Suspense fallback={null}>
              <MeshBridge
                route={{
                  chain: tenet.mesh,
                  fromSolana: false,
                  amount: inputCurrencyAmount?.toExact(),
                  onReceive: tenet.onReceive,
                  decline: tenet.decline,
                }}
              />
            </Suspense>
          )
        if (tenet.active) return <TenetDetails route={tenet} />
        if (paxosPath.active)
          return (
            <PaxosPathSwapDetails
              route={paxosPath}
              source={inputCurrency?.chainId}
              destination={outputCurrency?.chainId}
              amount={inputCurrencyAmount ? BigInt(inputCurrencyAmount.quotient.toString()) : undefined}
            />
          )
        if (direct.loading) return <p role="status">{t`Comparing swap routes…`}</p>
        if (direct.quote)
          return (
            <>
              {bottomContent}
              <WholeTokenRoute
                refresh={direct.refresh}
                funding={direct.funding}
                quote={direct.quote}
                requestKey={direct.requestKey}
                reviewed={direct.reviewed}
                review={direct.review}
              />
            </>
          )
        return (
          <>
            {bottomContent}
            {direct.comparisonFailed && (
              <InlineBanner bannerType={StatusColorVariant.Alert}>
                {t`Some swap routes could not be checked. A better quote may be available.`}{' '}
                <LinkStyledButton onClick={() => void direct.refresh()}>{t`Retry comparison`}</LinkStyledButton>
              </InlineBanner>
            )}
            <SwapQuotePanel
              sell={inputCurrency}
              buy={outputCurrency}
              quote={visibleQuote}
              metrics={
                visibleQuote &&
                isQuoteForPair(receiveAmountInfo, inputCurrency, outputCurrency) && (
                  <ProQuoteFacts info={receiveAmountInfo} impact={priceImpact} />
                )
              }
            >
              {(feeAccordion) =>
                !hideQuoteAmount && (
                  <SwapRateDetails
                    rateInfoParams={rateInfoParams}
                    deadline={deadlineState[0]}
                    feeAccordion={feeAccordion}
                  />
                )
              }
            </SwapQuotePanel>
            {isPrimaryValidationPassed && <TradeApproveWithAffectedOrderList />}
            <Warnings buyingFiatAmount={buyingFiatAmount} hideQuoteAmount={hideQuoteAmount} />
            {tradeWarnings}
            <TradeButtons
              isTradeContextReady={doTrade.contextIsReady && !!nativeFundingAmount}
              openNativeWrapModal={openNativeWrapModal}
              hasEnoughWrappedBalanceForSwap={hasEnoughWrappedBalanceForSwap}
              tokenToBeImported={toBeImported}
              intermediateBuyToken={intermediateBuyToken}
              setShowAddIntermediateTokenModal={setShowAddIntermediateTokenModal}
            />
          </>
        )
      },
      [
        direct,
        cctp,
        paxosPath,
        tenet,
        inputCurrency,
        outputCurrency,
        inputCurrencyAmount,
        bottomContent,
        rateInfoParams,
        deadlineState,
        buyingFiatAmount,
        doTrade.contextIsReady,
        nativeFundingAmount,
        openNativeWrapModal,
        hasEnoughWrappedBalanceForSwap,
        toBeImported,
        intermediateBuyToken,
        isPrimaryValidationPassed,
        receiveAmountInfo,
        visibleQuote,
        priceImpact,
        hideQuoteAmount,
      ],
    ),
  }

  const params = {
    inputTokenOptions: sourceTokens,
    compactView: true,
    enableSmartSlippage: true,
    disableQuotePolling: direct.reviewed,
    disableTradeNotifications: direct.loading || !!direct.quote,
    isPriceStatic: !!direct.quote,
    disablePriceImpact: !!direct.quote,
    hideTradeWarnings: !!direct.quote,
    isMarketOrderWidget: true,
    allowSwapSameToken,
    recipient,
    showRecipient,
    isTradePriceUpdating: isRateLoading,
    ...cctp.params,
    ...paxosPath.params,
    ...tenet.params,
    connectedRecipient: !!tenet.mesh,
    priceImpact,
  }

  const genericModal = useMemo(
    () =>
      direct.reviewed && direct.quote ? (
        <WholeTokenReview
          quote={direct.quote}
          funding={direct.funding}
          requestKey={direct.requestKey}
          reviewed
          review={direct.review}
          refresh={direct.refresh}
        />
      ) : (
        showNativeWrapModal && <EthFlowModal {...ethFlowProps} />
      ),
    [direct, showNativeWrapModal, ethFlowProps],
  )

  return (
    <Container>
      {showAddIntermediateTokenModal ? (
        <AddIntermediateTokenModal
          onDismiss={handleCloseImportModal}
          onBack={handleCloseImportModal}
          onImport={handleImport}
        />
      ) : (
        <TradeWidget
          slots={slots}
          actions={widgetActions}
          params={params}
          inputCurrencyInfo={inputCurrencyInfo}
          outputCurrencyInfo={outputCurrencyInfo}
          confirmModal={
            <SwapConfirmModal
              doTrade={doTrade.callback}
              recipient={recipient}
              recipientAddress={recipientAddress}
              priceImpact={priceImpact}
              inputCurrencyInfo={inputCurrencyPreviewInfo}
              outputCurrencyInfo={outputCurrencyPreviewInfo}
            />
          }
          genericModal={genericModal}
        />
      )}
      <BottomBanners />
    </Container>
  )
}
