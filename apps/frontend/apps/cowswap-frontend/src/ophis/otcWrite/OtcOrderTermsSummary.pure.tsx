import type { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'
import { formatOtcAmount } from 'ophis/otc'

import { OtcIssuerNotice } from './OtcIssuerNotice.pure'
import { OtcUsdValue } from './OtcUsdValue.pure'
import * as styledEl from './OtcWrite.styled'

import type { OtcReviewedToken } from './otcWriteForm'
import type { OtcOrder } from 'ophis/otc'

export interface OtcOrderTermsSummaryProps {
  isMaker: boolean
  order: OtcOrder
  paymentToken: OtcReviewedToken | null
  receivedToken: OtcReviewedToken | null
  paymentUsdValue: string | null
  paymentUsdLoading: boolean
  receivedUsdValue: string | null
  receivedUsdLoading: boolean
}

export function OtcOrderTermsSummary(props: OtcOrderTermsSummaryProps): ReactNode {
  const {
    isMaker,
    order,
    paymentToken,
    receivedToken,
    paymentUsdValue,
    paymentUsdLoading,
    receivedUsdValue,
    receivedUsdLoading,
  } = props
  if (!paymentToken || !receivedToken) return null
  const offeredAmount = `${formatOtcAmount(order.amountA, receivedToken.decimals)} ${receivedToken.symbol}`
  if (isMaker) {
    return (
      <styledEl.WriteSummary>
        <p>
          <Trans>Recorded deposit of {offeredAmount}.</Trans>
        </p>
        <OtcIssuerNotice escrowToken={receivedToken} />
      </styledEl.WriteSummary>
    )
  }
  return (
    <styledEl.WriteSummary>
      <p>
        Pay {formatOtcAmount(order.amountB, paymentToken.decimals)} {paymentToken.symbol}.
      </p>
      <OtcUsdValue amount={order.amountB} value={paymentUsdValue} isLoading={paymentUsdLoading} />
      <p>
        <Trans>The order offers {offeredAmount}.</Trans>
      </p>
      <OtcUsdValue amount={order.amountA} value={receivedUsdValue} isLoading={receivedUsdLoading} />
      <OtcIssuerNotice escrowToken={receivedToken} paymentToken={paymentToken} />
      <p>The fill uses a fresh three-minute deadline and may lose an Ethereum race.</p>
    </styledEl.WriteSummary>
  )
}
