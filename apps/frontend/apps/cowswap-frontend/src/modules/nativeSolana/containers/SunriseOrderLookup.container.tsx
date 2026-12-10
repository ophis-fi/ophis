import { type ReactNode, useRef, useState } from 'react'

import { Trans } from '@lingui/react/macro'
import { useQuery } from '@tanstack/react-query'

import * as styles from '../pure/NativeSolana.styled'
import * as form from '../pure/SwapForm.styled'
import {
  fetchSunriseOrders,
  lastSunriseTransaction,
  rememberSunriseTransaction,
  type SunriseOrder,
} from '../services/sunrise.service'

function orderLabel(status: SunriseOrder['status']): ReactNode {
  switch (status) {
    case 'PENDING':
      return <Trans>Submitted</Trans>
    case 'OPEN':
      return <Trans>Open · waiting for a fill</Trans>
    case 'FINALIZING':
      return <Trans>Confirming fill amounts</Trans>
    case 'FILLED':
      return <Trans>Filled</Trans>
    case 'PARTIALLY_FILLED':
      return <Trans>Partially filled · remainder returned</Trans>
    case 'CANCELLED':
      return <Trans>Cancelled</Trans>
    case 'REFUNDED':
      return <Trans>Refunded</Trans>
    case 'FAILED':
      return <Trans>Order failed to open</Trans>
  }
}

export function SunriseOrderReceipt({ order: o }: { order: SunriseOrder }): ReactNode {
  return (
    <div>
      <strong>{orderLabel(o.status)}</strong>
      {o.delivered !== null && (
        <p>
          <Trans>Output delivered (base units)</Trans> · {o.delivered}
        </p>
      )}
      {o.returned !== null && (
        <p>
          <Trans>Input returned (base units)</Trans> · {o.returned}
        </p>
      )}
      <a href={'https://explorer.solana.com/tx/' + o.transaction} target="_blank" rel="noopener noreferrer">
        <Trans>View order transaction</Trans> · {o.transaction.slice(0, 6)}…{o.transaction.slice(-4)}
      </a>
    </div>
  )
}

export function SunriseOrderLookup(): ReactNode {
  const [lastReceipt] = useState(lastSunriseTransaction)
  const [input, setInput] = useState(lastReceipt || '')
  const [tx, setTx] = useState('')
  const pollUntil = useRef(0)
  const result = useQuery({
    queryKey: ['sunrise-order', tx],
    queryFn: ({ signal }) => fetchSunriseOrders(tx, signal),
    enabled: !!tx,
    retry: (count, error) => error.message === 'not_indexed' && count < 3 && Date.now() + 5000 <= pollUntil.current,
    retryDelay: 5000,
    refetchOnWindowFocus: false,
    refetchInterval: (q) =>
      Date.now() + 10_000 <= pollUntil.current &&
      q.state.status === 'success' &&
      q.state.data?.some((o) => ['OPEN', 'PENDING', 'FINALIZING'].includes(o.status))
        ? 10_000
        : false,
  })
  const valid = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(input.trim())
  function check(): void {
    const signature = input.trim()
    pollUntil.current = Date.now() + 120_000
    try {
      rememberSunriseTransaction(signature)
    } catch {
      /* An explicit read also works when tab storage is unavailable. */
    }
    if (signature === tx) void result.refetch()
    else setTx(signature)
  }
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open && !tx && lastReceipt && input === lastReceipt) check()
      }}
    >
      <summary>
        <Trans>Check a Sunrise order</Trans>
      </summary>
      <styles.Field>
        <Trans>Solana transaction signature</Trans>
        <input
          value={input}
          maxLength={88}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setInput(e.target.value)
            setTx('')
          }}
        />
      </styles.Field>
      <form.SmallButton type="button" disabled={!valid || result.isFetching} onClick={() => check()}>
        <Trans>Check order</Trans>
      </form.SmallButton>
      <div aria-live="polite">
        {tx && result.isFetching && (
          <p>
            <Trans>Checking Sunrise…</Trans>
          </p>
        )}
        {tx && result.error && (
          <p role="alert">
            {result.error.message === 'not_indexed' ? (
              <Trans>Sunrise has not indexed this transaction yet. Check again shortly.</Trans>
            ) : (
              <Trans>Order status is unavailable. You can check the transaction on Solana Explorer.</Trans>
            )}
          </p>
        )}
        {tx && result.data?.map((o) => <SunriseOrderReceipt key={o.orderId} order={o} />)}
        {tx && result.error && (
          <a href={'https://explorer.solana.com/tx/' + tx} target="_blank" rel="noopener noreferrer">
            <Trans>View on Solana Explorer</Trans>
          </a>
        )}
      </div>
    </details>
  )
}
