import { ComponentType, ReactNode } from 'react'

import { PriceImpact } from 'legacy/hooks/usePriceImpact'

import { TokenPickerOptions } from 'modules/tokensList'

import { CurrencyInputPanelProps } from 'common/pure/CurrencyInputPanel'
import { CurrencyInfo } from 'common/pure/CurrencyInputPanel/types'

export interface TradeWidgetActions {
  onCurrencySelection: CurrencyInputPanelProps['onCurrencySelection']
  onUserInput: CurrencyInputPanelProps['onUserInput']
  onChangeRecipient: (recipient: string | null) => void

  /** False means the reverse route was rejected; legacy handlers return void. */
  onSwitchTokens(): boolean | void
}

export interface TradeWidgetParams {
  connectedRecipient?: boolean
  externalFunding?: boolean
  canReverseExternal?: boolean
  inputTokenOptions?: TokenPickerOptions
  outputTokenOptions?: TokenPickerOptions
  recipient?: string | null
  compactView: boolean
  showRecipient: boolean
  isTradePriceUpdating: boolean
  priceImpact: PriceImpact
  disableTradeNotifications?: boolean
  disableQuotePolling?: boolean
  disableNativeSelling?: boolean
  disablePriceImpact?: boolean
  disableSuggestedSlippageApi?: boolean
  hideTradeWarnings?: boolean
  enableSmartSlippage?: boolean
  isMarketOrderWidget?: boolean
  displayTokenName?: boolean
  displayChainName?: boolean
  inputsDisabled?: boolean
  disableTokenSwitch?: boolean
  isPriceStatic?: boolean
  allowSwapSameToken?: boolean
  customSelectTokenButton?: ReactNode
}

export interface TradeWidgetCurrencyFieldsProps {
  input: ReactNode
  output: ReactNode
  reverse: { onClick: () => boolean | void; disabled: boolean; loading: boolean }
}

export interface TradeWidgetSlots {
  /** A consumer can supply paired fields that host their token picker inline. */
  currencyFields?: ComponentType<TradeWidgetCurrencyFieldsProps>
  headerContent?: ReactNode
  settingsWidget: ReactNode
  lockScreen?: ReactNode
  topContent?: ReactNode
  middleContent?: ReactNode
  recipientField?: ReactNode
  bottomContent?(warnings: ReactNode | null): ReactNode
  outerContent?: ReactNode
  updaters?: ReactNode
  selectTokenWidget?: ReactNode
}

export interface TradeWidgetProps {
  id?: string
  slots: TradeWidgetSlots
  inputCurrencyInfo: CurrencyInfo
  outputCurrencyInfo: CurrencyInfo
  actions: TradeWidgetActions
  params: TradeWidgetParams
  disableOutput?: boolean
  confirmModal?: ReactNode
  genericModal?: ReactNode
}
