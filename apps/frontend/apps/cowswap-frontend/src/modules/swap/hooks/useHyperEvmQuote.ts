import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { delay, getTimeoutAbortController } from '@cowprotocol/common-utils'

import { atomWithQuery } from 'jotai-tanstack-query'
import { z } from 'zod'

type Asset = 'HYPE' | 'USDT0'

interface PreviewQuote {
  buyAmount: string
  venue: string
  block: number
  expiresAt: number
}

const amountSchema = {
  HYPE: z
    .string()
    .max(79)
    .regex(/^\d+(?:\.\d{1,18})?$/),
  USDT0: z
    .string()
    .max(79)
    .regex(/^\d+(?:\.\d{1,6})?$/),
}

async function getQuote(sell: Asset, amount: string, signal: AbortSignal): Promise<PreviewQuote> {
  const response = await fetch('/api/hyperevm/market', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sell, amount }),
    credentials: 'omit',
    redirect: 'error',
    signal,
  })
  if (!response.ok) throw new Error('Quote unavailable')
  const data: unknown = await response.json()
  return z
    .object({
      amount: z.literal(amount),
      sell: z.literal(sell),
      buyAmount: amountSchema[sell === 'HYPE' ? 'USDT0' : 'HYPE'].regex(/[1-9]/),
      venue: z.enum([
        'Project X',
        'Nest',
        'WOOFi',
        'KittenSwap',
        'HyperSwap',
        'Ramses',
        'Hybra V3',
        'Hybra V4',
        'UltraSolid',
      ]),
      block: z.number().int().positive().safe(),
      expiresAt: z
        .number()
        .int()
        .gt(Date.now())
        .lte(Date.now() + 30000),
    })
    .parse(data)
}

export function useHyperEvmQuote(
  sell: Asset | undefined,
  amount: string,
): {
  quote?: PreviewQuote
  error?: string
  loading: boolean
  refresh: () => void
} {
  const enabled = !!sell && amountSchema[sell].regex(/[1-9]/).safeParse(amount).success
  const query = useMemo(
    () =>
      atomWithQuery<PreviewQuote>(() => ({
        queryKey: ['hyperEvmPreview', sell, amount],
        enabled,
        queryFn: async ({ signal }) => {
          await delay(350)
          if (signal.aborted || !sell || !enabled) throw new Error('Quote cancelled')
          const controller = getTimeoutAbortController(18000)
          signal.addEventListener('abort', () => controller.abort(), { once: true })
          return getQuote(sell, amount, controller.signal)
        },
        staleTime: ({ state }) => (state.data ? Math.max(0, state.data.expiresAt - state.dataUpdatedAt) : 0),
        gcTime: 0,
        retry: false,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      })),
    [sell, amount, enabled],
  )
  const { data, isFetching, isError, isStale, refetch } = useAtomValue(query)
  return useMemo(() => {
    const refresh = (): void => {
      if (enabled) void refetch()
    }
    if (!enabled || isFetching) return { loading: enabled, refresh }
    if (isError || !data) return { loading: false, error: 'Price unavailable.', refresh }
    if (isStale) return { loading: false, error: 'Estimate expired.', refresh }
    return { loading: false, quote: data, refresh }
  }, [enabled, isFetching, isError, isStale, data, refetch])
}
