import { useAtomValue } from 'jotai'
import { useEffect, useId, useMemo, useState } from 'react'

import { formatOphisSolanaAmount, parseOphisSolanaAmount } from '@ophis/solana-sdk'

import { mainnetUsdc } from '../services/assets.service'
import { type SunriseMarket, type SunrisePreview } from '../services/sunrise.service'
import { sunrisePreviewAtom } from '../state/sunrise.atoms'

export interface SunrisePrice {
  quote?: SunrisePreview
  estimated?: string
  quotedInput?: string
  sellSymbol?: string
  loading: boolean
  expired: boolean
  error: unknown
  refresh(): Promise<void>
  atoms: bigint
}

export function useSunrisePreview(stock: SunriseMarket | undefined, buying: boolean, input: string): SunrisePrice {
  const decimals = buying ? mainnetUsdc.decimals : stock?.decimals
  const atoms = parseAmount(input, decimals)
  const mint = stock?.mint
  const view = useId()
  const side = buying ? 'buy' : 'sell'
  const amount = String(atoms)
  const key = previewKey(mint, side, amount, decimals)
  const enabled = useDebouncedReady(key)
  const result = useAtomValue(
    useMemo(() => sunrisePreviewAtom(view, mint, side, amount, enabled), [view, mint, side, amount, enabled]),
  )
  const { quote, expired } = useLiveQuote(
    result.isSuccess && !result.isFetching && enabled ? result.data : undefined,
    result.dataUpdatedAt,
  )
  async function refresh(): Promise<void> {
    if (enabled) await result.refetch()
  }
  return {
    ...displayAmounts(stock, buying, atoms, quote),
    quote,
    loading: !!key && (!enabled || result.isFetching),
    expired,
    error: result.error,
    refresh,
    atoms,
  }
}

function previewKey(mint: string | undefined, side: string, amount: string, decimals?: number): string {
  return mint && amount !== '0' ? [mint, side, amount, decimals].join(':') : ''
}

function parseAmount(input: string, decimals?: number): bigint {
  try {
    return decimals === undefined ? 0n : parseOphisSolanaAmount(input, decimals)
  } catch {
    return 0n
  }
}

function useDebouncedReady(key: string): boolean {
  const [ready, setReady] = useState('')
  useEffect(() => {
    setReady('')
    if (!key) return
    const timer = window.setTimeout(() => setReady(key), 450)
    return () => window.clearTimeout(timer)
  }, [key])
  return !!key && ready === key
}

function useLiveQuote(current: SunrisePreview | undefined, updatedAt: number): Pick<SunrisePrice, 'quote' | 'expired'> {
  const [clock, setClock] = useState(0)
  useEffect(() => {
    if (!current) return
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(0, current.refreshAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [current])
  const expired = !!current && current.refreshAt <= Math.max(updatedAt, clock)
  return { quote: expired ? undefined : current, expired }
}

function displayAmounts(
  stock: SunriseMarket | undefined,
  buying: boolean,
  requested: bigint,
  quote?: SunrisePreview,
): Pick<SunrisePrice, 'estimated' | 'quotedInput' | 'sellSymbol'> {
  if (!stock || !quote) return {}
  const [sell, buy] = buying ? [mainnetUsdc, stock] : [stock, mainnetUsdc]
  return {
    estimated: formatOphisSolanaAmount(BigInt(quote.toAmount), buy.decimals),
    quotedInput:
      quote.fromAmount !== requested.toString()
        ? formatOphisSolanaAmount(BigInt(quote.fromAmount), sell.decimals)
        : undefined,
    sellSymbol: sell.symbol,
  }
}
