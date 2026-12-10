import type { Atom } from 'jotai'

import { atomWithQuery, type AtomWithQueryResult } from 'jotai-tanstack-query'

import {
  fetchSunriseHistory,
  fetchSunriseOrders,
  fetchSunrisePreview,
  fetchSunriseStock,
  signSunriseHistory,
  type SunriseHistoryProof,
} from '../services/sunrise.service'

import type { SolanaConnection } from 'entities/solana'

type QueryAtom<T> = Atom<AtomWithQueryResult<T, Error>>

export function sunriseStockAtom(
  mint: string,
  open: boolean,
): QueryAtom<Awaited<ReturnType<typeof fetchSunriseStock>>> {
  return atomWithQuery(() => ({
    queryKey: ['sunrise-stock', mint],
    queryFn: ({ signal }) => fetchSunriseStock(mint, signal),
    enabled: open,
    staleTime: 60_000,
    retry: false,
  }))
}

export function sunriseOrderAtom(
  tx: string,
  pollUntil: number,
): QueryAtom<Awaited<ReturnType<typeof fetchSunriseOrders>>> {
  return atomWithQuery(() => ({
    queryKey: ['sunrise-order', tx, pollUntil],
    queryFn: ({ signal }) => fetchSunriseOrders(tx, signal),
    enabled: !!tx,
    retry: (count, error) => error.message === 'not_indexed' && count < 3 && Date.now() + 5000 <= pollUntil,
    retryDelay: 5000,
    refetchOnWindowFocus: false,
    refetchInterval: (q) =>
      Date.now() + 10_000 <= pollUntil &&
      q.state.status === 'success' &&
      q.state.data?.some((o) => ['OPEN', 'PENDING', 'FINALIZING'].includes(o.status))
        ? 10_000
        : false,
  }))
}

export function sunrisePreviewAtom(
  view: string,
  mint: string | undefined,
  side: 'buy' | 'sell',
  amount: string,
  enabled: boolean,
): QueryAtom<Awaited<ReturnType<typeof fetchSunrisePreview>>> {
  return atomWithQuery(() => ({
    queryKey: ['sunrise-preview', view, mint, side, amount],
    queryFn: ({ signal }) => {
      if (!mint) throw Error('Missing stock mint')
      return fetchSunrisePreview(mint, side, amount, signal)
    },
    enabled,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }))
}

export function sunriseHistoryAtom(
  connection: SolanaConnection,
  view: string,
  cursor: Atom<string | null>,
): QueryAtom<Awaited<ReturnType<typeof fetchSunriseHistory>>> {
  let proof: SunriseHistoryProof | undefined
  const seen = new Set<string>()
  return atomWithQuery((get) => ({
    queryKey: ['sunrise-history', view, connection.account.address],
    enabled: false,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const current = get(cursor)
      try {
        if (!proof || proof.issued + 110_000 <= Date.now()) {
          const signed = await signSunriseHistory(connection)
          signal.throwIfAborted()
          proof = signed
        }
        const page = await fetchSunriseHistory(proof, current, signal)
        signal.throwIfAborted()
        if (current === null) seen.clear()
        else seen.add(current)
        if (page.next && seen.has(page.next)) throw Error('Invalid Sunrise page')
        return page
      } catch (error) {
        proof = undefined
        throw error
      }
    },
  }))
}
