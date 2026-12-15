import { useAtomValue, useStore } from 'jotai'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ButtonPrimary } from '@cowprotocol/ui'

import { Trans } from '@lingui/react/macro'
import { formatOphisSolanaAmount } from '@ophis/solana-sdk'
import { solanaConnectionAtom } from 'entities/solana'

import { SunriseOrderReceipt } from './SunriseOrderLookup.container'

import { SunriseNotice } from '../pure/SunriseNotice.pure'
import * as form from '../pure/SwapForm.styled'
import { shortMint } from '../services/assets.service'
import {
  prepareStockTrade,
  submitStockTrade,
  type StockOffer,
  type StockRequest,
} from '../services/sunriseTrade.service'
import { solanaHoldingsAtom } from '../state/assets.atoms'
import { sunriseOrderAtom } from '../state/sunrise.atoms'
import { nativeSolanaBusyAtom, nativeSolanaFormAtom } from '../state/trade.atoms'

type StockResult = Awaited<ReturnType<typeof submitStockTrade>>

function StockStatus({ tx, outcome }: { tx: string; outcome?: StockResult }): ReactNode {
  const [until] = useState(() => Date.now() + 120000)
  const result = useAtomValue(useMemo(() => sunriseOrderAtom(tx, until), [tx, until]))
  const holdings = useAtomValue(solanaHoldingsAtom)
  const refetch = holdings.refetch
  useEffect(() => {
    if (result.data?.some((o) => o.delivered !== null || o.returned !== null)) void refetch()
  }, [refetch, result.data])
  return (
    <form.Panel aria-live="polite">
      {result.data?.map((o) => (
        <SunriseOrderReceipt key={o.orderId} order={o} />
      ))}
      {outcome?.status === 'contact_support' && (
        <form.Helper role="alert">
          <Trans>Contact Sunrise support before placing another order.</Trans>{' '}
          {outcome.requestId && <code>{outcome.requestId}</code>}
        </form.Helper>
      )}
      {result.error && (
        <form.Helper role="alert">
          <Trans>Order status is unavailable. You can check the transaction on Solana Explorer.</Trans>
        </form.Helper>
      )}
      {!result.data && !result.error && outcome?.status !== 'contact_support' && (
        <Trans>Checking order status. Confirm the result before placing another order.</Trans>
      )}
      <a href={'https://explorer.solana.com/tx/' + encodeURIComponent(tx)} target="_blank" rel="noopener noreferrer">
        <Trans>View on Solana Explorer</Trans>
      </a>
      <form.SmallButton type="button" disabled={result.isFetching} onClick={() => void result.refetch()}>
        <Trans>Check order</Trans>
      </form.SmallButton>
    </form.Panel>
  )
}

function OrderAmounts({ offer, symbol }: { offer: StockOffer; symbol: string }): ReactNode {
  const { terms, priority } = offer
  const buy = terms.direction === 'buy'
  return (
    <form.Panel>
      <form.Line>
        <Trans>You sell</Trans>
        <strong>
          {formatOphisSolanaAmount(BigInt(terms.fromAmount), 6)} {buy ? 'USDC' : symbol}
        </strong>
      </form.Line>
      <form.Line>
        <Trans>Estimated return</Trans>
        <strong>
          {formatOphisSolanaAmount(BigInt(terms.toAmount), 6)} {buy ? symbol : 'USDC'}
        </strong>
      </form.Line>
      <form.Line>
        <Trans>Wallet</Trans>
        <code title={terms.trader}>{shortMint(terms.trader)}</code>
      </form.Line>
      <form.Line>
        <Trans>Priority fee</Trans>
        <span>{formatOphisSolanaAmount(priority, 9)} SOL</span>
      </form.Line>
      <form.Helper>
        <Trans>Network fees and account rent may also apply. Check the final fill before placing another order.</Trans>
      </form.Helper>
    </form.Panel>
  )
}

