import { lazy, ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react'

import { HYPEREVM_CHAIN_ID, HYPEREVM_LOCAL, isHyperEvmCurrency } from '@cowprotocol/common-const'
import { getCurrencyAddress, getIsNativeToken, getWrappedToken, isSellOrder } from '@cowprotocol/common-utils'
import { AdditionalTargetChainId, OrderKind } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { useTryFindToken } from '@cowprotocol/tokens'
import { InlineBanner, StatusColorVariant, LinkStyledButton } from '@cowprotocol/ui'
import { useIsEagerConnectInProgress, useIsSmartContractWallet, useWalletInfo } from '@cowprotocol/wallet'
import { TradeType as WidgetTradeType } from '@cowprotocol/widget-lib'

import { t } from '@lingui/core/macro'
import { AssetSwapFields } from 'ophis/components/AssetSwap/AssetSwapFields'
import { useParams } from 'react-router'
import { BitcoinPreview } from 'tradingSdk/bitcoinQuoteIssue'

import { Field } from 'legacy/state/types'
import { useHooksEnabledManager } from 'legacy/state/user/hooks'

import { type BitcoinSelection, useBitcoinRoute } from 'modules/bitcoinSwap'
import { type BridgeSelection, CctpSwapDetails, CctpSwapRecovery, useCctpSwapRoute } from 'modules/cctp'
import { TradeApproveWithAffectedOrderList } from 'modules/erc20Approve'
import { EthFlowModal, EthFlowProps } from 'modules/ethFlow'
import { useInjectedWidgetDeadline } from 'modules/injectedWidget'
import { NearDirectSwap, NearSwapRecovery, useNearSwapEntry } from 'modules/nearDirect'
import { PaxosPathSwapDetails, PaxosPathSwapRecovery, usePaxosPathSwapRoute } from 'modules/paxosPath'
import { useTokenSelectorConsentFlow } from 'modules/rwa'
import { readMesh, TenetDetails, TenetRecovery, useTenetRoute } from 'modules/tenet'
import { AddIntermediateTokenModal, SelectTokenWidget, TokenPickerOptions } from 'modules/tokensList'
import {
  getOrderTypeReceiveAmounts,
  TradeWidget,
  TradeWidgetSlots,
  useGetReceiveAmountInfo,
  useSwapFundingAmount,
  useTradePriceImpact,
  useWrapNativeFlow,
} from 'modules/trade'
import { useHandleSwap } from 'modules/tradeFlow'
import { useIsTradeFormValidationPassed, useShouldHideTradeRateDetails } from 'modules/tradeFormValidation'
import { currentQuoteResponse, isBlockingQuoteLoad, isQuoteExpired, useTradeQuote } from 'modules/tradeQuote'
import { SettingsTab } from 'modules/tradeWidgetAddons'
import { useUsdAmount } from 'modules/usdAmount'
import { WaitAndSaveControl } from 'modules/waitAndSave'

import { useDirectSwapRoutes } from 'common/hooks/useDirectSwapRoutes'
import { useIsProviderNetworkDeprecated } from 'common/hooks/useIsProviderNetworkDeprecated'
import { useIsProviderNetworkUnsupported } from 'common/hooks/useIsProviderNetworkUnsupported'
import { useRateInfoParams } from 'common/hooks/useRateInfoParams'
import { useSafeMemoObject } from 'common/hooks/useSafeMemo'
import { CurrencyInfo } from 'common/pure/CurrencyInputPanel/types'
import { ReceiveAmountRow } from 'common/pure/ReceiveAmount'
import { BitcoinNetworkContext, isNativeBitcoin, type BitcoinNetwork } from 'common/state/bitcoinNetwork'
import { getBridgeIntermediateTokenAddress } from 'common/utils/getBridgeIntermediateTokenAddress'

import { Container } from './styled'
import { useBridgePreview } from './useBridgePreview'
import { type BridgePreview, WalletBridgeQuote } from './WalletBridgeQuote.container'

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

const LocalQuote = HYPEREVM_LOCAL
  ? lazy(() => import('./LocalQuote.container').then((module) => ({ default: module.LocalQuote })))
  : null

export function SwapWidget({ nativeSolana, ...props }: SwapWidgetProps): ReactNode {
  const { chainId } = useParams()
  if (LocalQuote && Number(chainId) === HYPEREVM_CHAIN_ID) {
    return (
      <Suspense fallback={null}>
        <LocalQuote headerContent={props.headerContent} />
      </Suspense>
    )
  }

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
  const [selectedNetwork, setNetwork] = useState<BitcoinNetwork>('Bitcoin')
  const network = useMemo(() => [selectedNetwork, setNetwork] as const, [selectedNetwork])
  const directRoutes = useDirectSwapRoutes()
  const consentFlow = useTokenSelectorConsentFlow()
  return (
    <BitcoinNetworkContext.Provider value={directRoutes ? network : null}>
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
    </BitcoinNetworkContext.Provider>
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

function getPreviewInput(
  sell: boolean,
  info: ReturnType<typeof useGetReceiveAmountInfo>,
  input: CurrencyInfo['amount'],
): CurrencyInfo['amount'] {
  return sell ? (info?.amountsToSign.sellAmount ?? input) : input
}

function bitcoinSource(output: Currency | null | undefined, options?: TokenPickerOptions): Currency | undefined {
  return isNativeBitcoin(output) ? options?.tokens.find(isNativeBitcoin) : undefined
}

function currentBridgePayout(
  state: ReturnType<typeof useTradeQuote>,
  info: ReturnType<typeof useGetReceiveAmountInfo>,
  amount: CurrencyInfo['amount'],
  output: CurrencyInfo['currency'],
): Pick<BitcoinSelection, 'alternative' | 'alternativeProvider' | 'seconds' | 'bridgeFee'> {
  if (
    !info?.isSell ||
    !info.costs.bridgeFee ||
    !state.bridgeQuote ||
    output?.chainId !== AdditionalTargetChainId.BITCOIN
  )
    return {}
  if (state.hasParamsChanged || state.error || isQuoteExpired(state) !== false) return {}
  if (!amount || !info.beforeAllFees.sellAmount.currency.equals(amount.currency)) return {}
  if (state.quote?.quoteResults.tradeParameters.amount !== amount.quotient.toString()) return {}
  const { amountAfterFees } = getOrderTypeReceiveAmounts(info)
  if (!amountAfterFees.currency.equals(output)) return {}
  return {
    alternative: amountAfterFees,
    alternativeProvider: state.bridgeQuote.providerInfo.name,
    seconds: state.bridgeQuote.expectedFillTimeSeconds,
    bridgeFee: info.costs.bridgeFee.amountInDestinationCurrency,
  }
}

function bridgeReceiveInfo(
  output: BridgePreview['output'],
  cctpActive: boolean,
  tenet: ReturnType<typeof useTenetRoute>,
): { tooltip: string; receiveAmountFooter: ReactNode } {
  const tooltip =
    tenet.active && tenet.pair
      ? t`The bridge fee and network gas are paid separately in the source network’s native token.`
      : t`Estimated amount after bridge fees. Your wallet pays network gas separately.`
  return {
    tooltip,
    receiveAmountFooter: (cctpActive || tenet.active) && output && (
      <ReceiveAmountRow amount={output} isSell>
        {tooltip}
      </ReceiveAmountRow>
    ),
  }
}

function currencyKey(currency: Currency | null | undefined): string | undefined {
  return currency ? `${currency.chainId}:${getCurrencyAddress(currency)}` : undefined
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
  const { bridgeQuote } = tradeQuote
  const hideQuoteAmount = useShouldHideTradeRateDetails()
  const priceImpact = useTradePriceImpact()
  const standardActions = useSwapWidgetActions()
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
  const reverseSource = bitcoinSource(outputCurrency, sourceTokens)
  const widgetActions = {
    ...standardActions,
    onSwitchTokens: () => (reverseSource ? enterDirect(Field.INPUT, reverseSource) : standardActions.onSwitchTokens()),
    onCurrencySelection: (field: Field, currency: Currency | null) => {
      if (currency && !enterDirect(field, currency)) standardActions.onCurrencySelection(field, currency)
    },
  }
  const [otherRoutes, setOtherRoutes] = useState(false)
  const sellKey = currencyKey(inputCurrency)
  const buyKey = currencyKey(outputCurrency)
  useEffect(() => setOtherRoutes(false), [sellKey, buyKey])
  const bridgeSelection = useSafeMemoObject({
    enabled: !otherRoutes && !!enableCctp,
    fixedDeadline: useInjectedWidgetDeadline(WidgetTradeType.SWAP) !== undefined,
    input: inputCurrency,
    output: outputCurrency,
    amount: inputCurrencyAmount,
    recipient,
    recipientAddress,
    orderKind,
  })
  const cctp = useCctpSwapRoute(bridgeSelection)
  const paxosPath = usePaxosPathSwapRoute(bridgeSelection)
  const tenet = useTenetRoute(bridgeSelection)
  const walletBridge = [cctp, paxosPath, tenet].find((route) => route.active)
  const preview = useBridgePreview(bridgeSelection, tenet, cctp, walletBridge)
  const bitcoin = useBitcoinRoute({
    ...bridgeSelection,
    balance: inputCurrencyBalance,
    disabled: !isSellOrder(orderKind),
    comparing: tradeQuote.isLoading,
    ...BitcoinPreview.details(tradeQuote.error),
    preview: BitcoinPreview.payout(tradeQuote.error, inputCurrencyAmount, outputCurrency, recipient, orderKind),
    ...currentBridgePayout(tradeQuote, receiveAmountInfo, inputCurrencyAmount, outputCurrency),
  })
  const bridgeOutput = bitcoin.output ?? preview.output
  const { value: bridgeFiat } = useUsdAmount(bridgeOutput)
  const { tooltip: bridgeTooltip, receiveAmountFooter } = bridgeReceiveInfo(preview.output, cctp.active, tenet)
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
  const isEagerConnectInProgress = useIsEagerConnectInProgress()
  const isPrimaryValidationPassed = useIsTradeFormValidationPassed()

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
    label: bitcoin.recipientField || (isSellTrade && outputCurrency?.decimals === 0) ? t`Spend up to` : undefined,
    field: Field.INPUT,
    currency: inputCurrency,
    amount: inputCurrencyAmount,
    isIndependent: isSellTrade,
    balance: inputCurrencyBalance,
    fiatAmount: inputCurrencyFiatAmount,
    receiveAmountInfo: !isSellTrade ? receiveAmountInfo : null,
  }

  const outputCurrencyInfo: CurrencyInfo =
    walletBridge || bitcoin.active
      ? {
          field: Field.OUTPUT,
          currency: outputCurrency,
          amount: bridgeOutput,
          label: bitcoin.label,
          quoteSource: bitcoin.quoteSource,
          // Preserve the full satoshi amount of the static payout in the read-only field.
          isIndependent: bitcoin.active,
          balance: outputCurrencyBalance,
          fiatAmount: bridgeFiat,
          receiveAmountInfo: null,
          receiveAmountFooter,
        }
      : {
          field: Field.OUTPUT,
          currency: outputCurrency,
          amount: direct.quote ? direct.output : outputCurrencyAmount,
          quoteSource: bitcoin.quoteSource,
          isIndependent: !isSellTrade,
          balance: outputCurrencyBalance,
          fiatAmount: direct.quote ? direct.fiat : outputCurrencyFiatAmount,
          receiveAmountInfo: !direct.quote && isSellTrade ? receiveAmountInfo : null,
        }

  const previewInput = getPreviewInput(isSellTrade, receiveAmountInfo, inputCurrencyAmount)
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

  const rateInfoParams = useRateInfoParams(inputCurrencyAmount, outputCurrencyInfo.amount)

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

  const isNetworkUnsupported = useIsProviderNetworkUnsupported()
  const isNetworkDeprecated = useIsProviderNetworkDeprecated()

  // Ophis: suppress the upstream CoW cross-chain unlock-promo
  // ("Cross-chain swaps are here / Mooove between any chain..."). It's
  // CoW-marketing copy that doesn't belong on Ophis. Tracked in
  // apps/frontend/.ophis-divergences.md.
  void [isUnlocked, isNetworkUnsupported, isNetworkDeprecated, isSmartContractWallet, isEagerConnectInProgress]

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
    recipientField: bitcoin.recipientField,
    lockScreen: undefined,
    settingsWidget: (
      <SettingsTab
        onManageBitcoin={bitcoin.manage}
        recipientToggleState={recipientToggleState}
        hooksEnabledState={hooksEnabledState}
        deadlineState={deadlineState}
        enablePartialApprovalState={enablePartialApprovalState}
      />
    ),
    bottomContent: useCallback(
      (tradeWarnings: ReactNode | null) => {
        if (cctp.active || tenet.active)
          return (
            <BridgeReview
              selection={bridgeSelection}
              preview={{ ...preview, usdValue: bridgeFiat, rateInfoParams, tooltip: bridgeTooltip }}
              tenet={tenet}
              cctp={cctp}
              balance={inputCurrencyBalance}
              onCompare={() => setOtherRoutes(true)}
            />
          )
        if (paxosPath.active)
          return (
            <PaxosPathSwapDetails
              route={paxosPath}
              source={inputCurrency?.chainId}
              destination={outputCurrency?.chainId}
              amount={inputCurrencyAmount ? BigInt(inputCurrencyAmount.quotient.toString()) : undefined}
            />
          )
        if (bitcoin.active) {
          return (
            <>
              {bottomContent}
              {bitcoin.panel}
              {bitcoin.action}
            </>
          )
        }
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
              provider={bitcoin.provider}
              routeChoice={
                bitcoin.routes ??
                (otherRoutes && (
                  <LinkStyledButton onClick={() => setOtherRoutes(false)}>{t`Back to direct bridge`}</LinkStyledButton>
                ))
              }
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
            <WaitAndSaveControl />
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
        bitcoin,
        otherRoutes,
        preview,
        bridgeFiat,
        bridgeTooltip,
        bridgeSelection,
        inputCurrencyBalance,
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
    canReverseExternal: !!reverseSource,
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
    isTradePriceUpdating: isBlockingQuoteLoad(tradeQuote),
    ...cctp.params,
    ...paxosPath.params,
    ...tenet.params,
    connectedRecipient: !!tenet.mesh,
    priceImpact,
    ...bitcoin.params,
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
          disableOutput={isHyperEvmCurrency(inputCurrency)}
          slots={slots}
          actions={widgetActions}
          params={params}
          inputCurrencyInfo={inputCurrencyInfo}
          outputCurrencyInfo={outputCurrencyInfo}
          confirmModal={
            <SwapConfirmModal
              waitTiming={doTrade.waitTiming}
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
      {bitcoin.modal}
      <BottomBanners />
    </Container>
  )
}

function BridgeReview({
  selection: bridgeSelection,
  preview,
  cctp,
  tenet,
  balance: inputCurrencyBalance,
  onCompare,
}: {
  selection: BridgeSelection
  preview: BridgePreview
  cctp: ReturnType<typeof useCctpSwapRoute>
  tenet: ReturnType<typeof useTenetRoute>
  balance: CurrencyInfo['balance']
  onCompare(): void
}): ReactNode {
  const { account } = useWalletInfo()
  const { input: inputCurrency, output: outputCurrency, amount: inputCurrencyAmount } = bridgeSelection
  const source = inputCurrency?.chainId
  const destination = outputCurrency?.chainId
  const amount = inputCurrencyAmount?.toExact()
  const { flow, asset } = cctp
  const pending = cctp.active
    ? [flow.transfer, flow.recoveryError, cctp.btc.pending].some(Boolean)
    : tenet.mesh
      ? readMesh() !== null
      : !!(tenet.saved || tenet.storageError)
  const loadCircle = (): void => {
    if (source && destination && amount && asset && !cctp.conversion && cctp.circle)
      void flow.loadQuote(source, destination, amount, asset)
  }
  return (
    <WalletBridgeQuote
      key={JSON.stringify([source, destination, account, amount, asset, tenet.pair])}
      selection={bridgeSelection}
      preview={preview}
      provider={cctp.active ? (cctp.outbound?.provider ?? 'Circle CCTP') : 'TENET'}
      pending={pending}
      insufficient={
        !!inputCurrencyBalance && !!inputCurrencyAmount && inputCurrencyBalance.lessThan(inputCurrencyAmount)
      }
      busy={!!(cctp.active ? flow.busy : tenet.busy)}
      onCompare={!cctp.arcPair && !tenet.mesh ? onCompare : undefined}
      onReview={cctp.active ? loadCircle : tenet.mesh ? undefined : tenet.load}
    >
      {cctp.active ? (
        <CctpSwapDetails route={cctp} source={source} destination={destination} amount={amount} />
      ) : tenet.mesh ? (
        <Suspense fallback={null}>
          <MeshBridge
            route={{
              chain: tenet.mesh,
              fromSolana: false,
              amount,
              onReceive: tenet.onReceive,
              onBusy: tenet.onBusy,
              decline: tenet.decline,
            }}
          />
        </Suspense>
      ) : (
        <TenetDetails route={tenet} />
      )}
    </WalletBridgeQuote>
  )
}
