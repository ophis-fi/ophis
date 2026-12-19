import { JSX, useContext, useEffect } from 'react'

import { SwapChartContext } from 'ophis/mobile/swapQuotePanel.context'

import { useTokenSelectorConsentFlow } from 'modules/rwa'
import { SelectTokenWidget, useSelectTokenWidgetState } from 'modules/tokensList'
import { useSetShouldUseAutoSlippage } from 'modules/tradeSlippage'

import { isAssetSwapLayout } from './assetSwapLayout.utils'
import * as styledEl from './styled'
import { TradeWidgetForm } from './TradeWidgetForm'
import { TradeWidgetModals } from './TradeWidgetModals'
import { TradeWidgetUpdaters } from './TradeWidgetUpdaters'
import { TradeWidgetProps } from './types'

import { useIsTokenSelectWide } from '../../hooks/useIsTokenSelectWide'

export function TradeWidget(props: TradeWidgetProps): JSX.Element {
  const { id, slots, params, confirmModal, genericModal } = props
  const renderChart = useContext(SwapChartContext)
  const {
    disableQuotePolling = false,
    disableNativeSelling = false,
    disableSuggestedSlippageApi = false,
    allowSwapSameToken = false,
    enableSmartSlippage,
  } = params
  const { open: isTokenSelectOpen } = useSelectTokenWidgetState()
  const isTokenSelectWide = useIsTokenSelectWide()

  const consentFlow = useTokenSelectorConsentFlow()
  const selectTokenWidgetNode = slots.selectTokenWidget ?? <SelectTokenWidget customFlows={consentFlow} />

  const setShouldUseAutoSlippage = useSetShouldUseAutoSlippage()

  useEffect(() => {
    setShouldUseAutoSlippage(enableSmartSlippage ?? false)
  }, [enableSmartSlippage, setShouldUseAutoSlippage])

  const modals = (
    <TradeWidgetModals
      confirmModal={confirmModal}
      genericModal={genericModal}
      renderFallback={() => <TradeWidgetForm {...props} />}
    />
  )

  return (
    <>
      {renderChart?.(props.inputCurrencyInfo.currency, props.outputCurrencyInfo.currency)}
      <styledEl.Container
        id={id}
        isTokenSelectOpen={isTokenSelectOpen && !isAssetSwapLayout(params, slots)}
        isTokenSelectWide={isTokenSelectWide}
      >
        {!params.externalFunding && (
          <TradeWidgetUpdaters
            disableTradeNotifications={params.disableTradeNotifications}
            allowSwapSameToken={allowSwapSameToken}
            disableQuotePolling={disableQuotePolling || isTokenSelectOpen}
            disableNativeSelling={disableNativeSelling}
            disableSuggestedSlippageApi={disableSuggestedSlippageApi}
            verifySwapQuote={params.isMarketOrderWidget}
            onChangeRecipient={props.actions.onChangeRecipient}
          >
            {slots.updaters}
          </TradeWidgetUpdaters>
        )}

        {params.externalFunding ? <TradeWidgetForm {...props} /> : modals}
      </styledEl.Container>

      {selectTokenWidgetNode}
    </>
  )
}
