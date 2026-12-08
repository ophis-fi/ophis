import { useEffect, useMemo, useState } from 'react'

import { useIsOnline, useIsWindowVisible } from '@cowprotocol/common-hooks'

import { type PaxosPathTransfer } from './paxosPath.service'
import { getPaxosPathStatus, type PaxosPathStatus } from './paxosPathStatus.service'

// Paxos: poll every 3 seconds and back off to 15. Stop at a final status.
const POLL_MS = [3_000, 5_000, 10_000, 15_000]

export function usePaxosPathStatus(transfer: PaxosPathTransfer | null): {
  status: PaxosPathStatus | null
  error: string | null
} {
  const [result, setResult] = useState<{ transfer: PaxosPathTransfer; status: PaxosPathStatus } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const visible = useIsWindowVisible()
  const online = useIsOnline()
  useEffect(() => {
    setResult(null)
    setError(null)
    if (!transfer || !visible || !online) return undefined
    let cancelled = false
    let polls = 0
    let timer: ReturnType<typeof setTimeout>
    const refresh = async (): Promise<void> => {
      try {
        const next = await getPaxosPathStatus(transfer)
        if (cancelled) return
        setResult({ transfer, status: next })
        setError(null)
        if (next.outcome || !transfer.burnHash) return
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Could not refresh bridge status')
      }
      if (!cancelled) timer = setTimeout(refresh, POLL_MS[Math.min(polls++, POLL_MS.length - 1)])
    }
    void refresh()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [transfer, visible, online])
  return useMemo(
    () => ({ status: result?.transfer === transfer ? result.status : null, error }),
    [result, transfer, error],
  )
}
