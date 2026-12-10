import { useEffect, useState } from 'react'

export function useDebouncedReady(key: string): boolean {
  const [ready, setReady] = useState('')
  useEffect(() => {
    setReady('')
    if (!key) return
    const timer = window.setTimeout(() => setReady(key), 450)
    return () => window.clearTimeout(timer)
  }, [key])
  return !!key && ready === key
}
