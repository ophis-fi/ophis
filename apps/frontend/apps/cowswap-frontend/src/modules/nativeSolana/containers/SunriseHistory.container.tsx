import { atom, useAtom, useAtomValue } from 'jotai'
import { type ReactNode, useId, useMemo } from 'react'

import { Trans } from '@lingui/react/macro'

import { SunriseOrderReceipt } from './SunriseOrderLookup.container'

import * as form from '../pure/SwapForm.styled'
import { sunriseHistoryAtom } from '../state/sunrise.atoms'

import type { SolanaConnection } from 'entities/solana'

export function SunriseHistory({ connection }: { connection: SolanaConnection }): ReactNode {
  const view = useId()
  const cursor = useMemo(() => atom<string | null>(null), [])
  const [pageCursor, setCursor] = useAtom(cursor)
  const history = useAtomValue(useMemo(() => sunriseHistoryAtom(connection, view, cursor), [connection, view, cursor]))
  const rows = history.data?.orders
  const next = history.data?.next
  function load(page: string | null): void {
    setCursor(page)
    void history.refetch({ cancelRefetch: false })
  }

  return (
    <details>
      <summary>
        <Trans>My Sunrise orders</Trans>
      </summary>
      {!rows && (
        <p>
          <Trans>Sign a read-only wallet message to see your orders.</Trans>
        </p>
      )}
      <form.SmallButton type="button" disabled={history.isFetching} onClick={() => load(null)}>
        {rows ? <Trans>Refresh orders</Trans> : <Trans>View my orders</Trans>}
      </form.SmallButton>
      <div aria-live="polite">
        {history.isFetching && (
          <p>
            <Trans>Checking Sunrise…</Trans>
          </p>
        )}
        {history.isError && (
          <p role="alert">
            <Trans>Could not load your orders. Try again or look up a transaction below.</Trans>
          </p>
        )}
        {rows?.length === 0 && (
          <p>{pageCursor ? <Trans>No older orders found.</Trans> : <Trans>No Sunrise orders found.</Trans>}</p>
        )}
        {rows?.map((row) => (
          <SunriseOrderReceipt key={row.orderId} order={row} />
        ))}
      </div>
      {next && (
        <form.SmallButton type="button" disabled={history.isFetching} onClick={() => load(next)}>
          <Trans>Older orders</Trans>
        </form.SmallButton>
      )}
    </details>
  )
}
