import { useEffect, useState } from 'react'

import { getTimeoutAbortController } from '@cowprotocol/common-utils'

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

interface QuoteResult {
  key: string
  quote?: PreviewQuote
  error?: string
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
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<QuoteResult>()
  const key = sell && amountSchema[sell].regex(/[1-9]/).safeParse(amount).success ? sell + amount : undefined

  useEffect(() => {
    setResult(undefined)
    if (!sell || !key) return

    const controller = getTimeoutAbortController(18000)
    let active = true
    let expiry: number | undefined
    const delay = window.setTimeout(async () => {
      try {
        const quote = await getQuote(sell, amount, controller.signal)
        if (!active) return
        setResult({ key, quote })
        expiry = window.setTimeout(() => {
          setResult({ key, error: 'Estimate expired.' })
        }, quote.expiresAt - Date.now())
      } catch {
        if (active) setResult({ key, error: 'Price unavailable.' })
      }
    }, 350)

    return () => {
      active = false
      controller.abort()
      window.clearTimeout(delay)
      window.clearTimeout(expiry)
    }
  }, [sell, amount, key, revision])

  const current = result?.key === key ? result : undefined
  return {
    quote: current?.quote,
    error: current?.error,
    loading: !!key && !current,
    refresh: () => setRevision((n) => n + 1),
  }
}
