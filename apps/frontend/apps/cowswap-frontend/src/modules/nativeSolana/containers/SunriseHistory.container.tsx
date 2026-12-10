import { type ReactNode, useEffect, useRef, useState } from 'react'

import { Trans } from '@lingui/react/macro'

import { SunriseOrderReceipt } from './SunriseOrderLookup.container'

import * as form from '../pure/SwapForm.styled'
import {
  fetchSunriseHistory,
  signSunriseHistory,
  type SunriseHistoryProof,
  type SunriseOrder,
} from '../services/sunrise.service'

import type { SolanaConnection } from 'entities/solana'

export function SunriseHistory({ connection }: { connection: SolanaConnection }): ReactNode {
  const [rows, setRows] = useState<SunriseOrder[]>()
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const proof = useRef<SunriseHistoryProof | undefined>(undefined)
  const active = useRef<AbortController | null>(null)
  const seen = useRef(new Set<string>())
  useEffect(() => () => active.current?.abort(), [])

  async function load(cursor: string | null): Promise<void> {
    if (active.current && !active.current.signal.aborted) return
    const controller = new AbortController()
    active.current = controller
    setLoading(true)
    setFailed(false)
    try {
      if (!proof.current || proof.current.issued + 110_000 <= Date.now()) {
        const signed = await signSunriseHistory(connection)
        if (controller.signal.aborted) return
        proof.current = signed
      }
      const page = await fetchSunriseHistory(proof.current, cursor, controller.signal)
      if (controller.signal.aborted) return
      if (cursor === null) seen.current.clear()
      else seen.current.add(cursor)
      if (page.next && seen.current.has(page.next)) throw Error('Invalid Sunrise page')
      setRows(page.orders)
      setNext(page.next)
    } catch {
      if (!controller.signal.aborted) {
        proof.current = undefined
        setFailed(true)
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        if (!controller.signal.aborted) setLoading(false)
      }
    }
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
      <form.SmallButton type="button" disabled={loading} onClick={() => void load(null)}>
        {rows ? <Trans>Refresh orders</Trans> : <Trans>View my orders</Trans>}
      </form.SmallButton>
      <div aria-live="polite">
        {loading && (
          <p>
            <Trans>Checking Sunrise…</Trans>
          </p>
        )}
        {failed && (
          <p role="alert">
            <Trans>Could not load your orders. Try again or look up a transaction below.</Trans>
          </p>
        )}
        {rows?.length === 0 && (
          <p>
            <Trans>No Sunrise orders found.</Trans>
          </p>
        )}
        {rows?.map((row) => (
          <SunriseOrderReceipt key={row.orderId} order={row} />
        ))}
      </div>
      {next && (
        <form.SmallButton type="button" disabled={loading} onClick={() => void load(next)}>
          <Trans>Older orders</Trans>
        </form.SmallButton>
      )}
    </details>
  )
}
