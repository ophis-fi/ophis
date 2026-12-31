import { ReactNode, useMemo } from 'react'

import { isHyperEvmCurrency } from '@cowprotocol/common-const'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { ButtonSize } from '@cowprotocol/ui'

import {
  ActiveOrdersWithAffectedPermit,
  MAX_APPROVE_AMOUNT,
  PartialApproveAmountModal,
  TradeApproveButton,
  TradeApproveToggle,
  useIsPartialApprovalModeSelected,
  useIsPartialApproveSelectedByUser,
  usePartialApproveAmountModalState,
  useUpdatePartialApproveAmountModalState,
} from 'modules/erc20Approve'

import { OrderActionsWrapper } from './styled'

export type OrderPartialApproveProps = {
  amountToApprove: CurrencyAmount<Currency>
  isPartialApproveEnabledBySettings?: boolean
  orderId?: string
}

export function OrderPartialApprove({
  amountToApprove,
  isPartialApproveEnabledBySettings,
  orderId,
}: OrderPartialApproveProps): ReactNode {
  const { isModalOpen, amountSetByUser } = usePartialApproveAmountModalState() || {}
  const updatePartialApproveAmountModalState = useUpdatePartialApproveAmountModalState()
  const isPartialApprovalModeSelected = useIsPartialApprovalModeSelected()
  const isPartialApproveSelectedByUser = useIsPartialApproveSelectedByUser()

  const currency = amountToApprove.currency
  const exactOnly = isHyperEvmCurrency(currency)

  const partialAmountToApproveFinal = amountSetByUser ?? amountToApprove

  const finalAmountToApprove = useMemo(() => {
    if (exactOnly) return amountToApprove

    if (isPartialApproveEnabledBySettings && isPartialApprovalModeSelected && isPartialApproveSelectedByUser) {
      return partialAmountToApproveFinal
    }

    return CurrencyAmount.fromRawAmount(currency, MAX_APPROVE_AMOUNT.toString())
  }, [
    exactOnly,
    amountToApprove,
    isPartialApprovalModeSelected,
    isPartialApproveSelectedByUser,
    isPartialApproveEnabledBySettings,
    partialAmountToApproveFinal,
    currency,
  ])

  if (!exactOnly && isModalOpen) {
    return (
      <PartialApproveAmountModal initialAmountToApprove={partialAmountToApproveFinal} amountToSwap={amountToApprove} />
    )
  }

  return (
    <OrderActionsWrapper>
      {/*TODO: it quite similar to <PartialApproveContainer>, should it be reused?*/}
      {!exactOnly && isPartialApproveEnabledBySettings && (
        <>
          <TradeApproveToggle
            amountToApprove={partialAmountToApproveFinal}
            updateModalState={() => updatePartialApproveAmountModalState({ isModalOpen: true })}
          />
          <ActiveOrdersWithAffectedPermit orderId={orderId} currency={currency} />
        </>
      )}
      <TradeApproveButton
        supportsPartialApprove
        useModals={false}
        amountToApprove={finalAmountToApprove}
        buttonSize={ButtonSize.SMALL}
        label={exactOnly ? `Approve ${amountToApprove.toExact()} ${currency.symbol}` : 'Approve ' + currency.symbol}
      />
    </OrderActionsWrapper>
  )
}
