import { useAtomValue } from 'jotai'
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'

import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { useWalletInfo } from '@cowprotocol/wallet'

import { atomWithQuery } from 'jotai-tanstack-query'
import { Callout, Section } from 'ophis/ds'
import { OPHIS_ETHEREUM_OTC_MANIFEST, readOtcOrder } from 'ophis/otc'
import { useWalletClient } from 'wagmi'

import { OtcActionControl } from './OtcActionControl.container'
import { getOtcFinalityIssue } from './otcOrderFinality'
import { OtcOrderReadError } from './OtcOrderReadError.pure'
import { otcPaymentAmounts } from './otcOrderTerms'
import { OtcOrderTermsSummary } from './OtcOrderTermsSummary.pure'
import * as styledEl from './OtcWrite.styled'
import { reviewedOtcToken, type OtcReviewedToken } from './otcWriteForm'
import { OtcWriteNotice } from './OtcWriteNotice.pure'
import { getOtcActionReviewKey, hasUnlimitedOtcAmount, shouldMountOtcOrderAction } from './otcWriteOrder.utils'
import { useOtcNetworkReads } from './useOtcNetworkReads'
import { useOtcUsdAmount } from './useOtcUsdAmount'

import type { OtcConfirmedCallback } from './otcWrite.types'
import type { OtcActionDefinition } from './useOtcActionController'
import type { OtcOrder, OtcOrderReadResult } from 'ophis/otc'
import type { Address, Hex } from 'viem'

const ORDER_REFRESH_INTERVAL_MS = 5_000

function buildOrderActionDefinition(
  account: Address | undefined,
  order: OtcOrder,
  isMaker: boolean,
  reviewed: boolean,
  resetKey: string,
  finalityIssue: string | null,
  paymentToken: OtcReviewedToken | null,
  receivedToken: OtcReviewedToken | null,
): OtcActionDefinition {
  const reviewedTerms = !!paymentToken && !!receivedToken && (isMaker || !hasUnlimitedOtcAmount(order))
  return {
    executeLabel: isMaker ? 'Cancel order' : 'Fill entire order',
    unavailableLabel: finalityIssue ?? (order.active ? 'Order terms unavailable' : 'Order is inactive'),
    ready: order.active && reviewedTerms && !finalityIssue,
    reviewed,
    resetKey,
    executeIntent: account
      ? isMaker
        ? { kind: 'cancel', account, order }
        : { kind: 'fill', account, order, deadline: 1n }
      : null,
    approvalIntent: account && !isMaker ? { kind: 'approve-fill', account, order } : null,
    revokeIntent: account && !isMaker ? { kind: 'revoke-fill', account, order } : null,
    allowanceToken: !isMaker ? order.tokenB : null,
    allowanceTokenDecimals: paymentToken?.decimals,
    allowanceTokenSymbol: paymentToken?.symbol,
    requiredAllowance: !isMaker && reviewedTerms ? otcPaymentAmounts(order.amountB).takerTotal : null,
  }
}

function VerifiedOtcOrderActionPanel({
  order,
  onConfirmed,
  finalityIssue,
  orderUnavailable,
  retryOrder,
}: {
  order: OtcOrder
  onConfirmed?: OtcConfirmedCallback
  finalityIssue: string | null
  orderUnavailable: boolean
  retryOrder(): void
}): ReactNode {
  const { account } = useWalletInfo()
  const [reviewedKey, setReviewedKey] = useState<string | null>(null)
  const isMaker = !!account && areAddressesEqual(account, order.maker)
  const paymentToken = reviewedOtcToken(order.tokenB)
  const receivedToken = reviewedOtcToken(order.tokenA)
  const paymentUsd = useOtcUsdAmount(
    isMaker ? null : paymentToken,
    isMaker ? null : otcPaymentAmounts(order.amountB).takerTotal,
  )
  const receivedUsd = useOtcUsdAmount(isMaker ? null : receivedToken, isMaker ? null : order.amountA)
  const resetKey = getOtcActionReviewKey(account, [
    isMaker ? 'cancel' : 'fill',
    order.orderId,
    order.maker,
    order.tokenA,
    order.amountA,
    order.tokenB,
    order.amountB,
  ])
  const reviewed = !orderUnavailable && !finalityIssue && reviewedKey === resetKey
  const definition = useMemo(
    () =>
      buildOrderActionDefinition(
        account,
        order,
        isMaker,
        reviewed,
        resetKey,
        finalityIssue,
        paymentToken,
        receivedToken,
      ),
    [account, finalityIssue, isMaker, order, paymentToken, receivedToken, resetKey, reviewed],
  )

  return (
    <Section
      id="otc-order-action"
      title={!order.active ? 'Recover token allowance' : isMaker ? 'Cancel order' : 'Fill order'}
    >
      <OtcWriteNotice />
      {finalityIssue && <p role="status">{finalityIssue}</p>}
      {!order.active && <p>This order is inactive. Only a positive existing escrow allowance can be revoked.</p>}
      {orderUnavailable && <OtcOrderReadError retryOrder={retryOrder} />}
      {!orderUnavailable && (
        <OtcOrderTermsSummary
          isMaker={isMaker}
          order={order}
          paymentToken={paymentToken}
          receivedToken={receivedToken}
          paymentUsdValue={paymentUsd.value}
          paymentUsdLoading={paymentUsd.isLoading}
          receivedUsdValue={receivedUsd.value}
          receivedUsdLoading={receivedUsd.isLoading}
        />
      )}
      {definition.ready && !orderUnavailable && (
        <styledEl.ReviewLabel>
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(event) => setReviewedKey(event.target.checked ? resetKey : null)}
          />
          {isMaker
            ? 'I reviewed the exact order and understand cancellation costs Ethereum gas.'
            : 'I reviewed both exact token amounts, allowance, escrow risks, and race risk.'}
        </styledEl.ReviewLabel>
      )}
      <OtcActionControl definition={definition} onConfirmed={onConfirmed} />
    </Section>
  )
}

