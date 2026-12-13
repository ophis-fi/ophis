import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { locked, type Job } from './tenetState'
import { type Review } from './tenetWallet.service'

export interface Actions {
  busy: string
  error: string
  quote?: Review
  run(label: string, action: () => Promise<void>): Promise<void>
  assertCurrent(): void
  setResult(value: { key: string; quote: Review }): void
}

export function useTenetActions(key: string, saved: Job | null, available: boolean): Actions {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ key: string; quote: Review }>()
  const current = useRef(key)
  useLayoutEffect(() => {
    current.current = key
    return () => {
      current.current = ''
    }
  }, [key])
  useEffect(() => {
    setResult(undefined)
    setError('')
  }, [key])
  const quote = result?.key === key ? result.quote : undefined
  return useMemo(() => {
    const assertCurrent = (): void => {
      if (current.current !== key || !available) throw new Error('Review this route again.')
    }
    const run = async (label: string, action: () => Promise<void>): Promise<void> => {
      setBusy(label)
      setError('')
      setResult(undefined)
      try {
        await locked(saved, action)
      } catch (e) {
        setError(
          e instanceof Error ? e.message.split('\n')[0].slice(0, 200) : 'Unable to continue. Check wallet activity.',
        )
      } finally {
        setBusy('')
      }
    }

    return { busy, error, run, quote, assertCurrent, setResult }
  }, [key, available, saved, busy, error, quote])
}
