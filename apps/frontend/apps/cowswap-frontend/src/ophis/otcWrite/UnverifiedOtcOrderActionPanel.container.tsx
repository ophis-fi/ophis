import { useMemo, type ReactNode } from 'react'

import { Callout, Section } from 'ophis/ds'

import { OtcActionControl } from './OtcActionControl.container'
import { OtcOrderReadError } from './OtcOrderReadError.pure'

import type { OtcConfirmedCallback } from './otcWrite.types'
import type { OtcActionDefinition } from './useOtcActionController'
import type { Hex } from 'viem'

export function UnverifiedOtcOrderActionPanel({
  orderId,
  onConfirmed,
  confirmedHash,
  orderUnavailable,
  retryOrder,
}: {
  orderId: bigint
  onConfirmed?: OtcConfirmedCallback
  confirmedHash: Hex | null
  orderUnavailable: boolean
  retryOrder(): void
}): ReactNode {
  const definition = useMemo<OtcActionDefinition>(
    () => ({
      executeLabel: 'Order action',
      unavailableLabel: orderUnavailable ? 'Verified order unavailable' : 'Loading verified order...',
      ready: false,
      reviewed: false,
      resetKey: `order:${orderId.toString()}:unverified`,
      executeIntent: null,
      approvalIntent: null,
      revokeIntent: null,
      allowanceToken: null,
      requiredAllowance: null,
    }),
    [orderId, orderUnavailable],
  )
  return (
    <Section id="otc-order-action" title="Order action">
      {!orderUnavailable && (
        <Callout tone="warning" title="Wallet network verification required">
          <p>Connect a wallet and select the required network before the exact order terms can be loaded.</p>
        </Callout>
      )}
      {orderUnavailable && <OtcOrderReadError retryOrder={retryOrder} />}
      {confirmedHash && (
        <div role="status" aria-live="polite" aria-atomic="true">
          <Callout tone="success" title="Transaction confirmed">
            <p>Transaction confirmation: {confirmedHash}</p>
          </Callout>
        </div>
      )}
      <OtcActionControl definition={definition} onConfirmed={onConfirmed} />
    </Section>
  )
}
