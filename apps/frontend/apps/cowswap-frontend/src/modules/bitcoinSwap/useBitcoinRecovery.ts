import { useCallback, useEffect, useRef, useState } from 'react'

import { unlock, type HistoryEntry, type Session } from './bitcoinSession.service'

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
  touch(): void
  run(fn: () => Promise<void>): void
}

export interface BitcoinRecoveryProps {
  review?: Review
  close(): void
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
  const touch = (): void => {
    lastUse.current = Date.now()
  }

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

  usePolling(session, close, running, generation, mounted, lastUse, setOrders, setMessage)

  const run = useCallback((fn: () => Promise<void>): void => {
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
        try {
          if (active.current && mounted.current) setOrders(await active.current.read())
        } catch {
          setMessage('Order verification failed. Keep the backup and lock recovery.')
          setOrders([])
        }
        running.current = false
        if (!mounted.current) active.current?.close()
        touch()
        setBusy(false)
      }
    })()
  }, [])
  async function start(password: string, backup?: string): Promise<void> {
    active.current = await unlock(password, backup)
    if (active.current.restored) setHistory(true)
  }
  function created(): void {
    setSaved(false)
    setHistory(true)
  }
  return {
    dialog,
    running,
    busy,
    message,
    history,
    session,
    orders,
    saved,
    setSaved,
    start,
    created,
    touch,
    run,
  }
}

function usePolling(
  session: Session | undefined,
  close: () => void,
  running: React.RefObject<boolean>,
  generation: React.RefObject<number>,
  mounted: React.RefObject<boolean>,
  lastUse: { current: number },
  setOrders: (orders: HistoryEntry[]) => void,
  setMessage: (message: string) => void,
): void {
  useEffect(() => {
    if (!session) return
    let reading = false
    const interval = setInterval(() => {
      if (running.current || reading) return
      if (Date.now() - lastUse.current > 15 * 60000) {
        close()
        return
      }
      const version = generation.current
      reading = true
      void session
        .read(true)
        .then((views) => {
          if (version === generation.current && mounted.current) setOrders(views)
        })
        .catch(() => {
          if (version !== generation.current || !mounted.current) return
          setOrders([])
          setMessage('Could not verify the order. Lock and reopen recovery.')
        })
        .finally(() => {
          reading = false
        })
    }, 15000)
    return () => clearInterval(interval)
  }, [session, close, running, generation, mounted, lastUse, setOrders, setMessage])
}
