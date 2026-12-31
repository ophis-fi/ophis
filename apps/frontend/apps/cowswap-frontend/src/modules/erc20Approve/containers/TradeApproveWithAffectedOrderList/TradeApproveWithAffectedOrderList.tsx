import { ReactNode } from 'react'

import { isHyperEvmCurrency } from '@cowprotocol/common-const'
import { TokenSymbol } from '@cowprotocol/ui'
import { useIsTxBundlingSupported } from '@cowprotocol/wallet'

import { Trans } from '@lingui/react/macro'

import {
  ApproveRequiredReason,
  useGetAmountToSignApprove,
  useGetPartialAmountToSignApprove,
  useIsApprovalOrPermitRequired,
  useIsPartialApprovalModeSelected,
} from '../../hooks'
import { SpendingAmount, SpendingLimit } from '../../pure/Toggle/styled'
import { useSetUserApproveAmountModalState } from '../../state'
import { isMaxAmountToApprove } from '../../utils'
import { ActiveOrdersWithAffectedPermit } from '../ActiveOrdersWithAffectedPermit'
import { TradeApproveToggle } from '../TradeApproveToggle'

export function TradeApproveWithAffectedOrderList(): ReactNode {
  const isBundlingSupported = useIsTxBundlingSupported()
  const { reason: isApproveRequired } = useIsApprovalOrPermitRequired({
    isBundlingSupportedOrEnabledForContext: isBundlingSupported,
  })
  const isPartialApprovalEnabledInSettings = useIsPartialApprovalModeSelected()

  const setUserApproveAmountModalState = useSetUserApproveAmountModalState()

  const partialAmountToApprove = useGetPartialAmountToSignApprove()
  const finalAmountToApprove = useGetAmountToSignApprove()

  const showAffectedOrders =
    isApproveRequired === ApproveRequiredReason.Eip2612PermitRequired && !isMaxAmountToApprove(finalAmountToApprove)

  const isApproveOrPartialPermitRequired =
    isApproveRequired === ApproveRequiredReason.Required ||
    isApproveRequired === ApproveRequiredReason.Eip2612PermitRequired ||
    isApproveRequired === ApproveRequiredReason.BundleApproveRequired

  if (finalAmountToApprove && isHyperEvmCurrency(finalAmountToApprove.currency)) {
    if (!isApproveOrPartialPermitRequired) return null
    return (
      <SpendingLimit>
        <h3>
          <Trans>Spending limit</Trans>
        </h3>
        <SpendingAmount data-testid="spending-limit-amount">
          {finalAmountToApprove.toExact()} <TokenSymbol token={finalAmountToApprove.currency} />
        </SpendingAmount>
        <p>
          <Trans>Only this amount will be approved.</Trans>
        </p>
      </SpendingLimit>
    )
  }

  if (!partialAmountToApprove || !isPartialApprovalEnabledInSettings) return null

  const currencyToApprove = partialAmountToApprove.currency

  return (
    <>
      {isApproveOrPartialPermitRequired && (
        <>
          <TradeApproveToggle
            updateModalState={() => setUserApproveAmountModalState({ isModalOpen: true })}
            amountToApprove={partialAmountToApprove}
          />
        </>
      )}
      {showAffectedOrders && currencyToApprove && <ActiveOrdersWithAffectedPermit currency={currencyToApprove} />}
    </>
  )
}
