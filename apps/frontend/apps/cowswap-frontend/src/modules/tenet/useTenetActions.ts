import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { UnknownRpcError } from 'viem'

import { locked, type Job } from './tenetState'
import { rejected, type Review } from './tenetWallet.service'

export interface Actions {
  busy: string
  error: string
  quote?: Review
  run(label: string, action: () => Promise<void>): Promise<void>
  assertCurrent(): void
  setResult(value: { key: string; quote: Review }): void
}

function walletError(error: unknown): string {
  // The iframe can drop an Error's numeric code while preserving its message.
  const detail = error instanceof UnknownRpcError ? error.details.replace(/^undefined: /, '') : ''
  const message = detail || (error instanceof Error ? error.message : typeof error === 'string' ? error : '')
  if (rejected(error) || /\buser (?:rejected|denied)\b/i.test(message)) return 'Request declined in your wallet.'
  return message.split('\n')[0].slice(0, 200) || 'Unable to continue. Check wallet activity.'
}

export function useTenetActions(key: string, saved: Job | null, available: boolean): Actions {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ key: string; quote: Review }>()
  const pending = useRef(false)
  const version = useMemo(() => ({ key }), [key])
  const current = useRef<typeof version | null>(null)
  useLayoutEffect(() => {
    current.current = version
    return () => {
      current.current = null
    }
  }, [version])
  useEffect(() => {
    setResult(undefined)
    setError('')
  }, [key])
  const quote = result?.key === key ? result.quote : undefined
  return useMemo(() => {
    const assertCurrent = (): void => {
      if (current.current !== version || !available) throw new Error('Review this route again.')
    }
    const run = async (label: string, action: () => Promise<void>): Promise<void> => {
      if (pending.current || current.current !== version) return
      pending.current = true
      setBusy(label)
      setError('')
      setResult(undefined)
      try {
        await locked(saved, action)
      } catch (e) {
        if (current.current !== version) return
        setError(walletError(e))
      } finally {
        pending.current = false
        setBusy('')
      }
    }

    return { busy, error, run, quote, assertCurrent, setResult }
  }, [version, available, saved, busy, error, quote])
}
