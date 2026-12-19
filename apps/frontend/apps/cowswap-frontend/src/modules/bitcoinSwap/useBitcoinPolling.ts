import { useEffect } from 'react'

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
): void {
  useEffect(() => {
    if (!session) return
    let reading = false
    const interval = setInterval(() => {
      if (running.current) return
      if (Date.now() - lastUse.current >= 15 * 60000) {
        clearInterval(interval)
        close()
        return
      }
      if (reading) return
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
