import type { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'
import { formatOtcAmount, OPHIS_ETHEREUM_OTC_MANIFEST } from 'ophis/otc'

import { OtcIssuerNotice } from './OtcIssuerNotice.pure'
import { otcPaymentAmounts } from './otcOrderTerms'
import { OtcUsdValue } from './OtcUsdValue.pure'
import * as styledEl from './OtcWrite.styled'

import type { OtcReviewedToken } from './otcWriteForm'
import type { OtcManifest, OtcOrder } from 'ophis/otc'

export interface OtcOrderTermsSummaryProps {
  manifest?: OtcManifest
  isMaker: boolean
  order: OtcOrder
  paymentToken: OtcReviewedToken | null
  receivedToken: OtcReviewedToken | null
  paymentUsdValue: string | null
  paymentUsdLoading: boolean
  receivedUsdValue: string | null
  receivedUsdLoading: boolean
}

function paymentAmount(value: bigint, token: OtcReviewedToken): string {
  return `${formatOtcAmount(value, token.decimals)} ${token.symbol}`
}

export function OtcFeeSummary({
  price,
  token,
  manifest = OPHIS_ETHEREUM_OTC_MANIFEST,
}: {
  price: bigint
  token: OtcReviewedToken
  manifest?: OtcManifest
}): ReactNode {
  if (manifest.version !== 'ophis-fees-v2') return null
  const { makerFee, takerFee, makerNet } = otcPaymentAmounts(price, manifest)
  return (
    <p>
      Gross price {paymentAmount(price, token)}. Taker fee {paymentAmount(takerFee, token)}. Maker fee{' '}
      {paymentAmount(makerFee, token)}. Maker receives {paymentAmount(makerNet, token)}.
    </p>
  )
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
  const { takerTotal } = otcPaymentAmounts(order.amountB, props.manifest)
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
        Pay {formatOtcAmount(takerTotal, paymentToken.decimals)} {paymentToken.symbol}.
      </p>
      <OtcFeeSummary price={order.amountB} token={paymentToken} manifest={props.manifest} />
      <OtcUsdValue amount={takerTotal} value={paymentUsdValue} isLoading={paymentUsdLoading} />
      <p>
        <Trans>The order offers {offeredAmount}.</Trans>
      </p>
      <OtcUsdValue amount={order.amountA} value={receivedUsdValue} isLoading={receivedUsdLoading} />
      <OtcIssuerNotice escrowToken={receivedToken} paymentToken={paymentToken} />
      <p>The fill uses a fresh three-minute deadline and may lose an Ethereum race.</p>
    </styledEl.WriteSummary>
  )
}
