import React, { ReactNode, useMemo } from 'react'

import { useTradeSpenderAddress } from '@cowprotocol/balances-and-allowances'
import { isHyperEvmCurrency } from '@cowprotocol/common-const'
import { usePreventDoubleExecution } from '@cowprotocol/common-hooks'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { ButtonSize, HoverTooltip } from '@cowprotocol/ui'

import { useHasCachedPermit } from 'modules/permit'
import { useGetConfirmButtonLabel, useIsCurrentTradeBridging } from 'modules/trade'
import { useTradeQuote } from 'modules/tradeQuote'

import * as styledEl from './styled'
import { ButtonWrapper } from './styled'

import { type ApprovalReview, useApprovalStateForSpender, useApproveCurrency } from '../../hooks'
import { useApproveAndSwap } from '../../hooks/useApproveAndSwap'
import { ApprovalTooltip } from '../../pure/ApprovalTooltip'
import { LegacyApproveButton } from '../../pure/LegacyApproveButton'
import { ApprovalState } from '../../types'

export interface TradeApproveButtonProps {
  amountToApprove: CurrencyAmount<Currency>
  minAmountToSignForSwap?: CurrencyAmount<Currency>
  children?: ReactNode
  isDisabled?: boolean
  supportsPartialApprove?: boolean
  onApproveConfirm?: (txHash: string | null) => void
  label?: string
  buttonSize?: ButtonSize
  useModals?: boolean
  approveClickEvent?: string
  swapClickEvent?: string
}

export function TradeApproveButton(props: TradeApproveButtonProps): ReactNode {
  const {
    amountToApprove,
    children,
    supportsPartialApprove,
    isDisabled,
    buttonSize = ButtonSize.DEFAULT,
    useModals = true,
    approveClickEvent,
    swapClickEvent,
  } = props
  const exactOnly = isHyperEvmCurrency(amountToApprove.currency)
  const deadline = useTradeQuote().quote?.reviewDeadline
  const review = useMemo<ApprovalReview | undefined>(
    () => (exactOnly ? { deadline } : undefined),
    [exactOnly, deadline],
  )
  const handleApprove = useApproveCurrency(amountToApprove, useModals, review)

  const spender = useTradeSpenderAddress()
  const isCurrentTradeBridging = useIsCurrentTradeBridging()
  const { approvalState } = useApprovalStateForSpender(amountToApprove, spender)
  const approveAndSwap = useApproveAndSwap({ ...props, review })
  const { callback: approveWithPreventedDoubleExecution, isExecuting } = usePreventDoubleExecution(approveAndSwap)
  const { data: cachedPermit } = useHasCachedPermit(amountToApprove)
  const approveLabel = useGetConfirmButtonLabel('approve', isCurrentTradeBridging)
  const swapLabel = useGetConfirmButtonLabel('swap', isCurrentTradeBridging)

  if (!supportsPartialApprove) {
    return (
      <>
        <LegacyApproveButton
          currency={amountToApprove.currency}
          state={approvalState}
          isDisabled={isDisabled}
          onClick={() => handleApprove(BigInt(amountToApprove.quotient.toString()))}
          clickEvent={approveClickEvent}
        />
        {children}
      </>
    )
  }

  const isPending = isExecuting || approvalState === ApprovalState.PENDING
  const noCachedPermit = !cachedPermit

  const label = props.label || (noCachedPermit ? approveLabel : swapLabel)
  const clickEvent = noCachedPermit ? approveClickEvent : (swapClickEvent ?? approveClickEvent)

  return (
    <ButtonWrapper
      disabled={isPending || isDisabled}
      buttonSize={buttonSize}
      onClick={approveWithPreventedDoubleExecution}
      altDisabledStyle={isPending}
      id="approve-trade-button"
      data-click-event={clickEvent}
    >
      <styledEl.ButtonLabelWrapper buttonSize={buttonSize}>
        {label}{' '}
        {noCachedPermit ? (
          <HoverTooltip wrapInContainer content={<ApprovalTooltip currency={amountToApprove.currency} />}>
            {isPending ? <styledEl.StyledLoader /> : <styledEl.StyledAlert size={24} />}
          </HoverTooltip>
        ) : null}
      </styledEl.ButtonLabelWrapper>
    </ButtonWrapper>
  )
}
