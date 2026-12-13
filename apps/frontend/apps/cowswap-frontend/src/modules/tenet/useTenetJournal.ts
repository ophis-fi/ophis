import { useAtomValue } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { useEffect, useState } from 'react'

import { readJob, saveJob, TENET_KEY, type Job } from './tenetState'
import { progress, type Progress } from './tenetStatus.service'

export interface Tracking {
  status?: Progress
  setManual(hash: string): void
  setDestination(hash: string): void
}

type History = Job | null | undefined
export const journal = atomWithStorage<History>(
  TENET_KEY,
  null,
  {
    getItem: () => readJob(),
    setItem: (_, job) => {
      if (job !== undefined) saveJob(job)
    },
    removeItem: () => saveJob(null),
    subscribe: (_, update) => {
      const refresh = (): void => update(readJob())
      window.addEventListener(TENET_KEY, refresh)
      window.addEventListener('storage', refresh)
      return () => {
        window.removeEventListener(TENET_KEY, refresh)
        window.removeEventListener('storage', refresh)
      }
    },
  },
  { getOnInit: true },
)

export function useTenetJournal(): { saved: Job | null; storageError: boolean; tracking: Tracking } {
  const job = useAtomValue(journal)
  const saved = job ?? null
  return { saved, storageError: job === undefined, tracking: useTracking(saved) }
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
