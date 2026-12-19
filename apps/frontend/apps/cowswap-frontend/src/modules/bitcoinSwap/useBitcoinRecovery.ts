import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { unlock, type HistoryEntry, type Session } from './bitcoinSession.service'
import { useBitcoinPolling } from './useBitcoinPolling'

import type { Review } from './BitcoinQuote.container'

interface RecoveryState {
  dialog: React.RefObject<HTMLDialogElement | null>
  running: React.RefObject<boolean>
  busy: boolean
  message: string
  history: boolean
  session?: Session
  orders: HistoryEntry[]
  saved: boolean
  setSaved(value: boolean): void
  start(password: string, backup?: string): Promise<void>
  created(): void
  refresh(): void
  touch(): void
  run(fn: () => Promise<void>): void
}

export interface BitcoinRecoveryProps {
  review?: Review
  close(): void
}

async function refreshHistory(
  session: Session,
  setOrders: (orders: HistoryEntry[]) => void,
  setMessage: (message: string) => void,
): Promise<void> {
  try {
    setOrders(await session.read())
  } catch {
    setMessage('Order verification failed. Keep the backup and lock recovery.')
    setOrders([])
  }
}

export function useBitcoinRecovery({ close, review }: BitcoinRecoveryProps): RecoveryState {
  const dialog = useRef<HTMLDialogElement>(null)
  const active = useRef<Session>(undefined)
  const mounted = useRef(false)
  const running = useRef(false)
  const generation = useRef(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [history, setHistory] = useState(!review)
  const [orders, setOrders] = useState<HistoryEntry[]>([])
  const [saved, setSaved] = useState(false)
  const session = active.current
  const lastUse = useRef(Date.now())
  const touch = useCallback((): void => {
    lastUse.current = Date.now()
  }, [])

  useEffect(() => {
    mounted.current = true
    const node = dialog.current
    node?.showModal()
    return () => {
      mounted.current = false
      node?.close()
      if (!running.current) active.current?.close()
    }
  }, [])

  const refresh = useBitcoinPolling(session, close, running, generation, mounted, lastUse, setOrders, setMessage)

  const run = useCallback(
    (fn: () => Promise<void>): void => {
      if (running.current) return
      running.current = true
      generation.current++
      setBusy(true)
      setMessage('')
      void (async () => {
        try {
          await fn()
        } catch {
          setMessage(
            active.current
              ? 'Could not complete the request. Refresh status and check the wallet before retrying.'
              : 'Could not unlock. Check the password, backup, connection and other tabs.',
          )
        } finally {
          if (active.current && mounted.current) await refreshHistory(active.current, setOrders, setMessage)
          running.current = false
          if (!mounted.current) active.current?.close()
          touch()
          setBusy(false)
        }
      })()
    },
    [touch],
  )
  return useMemo(
    () => ({
      async start(password: string, backup?: string): Promise<void> {
        active.current = await unlock(password, backup)
        if (active.current.restored) setHistory(true)
      },
      created(): void {
        setSaved(false)
        setHistory(true)
      },
      dialog,
      running,
      busy,
      message,
      history,
      session,
      orders,
      saved,
      setSaved,
      touch,
      refresh,
      run,
    }),
    [busy, message, history, session, orders, saved, touch, refresh, run],
  )
}
