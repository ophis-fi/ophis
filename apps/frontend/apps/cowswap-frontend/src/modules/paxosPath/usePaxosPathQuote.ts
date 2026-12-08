import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { type PaxosPathAsset } from 'entities/paxosPath'

import { isPaxosPathOwner, type PaxosPathQuote } from './paxosPath.service'
import { quotePaxosPath } from './paxosPathRoute.service'

export type RunPaxosPathAction = (label: string, action: () => Promise<void>) => Promise<void>

export function usePaxosPathQuote(
  account: string | undefined,
  run: RunPaxosPathAction,
  contextKey: string,
): {
  quote: PaxosPathQuote | null
  clearQuote(): void
  assertCurrentQuote(): void
  loadQuote(source: number, destination: number, tokenAmount: bigint, asset: PaxosPathAsset): Promise<void>
} {
  const [result, setResult] = useState<{ key: string; generation: number; quote: PaxosPathQuote } | null>(null)
  const quote = result?.key === contextKey && isPaxosPathOwner(result.quote.owner, account) ? result.quote : null
  const generation = useRef(0)
  const clearQuote = useCallback(() => {
    generation.current += 1
    setResult(null)
  }, [])
  // A quote belongs to one wallet and one selection: drop it as soon as either changes.
  useLayoutEffect(() => {
    clearQuote()
    return () => {
      generation.current += 1
    }
  }, [account, contextKey, clearQuote])
  const assertCurrentQuote = useCallback(() => {
    if (!quote || result?.generation !== generation.current)
      throw new Error('Bridge details changed. Review the bridge again.')
  }, [quote, result])
  return useMemo(
    () => ({
      quote,
      clearQuote,
      assertCurrentQuote,
      loadQuote: (source: number, destination: number, tokenAmount: bigint, asset: PaxosPathAsset) =>
        run('Getting the Paxos delivery fee', async () => {
          clearQuote()
          const request = generation.current
          if (!account) throw new Error('Connect your wallet first')
          const next = await quotePaxosPath(source, destination, account, tokenAmount, asset).catch(
            (error: unknown) => {
              // Late, a failure belongs to a selection or a wallet that is gone, as a late quote does.
              if (request === generation.current) throw error
              return null
            },
          )
          if (next && request === generation.current) setResult({ key: contextKey, generation: request, quote: next })
        }),
    }),
    [account, quote, run, contextKey, clearQuote, assertCurrentQuote],
  )
}
