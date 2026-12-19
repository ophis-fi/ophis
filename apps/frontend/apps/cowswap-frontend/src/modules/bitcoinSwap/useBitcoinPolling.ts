import { useCallback, useEffect, useRef } from 'react'

import type { HistoryEntry, Session } from './bitcoinSession.service'

export function useBitcoinPolling(
  session: Session | undefined,
  close: () => void,
  running: React.RefObject<boolean>,
  generation: React.RefObject<number>,
  mounted: React.RefObject<boolean>,
  lastUse: { current: number },
  setOrders: (orders: HistoryEntry[]) => void,
  setMessage: (message: string) => void,
): () => void {
  const reading = useRef(false)
  const refresh = useCallback(() => {
    if (!session || running.current || reading.current) return
    const version = generation.current
    reading.current = true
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
        reading.current = false
      })
  }, [session, running, generation, mounted, setOrders, setMessage])

  useEffect(() => {
    if (!session) return
    const interval = setInterval(() => {
      if (running.current) return
      if (Date.now() - lastUse.current >= 15 * 60000) {
        clearInterval(interval)
        close()
        return
      }
      refresh()
    }, 15000)
    return () => clearInterval(interval)
  }, [session, close, running, lastUse, refresh])
  return refresh
}
