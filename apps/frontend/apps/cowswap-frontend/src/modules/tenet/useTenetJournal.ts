import { useEffect, useState } from 'react'

import { readJob, type Job } from './tenetState'
import { progress, type Progress } from './tenetStatus.service'

export interface Tracking {
  status?: Progress
  setManual(hash: string): void
  setDestination(hash: string): void
}
export function useTenetJournal(): { saved: Job | null; storageError: boolean; reload(): void; tracking: Tracking } {
  const [saved, setSaved] = useState<Job | null>(null)
  const [storageError, setStorageError] = useState(false)
  function reload(): void {
    try {
      const job = readJob()
      setSaved((old) => (JSON.stringify(old) === JSON.stringify(job) ? old : job))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }
  useEffect(() => {
    reload()
    window.addEventListener('storage', reload)
    return () => window.removeEventListener('storage', reload)
  }, [])
  return { saved, storageError, reload, tracking: useTracking(saved) }
}
function useTracking(saved: Job | null): Tracking {
  const [manual, setManual] = useState('')
  const [destination, setDestination] = useState('')
  const [status, setStatus] = useState<Progress>()
  useEffect(() => {
    setManual('')
    setDestination('')
    setStatus(undefined)
  }, [saved])
  useEffect(() => {
    if (!saved) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async (): Promise<void> => {
      const next = await progress(saved, manual, destination).catch(
        () =>
          ({
            text: 'Waiting for verified receipts. Check the transaction hash or retry later. Do not send again.',
          }) as Progress,
      )
      if (!live) return
      setStatus(next)
      if (!next.done && !next.amount) timer = setTimeout(poll, 15000)
    }
    void poll()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [saved, manual, destination])
  return { status, setManual, setDestination }
}
