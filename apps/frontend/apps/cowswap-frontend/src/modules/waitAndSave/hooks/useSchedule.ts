import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { atomWithQuery } from 'jotai-tanstack-query'

import { BatchSchedule, fetchSchedule } from '../schedule.service'

export function useSchedule(base: string | undefined, chainId: number): BatchSchedule | null {
  const query = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['ophis-wait-and-save', chainId, base],
        enabled: !!base,
        queryFn: ({ signal }) => (base ? fetchSchedule(base, chainId, signal) : null),
        staleTime: 60000,
        refetchInterval: 30000,
        retry: false,
      })),
    [base, chainId],
  )
  const { data = null, isError, isStale } = useAtomValue(query)
  return isError || isStale ? null : data
}
