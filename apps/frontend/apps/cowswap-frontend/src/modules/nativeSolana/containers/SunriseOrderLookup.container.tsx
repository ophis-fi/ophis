import { useAtomValue } from 'jotai'
import { type ReactNode, useMemo, useState } from 'react'

import { Trans } from '@lingui/react/macro'

import * as styles from '../pure/NativeSolana.styled'
import * as form from '../pure/SwapForm.styled'
import { lastSunriseTransaction, rememberSunriseTransaction, type SunriseOrder } from '../services/sunrise.service'
import { sunriseOrderAtom } from '../state/sunrise.atoms'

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
      <a
        href={'https://explorer.solana.com/tx/' + encodeURIComponent(o.transaction)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Trans>View order transaction</Trans> · {o.transaction.slice(0, 6)}…{o.transaction.slice(-4)}
      </a>
    </div>
  )
}

export function SunriseOrderLookup(): ReactNode {
  const [lastReceipt] = useState(lastSunriseTransaction)
  const [input, setInput] = useState(lastReceipt || '')
  const [{ tx, pollUntil }, setLookup] = useState({ tx: '', pollUntil: 0 })
  const result = useAtomValue(useMemo(() => sunriseOrderAtom(tx, pollUntil), [tx, pollUntil]))
  const valid = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(input.trim())
  function check(): void {
    if (!valid) return
    const signature = input.trim()
    try {
      rememberSunriseTransaction(signature)
    } catch {
      /* An explicit read also works when tab storage is unavailable. */
    }
    setLookup({ tx: signature, pollUntil: Date.now() + 120_000 })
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
            setLookup({ tx: '', pollUntil: 0 })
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
          <a
            href={'https://explorer.solana.com/tx/' + encodeURIComponent(tx)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Trans>View on Solana Explorer</Trans>
          </a>
        )}
      </div>
    </details>
  )
}
