import { useAtomValue } from 'jotai'
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'

import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { useWalletInfo } from '@cowprotocol/wallet'

import { atomWithQuery } from 'jotai-tanstack-query'
import { Section } from 'ophis/ds'
import { useOtcEscrow, readOtcOrder } from 'ophis/otc'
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
import { UnverifiedOtcOrderActionPanel } from './UnverifiedOtcOrderActionPanel.container'
import { useOtcNetworkReads } from './useOtcNetworkReads'
import { useOtcUsdAmount } from './useOtcUsdAmount'

import type { OtcConfirmedCallback } from './otcWrite.types'
import type { OtcActionDefinition } from './useOtcActionController'
import type { OtcManifest, OtcOrder, OtcOrderReadResult } from 'ophis/otc'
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
  manifest: OtcManifest,
): OtcActionDefinition {
  const reviewedTerms = !!paymentToken && !!receivedToken && (isMaker || !hasUnlimitedOtcAmount(order, manifest))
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
    requiredAllowance: !isMaker && reviewedTerms ? otcPaymentAmounts(order.amountB, manifest).takerTotal : null,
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
  const manifest = useOtcEscrow()
  const [reviewedKey, setReviewedKey] = useState<string | null>(null)
  const isMaker = !!account && areAddressesEqual(account, order.maker)
  const paymentToken = reviewedOtcToken(order.tokenB)
  const receivedToken = reviewedOtcToken(order.tokenA)
  const paymentUsd = useOtcUsdAmount(
    isMaker ? null : paymentToken,
    isMaker ? null : otcPaymentAmounts(order.amountB, manifest).takerTotal,
  )
  const receivedUsd = useOtcUsdAmount(isMaker ? null : receivedToken, isMaker ? null : order.amountA)
  const resetKey = getOtcActionReviewKey(
    account,
    [isMaker ? 'cancel' : 'fill', order.orderId, order.maker, order.tokenA, order.amountA, order.tokenB, order.amountB],
    manifest,
  )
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
        manifest,
      ),
    [account, finalityIssue, isMaker, manifest, order, paymentToken, receivedToken, resetKey, reviewed],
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
          manifest={manifest}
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

export function OtcOrderActionPanel({
  orderId,
  onConfirmed,
}: {
  orderId: bigint
  onConfirmed?: () => void
}): ReactNode {
  const mountId = useId()
  const manifest = useOtcEscrow()
  const [confirmedHash, setConfirmedHash] = useState<Hex | null>(null)
  const { account, chainId } = useWalletInfo()
  const { data: walletClient } = useWalletClient()
  const network = useOtcNetworkReads(true, account, chainId, walletClient, null)
  const forkOrderQueryAtom = useMemo(
    () =>
      atomWithQuery<(OtcOrderReadResult & { finalityIssue: string | null }) | null, Error>(() => ({
        queryKey: [
          'ophis-otc-fork-order',
          manifest.contract.address,
          network.transportId,
          network.networkResponse.data,
          account,
          orderId.toString(),
          mountId,
        ],
        queryFn: async () => {
          if (!network.writeClient) return null
          const head = await readOtcOrder(network.writeClient, orderId, manifest)
          const needsFinality =
            manifest.version === 'swapboard-v1' &&
            head.order?.active &&
            account &&
            !areAddressesEqual(account, head.order.maker)
          const finalityIssue =
            needsFinality && head.order
              ? await getOtcFinalityIssue(network.writeClient, head.order, head, manifest)
              : null
          return { ...head, finalityIssue }
        },
        enabled: !!network.networkResponse.data && !!account && !!network.writeClient,
        retry: false,
        refetchInterval: (query) => (query.state.error ? false : ORDER_REFRESH_INTERVAL_MS),
        refetchOnWindowFocus: false,
      })),
    [account, manifest, mountId, network.networkResponse.data, network.transportId, network.writeClient, orderId],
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
