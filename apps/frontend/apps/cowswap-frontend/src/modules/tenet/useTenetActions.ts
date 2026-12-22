import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { isRejectRequestProviderError } from '@cowprotocol/common-utils'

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
        if (isRejectRequestProviderError(e)) {
          setError('Request declined in your wallet.')
          return
        }
        setError(
          e instanceof Error ? e.message.split('\n')[0].slice(0, 200) : 'Unable to continue. Check wallet activity.',
        )
      } finally {
        pending.current = false
        setBusy('')
      }
    }

    return { busy, error, run, quote, assertCurrent, setResult }
  }, [version, available, saved, busy, error, quote])
}
