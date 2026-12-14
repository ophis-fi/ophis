import { useAtomValue } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { useEffect, useMemo, useState } from 'react'

import { readJob, saveJob, TENET_KEY, type Job } from './tenetState'
import { progress, type Progress } from './tenetStatus.service'

export interface Tracking {
  status?: Progress
  manualDestination?: boolean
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
      let previous = JSON.stringify(readJob())
      const refresh = (): void => {
        const job = readJob()
        const serialized = JSON.stringify(job)
        if (previous === serialized) return
        previous = serialized
        update(job)
      }
      const onStorage = (event: StorageEvent): void => {
        if (event.storageArea === localStorage && (event.key === TENET_KEY || event.key === null)) refresh()
      }
      window.addEventListener(TENET_KEY, refresh)
      window.addEventListener('storage', onStorage)
      return () => {
        window.removeEventListener(TENET_KEY, refresh)
        window.removeEventListener('storage', onStorage)
      }
    },
  },
  { getOnInit: true },
)

export function useTenetJournal(): { saved: Job | null; storageError: boolean; tracking: Tracking } {
  const job = useAtomValue(journal)
  const saved = job ?? null
  const [manual, setManual] = useState('')
  const [destination, setDestination] = useState('')
  const [checked, setChecked] = useState<{ job: Job; status: Progress }>()
  const status = checked && checked.job === saved ? checked.status : undefined
  useEffect(() => {
    setManual('')
    setDestination('')
    setChecked(undefined)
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
      setChecked((previous) => {
        // Keep only the verified source message identity across failed destination lookups.
        const guid = previous?.job === saved ? previous.status.guid : undefined
        return { job: saved, status: guid && !next.guid && !next.done ? { ...next, guid } : next }
      })
      if (!next.done && !next.amount) timer = setTimeout(poll, 15000)
    }
    void poll()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [saved, manual, destination])
  return useMemo(
    () => ({
      saved,
      storageError: job === undefined,
      tracking: { status, manualDestination: !!destination, setManual, setDestination },
    }),
    [saved, job, status, destination],
  )
}
