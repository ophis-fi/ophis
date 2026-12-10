import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { formatOphisSolanaAmount, parseOphisSolanaAmount } from '@ophis/solana-sdk'

import { mainnetUsdc } from '../services/assets.service'
import { fetchSunrisePreview, type SunriseMarket, type SunrisePreview } from '../services/sunrise.service'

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
  let atoms = 0n
  try {
    if (stock && decimals !== undefined) atoms = parseOphisSolanaAmount(input, decimals)
  } catch {
    // An incomplete amount stays editable.
  }
  const mint = stock?.mint
  const [quote, setQuote] = useState<SunrisePreview>()
  const [expired, setExpired] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>()
  const active = useRef<AbortController | null>(null)
  const refresh = useCallback(async () => {
    if (!mint || !atoms) return
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setLoading(true)
    setExpired(false)
    setError(undefined)
    setQuote(undefined)
    try {
      const current = await fetchSunrisePreview(mint, buying ? 'buy' : 'sell', atoms.toString(), controller.signal)
      if (controller.signal.aborted) return
      if (current.refreshAt <= Date.now()) setExpired(true)
      else setQuote(current)
    } catch (e) {
      if (!controller.signal.aborted) setError(e)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [mint, buying, atoms])
  useLayoutEffect(() => {
    setQuote(undefined)
    setError(undefined)
    setExpired(false)
    setLoading(!!mint && atoms > 0n)
    if (!mint || !atoms) return
    const timer = window.setTimeout(() => void refresh(), 450)
    return () => {
      window.clearTimeout(timer)
      active.current?.abort()
    }
  }, [refresh, mint, atoms, stock?.decimals])
  useEffect(() => {
    if (!quote) return
    const id = window.setTimeout(
      () => {
        setQuote(undefined)
        setExpired(true)
      },
      Math.max(0, quote.refreshAt - Date.now()),
    )
    return () => window.clearTimeout(id)
  }, [quote])
  return { ...displayAmounts(stock, buying, atoms, quote), quote, loading, expired, error, refresh, atoms }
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
