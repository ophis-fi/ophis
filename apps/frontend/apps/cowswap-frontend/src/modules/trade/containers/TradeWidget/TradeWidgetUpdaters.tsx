import { JSX, ReactNode } from 'react'

import { useTradeApproveState } from 'modules/erc20Approve'
import { TradeFormValidationUpdater } from 'modules/tradeFormValidation'
import { TradeQuoteUpdater } from 'modules/tradeQuote'

import { useIsQuoteUpdatePossible } from '../../hooks/useIsQuoteUpdatePossible'
import { useResetRecipient } from '../../hooks/useResetRecipient'
import { useTradeConfirmState } from '../../hooks/useTradeConfirmState'
import { CommonTradeUpdater } from '../../updaters/CommonTradeUpdater'
import { DisableNativeTokenSellingUpdater } from '../../updaters/DisableNativeTokenSellingUpdater'
import { ForbidSwapSameTokenUpdater } from '../../updaters/ForbidSwapSameTokenUpdater'
import { PriceImpactUpdater } from '../../updaters/PriceImpactUpdater'
import { RecipientAddressUpdater } from '../../updaters/RecipientAddressUpdater'

interface TradeWidgetUpdatersProps {
  disableTradeNotifications?: boolean
  disableQuotePolling: boolean
  disableNativeSelling: boolean
  enableSmartSlippage?: boolean
  disableSuggestedSlippageApi?: boolean
  verifySwapQuote?: boolean
  allowSwapSameToken: boolean
  children: ReactNode
  onChangeRecipient: (recipient: string | null) => void
}

export function TradeWidgetUpdaters({
  disableTradeNotifications = false,
  disableQuotePolling,
  disableNativeSelling,
  disableSuggestedSlippageApi,
  verifySwapQuote,
  onChangeRecipient,
  allowSwapSameToken,
  children,
}: TradeWidgetUpdatersProps): JSX.Element {
  const { isOpen: isConfirmOpen } = useTradeConfirmState()
  const { approveInProgress } = useTradeApproveState()

  const isQuoteUpdatePossible = useIsQuoteUpdatePossible()

  useResetRecipient(onChangeRecipient)

  return (
    <>
      <RecipientAddressUpdater />

      <TradeQuoteUpdater
        useSuggestedSlippageApi={!disableSuggestedSlippageApi}
        isConfirmOpen={isConfirmOpen || approveInProgress}
        isQuoteUpdatePossible={isQuoteUpdatePossible && !disableQuotePolling}
        verifySwapQuote={verifySwapQuote}
      />
      <PriceImpactUpdater />
      <TradeFormValidationUpdater />
      <CommonTradeUpdater disableTradeNotifications={disableTradeNotifications} />
      {!allowSwapSameToken && <ForbidSwapSameTokenUpdater />}
      {disableNativeSelling && <DisableNativeTokenSellingUpdater />}
      {children}
    </>
  )
}
