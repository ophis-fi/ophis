import { useAtomValue } from 'jotai'
import { useEffect, useMemo } from 'react'

import { atomWithQuery, queryClientAtom } from 'jotai-tanstack-query'

import { type PaxosPathTransfer } from './paxosPath.service'
import { getPaxosPathStatus, type PaxosPathStatus } from './paxosPathStatus.service'

// Paxos: poll every 3 seconds and back off to 15. Stop at a final status.
const POLL_MS = [3_000, 5_000, 10_000, 15_000]

export function usePaxosPathStatus(transfer: PaxosPathTransfer | null): {
  status: PaxosPathStatus | null
  error: string | null
  /** Reads again now, for instance after a refused dismissal showed the card to be out of date. */
  refresh(): unknown
} {
  const queryClient = useAtomValue(queryClientAtom)
  // Mount Jotai's client so a read paused offline resumes when connectivity returns, and so
  // the status is read again as soon as the tab is back in view.
  useEffect(() => {
    queryClient.mount()
    return () => queryClient.unmount()
  }, [queryClient])
  const statusAtom = useMemo(
    () =>
      atomWithQuery<PaxosPathStatus | null, Error>(() => ({
        // Every saved field: a pasted hash or a sent claim is a new question, and an answer
        // to an earlier one is never shown for it.
        queryKey: ['paxosPathStatus', transfer],
        queryFn: async ({ queryKey }) => {
          const next = transfer && (await getPaxosPathStatus(transfer))
          // Paxos out of reach tells nothing new: a later read keeps the last status, error beside it.
          if (next?.paxosUnavailable && queryClient.getQueryData(queryKey))
            throw new Error('Paxos gave no usable answer just now. This page keeps checking.')
          return next
        },
        enabled: !!transfer,
        retry: false,
        // A hidden tab keeps reading, as slowly as the browser allows, so a signed authorization
        // is kept as soon as Paxos serves it. A lost connection pauses the reads only. The last
        // status, with its receipt and its finish action, stays on screen, also when a read fails.
        refetchIntervalInBackground: true,
        // Without a hash too: the account's transaction counts decide whether it can be dismissed.
        refetchInterval: ({ state }) =>
          state.data?.outcome
            ? false
            : POLL_MS[Math.min(Math.max(state.dataUpdateCount + state.errorUpdateCount - 1, 0), POLL_MS.length - 1)],
      })),
    [transfer, queryClient],
  )
  const { data, error, refetch } = useAtomValue(statusAtom)
  return useMemo(
    () => ({ status: data ?? null, error: error?.message ?? null, refresh: refetch }),
    [data, error, refetch],
  )
}