function ReviewHeader({ tx, busy, close }: { tx: string; busy: boolean; close(): void }): ReactNode {
  const store = useStore()
  return (
    <form.Line>
      <h2>
        <Trans>Review Sunrise order</Trans>
      </h2>
      <form.SmallButton
        type="button"
        disabled={busy}
        onClick={() => {
          if (tx) store.set(nativeSolanaFormAtom, (formState) => ({ ...formState, amount: '' }))
          close()
        }}
      >
        <Trans>Close</Trans>
      </form.SmallButton>
    </form.Line>
  )
}

function StockApprovalActions({
  failed,
  expired,
  busy,
  ready,
  refresh,
  sign,
}: {
  failed: Error | undefined
  expired: boolean
  busy: boolean
  ready: boolean
  refresh(): void
  sign(): Promise<void>
}): ReactNode {
  return (
    <>
      {failed && (
        <form.Helper role="alert">
          <SunriseNotice error={failed} />
        </form.Helper>
      )}
      {expired && !failed && !busy && (
        <form.Helper role="status">
          <Trans>Price expired. Request a fresh quote.</Trans>
        </form.Helper>
      )}
      {failed?.message === 'address_blocked' || failed?.message === 'geo_blocked' ? null : (expired || failed) &&
        !busy ? (
        <ButtonPrimary type="button" onClick={refresh}>
          <Trans>Refresh quote</Trans>
        </ButtonPrimary>
      ) : (
        <ButtonPrimary type="button" disabled={!ready || busy} onClick={() => void sign()}>
          {!ready ? (
            <Trans>Getting quote…</Trans>
          ) : busy ? (
            <Trans>Waiting for wallet</Trans>
          ) : (
            <Trans>Confirm in wallet</Trans>
          )}
        </ButtonPrimary>
      )}
    </>
  )
}

export function SunriseTrade({ order, close }: { order: StockRequest; close(): void }): ReactNode {
  const store = useStore()
  const connection = useAtomValue(solanaConnectionAtom)
  const [offer, setOffer] = useState<StockOffer>()
  const [failed, setFailed] = useState<Error>()
  const [expired, setExpired] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [tx, setTx] = useState('')
  const [outcome, setOutcome] = useState<StockResult>()
  const busy = useAtomValue(nativeSolanaBusyAtom)
  const active = useRef(false)
  useEffect(() => {
    if (!connection || tx) return
    const controller = new AbortController()
    active.current = true
    setFailed(undefined)
    setExpired(false)
    setOffer(undefined)
    void prepareStockTrade(order, connection.account.address, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setOffer(result)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setFailed(error instanceof Error ? error : Error('unavailable'))
      })
    return () => {
      active.current = false
      controller.abort()
    }
  }, [connection, order, attempt, tx])
  useEffect(() => {
    if (!offer) return
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(offer.quote.expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [offer])
  const refresh = useCallback(() => setAttempt((n) => n + 1), [])
  const sign = useCallback(async (): Promise<void> => {
    if (!connection || !offer || expired || failed || tx || store.get(nativeSolanaBusyAtom)) return
    const current = (): string | undefined =>
      active.current && store.get(solanaConnectionAtom) === connection ? connection.account.address : undefined
    store.set(nativeSolanaBusyAtom, true)
    try {
      setOutcome(await submitStockTrade(offer, connection, current, setTx))
    } catch (error) {
      if (error instanceof Error && error.message === 'quote_expired') setExpired(true)
      else setFailed(Error('wallet_review_failed'))
    } finally {
      store.set(nativeSolanaBusyAtom, false)
    }
  }, [store, connection, offer, expired, failed, tx])
  return (
    <>
      <ReviewHeader tx={tx} busy={busy} close={close} />
      {outcome && ['rejected', 'requote'].includes(outcome.status) ? (
        <form.Helper role="alert">
          <Trans>Sunrise declined this order. Close the review and request a new quote.</Trans>
        </form.Helper>
      ) : tx ? (
        <StockStatus tx={tx} outcome={outcome} />
      ) : (
        <>
          {offer && <OrderAmounts offer={offer} symbol={order.symbol} />}
          <StockApprovalActions
            failed={failed}
            expired={expired}
            busy={busy}
            ready={!!offer}
            refresh={refresh}
            sign={sign}
          />
        </>
      )}
    </>
  )
}