function UnverifiedOtcOrderActionPanel({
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

export function OtcOrderActionPanel({
  orderId,
  onConfirmed,
}: {
  orderId: bigint
  onConfirmed?: () => void
}): ReactNode {
  const mountId = useId()
  const [confirmedHash, setConfirmedHash] = useState<Hex | null>(null)
  const { account, chainId } = useWalletInfo()
  const { data: walletClient } = useWalletClient()
  const network = useOtcNetworkReads(true, account, chainId, walletClient, null)
  const forkOrderQueryAtom = useMemo(
    () =>
      atomWithQuery<(OtcOrderReadResult & { finalityIssue: string | null }) | null, Error>(() => ({
        queryKey: [
          'ophis-otc-fork-order',
          network.transportId,
          network.networkResponse.data,
          account,
          orderId.toString(),
          mountId,
        ],
        queryFn: async () => {
          if (!network.writeClient) return null
          const head = await readOtcOrder(network.writeClient, orderId)
          const needsFinality =
            OPHIS_ETHEREUM_OTC_MANIFEST.version === 'swapboard-v1' &&
            head.order?.active &&
            account &&
            !areAddressesEqual(account, head.order.maker)
          const finalityIssue =
            needsFinality && head.order ? await getOtcFinalityIssue(network.writeClient, head.order, head) : null
          return { ...head, finalityIssue }
        },
        enabled: !!network.networkResponse.data && !!account && !!network.writeClient,
        retry: false,
        refetchInterval: (query) => (query.state.error ? false : ORDER_REFRESH_INTERVAL_MS),
        refetchOnWindowFocus: false,
      })),
    [account, mountId, network.networkResponse.data, network.transportId, network.writeClient, orderId],
  )
  const forkOrderQuery = useAtomValue(forkOrderQueryAtom)
  const order = forkOrderQuery.data?.order ?? null
  const refetchForkOrder = forkOrderQuery.refetch
  const retryOrder = useCallback(() => {
    void refetchForkOrder()
  }, [refetchForkOrder])
  const handleConfirmed = useCallback(
    (transactionHash: Hex) => {
      setConfirmedHash(transactionHash)
      void refetchForkOrder()
      onConfirmed?.()
    },
    [onConfirmed, refetchForkOrder],
  )
  const orderUnavailable = !!network.networkResponse.data && forkOrderQuery.error !== null

  if (!network.networkResponse.data || !shouldMountOtcOrderAction(true, order) || !order) {
    return (
      <UnverifiedOtcOrderActionPanel
        orderId={orderId}
        onConfirmed={onConfirmed}
        confirmedHash={confirmedHash}
        orderUnavailable={orderUnavailable}
        retryOrder={retryOrder}
      />
    )
  }
  return (
    <VerifiedOtcOrderActionPanel
      order={order}
      finalityIssue={forkOrderQuery.data?.finalityIssue ?? null}
      onConfirmed={handleConfirmed}
      orderUnavailable={orderUnavailable}
      retryOrder={retryOrder}
    />
  )
}
