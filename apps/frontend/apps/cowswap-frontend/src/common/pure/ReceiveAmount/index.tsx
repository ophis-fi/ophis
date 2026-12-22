/* eslint-disable @typescript-eslint/no-restricted-imports */ // TODO: Don't use 'modules' import
import { ReactNode } from 'react'

import type { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { TokenAmount } from '@cowprotocol/ui'

import { useLingui } from '@lingui/react/macro'

import { BalanceAndSubsidy } from 'legacy/hooks/useCowBalanceAndSubsidy'

import { getOrderTypeReceiveAmounts, useEstimatedBridgeBuyAmount, ReceiveAmountInfo } from 'modules/trade'

import { safeToExact } from 'common/utils/safeCurrencyAmount'

import * as styledEl from './styled'

import { BridgeReceiveAmountInfo } from '../BridgeReceiveAmountInfo'
import { ReceiveAmountInfoTooltip } from '../ReceiveAmountInfo'

export interface ReceiveAmountProps {
  receiveAmountInfo: ReceiveAmountInfo
  subsidyAndBalance: BalanceAndSubsidy
  allowsOffchainSigning: boolean
  loading?: boolean
}

export function ReceiveAmount(props: ReceiveAmountProps): ReactNode {
  const { isSell } = props.receiveAmountInfo
  const bridgeEstimatedAmounts = useEstimatedBridgeBuyAmount()

  const { amountAfterFees } = getOrderTypeReceiveAmounts(props.receiveAmountInfo)

  return (
    <ReceiveAmountRow amount={bridgeEstimatedAmounts?.minToReceiveAmount ?? amountAfterFees} isSell={isSell}>
      {bridgeEstimatedAmounts ? (
        <BridgeReceiveAmountInfo bridgeEstimatedAmounts={bridgeEstimatedAmounts} />
      ) : (
        <ReceiveAmountInfoTooltip {...props} />
      )}
    </ReceiveAmountRow>
  )
}

export function ReceiveAmountRow({
  amount: minToReceiveAmount,
  isSell,
  children,
}: {
  amount: CurrencyAmount<Currency>
  isSell: boolean
  children: ReactNode
}): ReactNode {
  const { t } = useLingui()
  // Defensive: a CurrencyAmount instance hydrated from a stale persisted
  // atom can have `.currency = undefined`. `safeToExact` swallows the
  // throw inside `.toExact()` (which internally reads `.currency.decimals`);
  // the symbol read is already guarded. Title is tooltip-only — degrade
  // gracefully rather than crashing the swap form.
  const title = `${safeToExact(minToReceiveAmount)} ${minToReceiveAmount?.currency?.symbol ?? ''}`.trim()

  return (
    <styledEl.ReceiveAmountBox>
      <div>
        <span>{!isSell ? t`From (incl. fees)` : t`Receive (incl. fees)`}</span>
        <styledEl.QuestionHelperWrapped text={children} />
      </div>
      <div>
        <styledEl.ReceiveAmountValue title={title}>
          <TokenAmount amount={minToReceiveAmount} defaultValue="0" />
        </styledEl.ReceiveAmountValue>
      </div>
    </styledEl.ReceiveAmountBox>
  )
}
