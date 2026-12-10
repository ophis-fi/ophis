import { useEffect, useMemo, useState } from 'react'

import type { SunrisePreview } from '../services/sunrise.service'

export function useLiveQuote(
  current: SunrisePreview | undefined,
  updatedAt: number,
): { quote?: SunrisePreview; expired: boolean } {
  const [clock, setClock] = useState(0)
  useEffect(() => {
    if (!current) return
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(0, current.refreshAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [current])
  const expired = !!current && current.refreshAt <= Math.max(updatedAt, clock)
  return useMemo(() => ({ quote: expired ? undefined : current, expired }), [current, expired])
}
