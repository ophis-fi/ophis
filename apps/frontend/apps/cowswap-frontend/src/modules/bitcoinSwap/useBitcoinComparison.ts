import { useEffect, useState } from 'react'

// A slow provider must not prevent review of a current quote from another one.
export function useBitcoinComparison(pending: boolean, key: string): boolean {
  const [expired, expire] = useState<string>()
  useEffect(() => {
    if (!pending) {
      expire(undefined)
      return
    }
    const timer = setTimeout(() => expire(key), 10000)
    return () => clearTimeout(timer)
  }, [pending, key])
  return pending && expired !== key
}
