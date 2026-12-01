import type { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'

import type { OtcReviewedToken } from './otcWriteForm'

export function OtcIssuerNotice({
  escrowToken,
  paymentToken,
}: {
  escrowToken: OtcReviewedToken
  paymentToken?: OtcReviewedToken
}): ReactNode {
  const risks = [...escrowToken.escrowRisks, ...(paymentToken?.escrowRisks ?? [])]
  return (
    <>
      {(risks.includes('pausable') || risks.includes('blacklistable')) && (
        <p>
          <Trans>An issuer can block transfers of its token, including refunds from escrow.</Trans>
        </p>
      )}
      {escrowToken.escrowRisks.includes('privileged protocol spenders') && (
        <p>
          <Trans>Frankencoin grants its protocol contracts spending rights over escrowed ZCHF.</Trans>
        </p>
      )}
      {risks.includes('configurable transfer fee') && (
        <p>
          <Trans>USDT transfer fees can change and reduce the amount delivered or refunded.</Trans>
        </p>
      )}
    </>
  )
}
