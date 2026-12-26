import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'

import { NATIVE_CURRENCY_ADDRESS } from '@cowprotocol/common-const'
import { fetchWithTimeout } from '@cowprotocol/common-utils'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { atomWithQuery } from 'jotai-tanstack-query'
import { maxUint256 } from 'viem'

import type { ReceiveAmountInfo } from 'modules/trade'

import type { QueryClient } from '@tanstack/react-query'

const ENDPOINT = '/api/beat-market'
const DEBOUNCE_MS = 500
const MAX_AGE_MS = 5000
const RETRY_AT = [ENDPOINT, 'retryAt']

interface MarketReference {
  source: 'kyberswap' | 'velora'
  amountOut: string
  expiresAt: number
}

type BeatMarketApiResponse =
  | { ok: true; data: Pick<MarketReference, 'source' | 'amountOut'> }
  | { ok: false; error: { code: string } }

export type BeatMarketStatus = 'idle' | 'pending' | 'ok' | 'error'

export interface BeatMarketState {
  status: BeatMarketStatus
  source: MarketReference['source'] | null
  savingBps: number | null
  ophisAmount: CurrencyAmount<Currency> | null
  marketAmount: CurrencyAmount<Currency> | null
}

const IDLE: BeatMarketState = { status: 'idle', source: null, savingBps: null, ophisAmount: null, marketAmount: null }
const ERROR: BeatMarketState = { ...IDLE, status: 'error' }
const PENDING: BeatMarketState = { ...IDLE, status: 'pending' }

interface BeatMarketRequest {
  chainId: number
  sellToken: string
  buyToken: string
  sellAmount: string
}

function aggAddress(currency: Currency): string {
  return currency.isToken ? currency.address : NATIVE_CURRENCY_ADDRESS
}

export function buildBeatMarketRequest(info: ReceiveAmountInfo | null): BeatMarketRequest | null {
  if (!info?.isSell) return null
  const { sellAmount } = info.amountsToSign
  const { buyAmount } = info.afterPartnerFees
  const chainId = sellAmount.currency.chainId
  // A single-chain aggregator cannot price a bridge destination.
  if (!chainId || buyAmount.currency.chainId !== chainId || !sellAmount.greaterThan(0)) return null

  return {
    chainId,
    sellToken: aggAddress(sellAmount.currency),
    buyToken: aggAddress(buyAmount.currency),
    sellAmount: sellAmount.quotient.toString(),
  }
}

function buildMarketState(buyAmount: CurrencyAmount<Currency>, reference: MarketReference): BeatMarketState {
  const ophisOut = BigInt(buyAmount.quotient.toString())
  const marketOut = BigInt(reference.amountOut)
  if (ophisOut <= marketOut) return IDLE

  return {
    status: 'ok',
    source: reference.source,
    savingBps: Number(((ophisOut - marketOut) * 10_000n) / marketOut),
    ophisAmount: buyAmount,
    marketAmount: CurrencyAmount.fromRawAmount(buyAmount.currency, reference.amountOut),
  }
}

async function fetchReference(body: string, client: QueryClient): Promise<MarketReference | null> {
  const startedAt = Date.now()
  if (startedAt < (client.getQueryData<number>(RETRY_AT) ?? 0)) throw new Error('Reference rate limited')

  const res = await fetchWithTimeout(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    timeout: 10000,
  })
  if (!res.ok) {
    const retry = res.headers.get('Retry-After')
    // Pages handles upstream 503 cooldowns per provider. Only a 429 limits every input.
    if (retry && res.status === 429) {
      const until = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry)
      if (Number.isFinite(until)) {
        // Keep this single deadline even when Retry-After exceeds the inactive query lifetime.
        client.setQueryDefaults(RETRY_AT, { gcTime: Infinity })
        client.setQueryData<number>(RETRY_AT, (prev = 0) => Math.max(prev, until))
      }
    }
    throw new Error('Reference unavailable')
  }

  const ttlMs = Math.min(MAX_AGE_MS, Number(res.headers.get('X-Reference-TTL-Ms') ?? MAX_AGE_MS))
  // The server already deducted its wait for the other provider. Charge transport and parsing once.
  const elapsedMs = Math.max(0, Number(res.headers.get('X-Reference-Elapsed-Ms')))
  const expiresAt = Math.min(startedAt + elapsedMs, Date.now()) + ttlMs
  return parseReference(await res.json(), expiresAt)
}

function parseReference(result: BeatMarketApiResponse, expiresAt: number): MarketReference | null {
  if (!result.ok && ['UNSUPPORTED', 'UPSTREAM'].includes(result.error.code)) return null
  if (result.ok !== true) throw new Error('Invalid reference response')

  const { source, amountOut } = result.data
  if (
    (source !== 'kyberswap' && source !== 'velora') ||
    typeof amountOut !== 'string' ||
    !/^[1-9]\d{0,77}$/.test(amountOut) ||
    BigInt(amountOut) > maxUint256
  ) {
    throw new Error('Invalid reference quote')
  }
  return expiresAt > Date.now() ? { source, amountOut, expiresAt } : null
}

export function useBeatMarket(info: ReceiveAmountInfo | null, quoteTimestamp: number | null): BeatMarketState {
  const request = buildBeatMarketRequest(info)
  const body = request ? JSON.stringify(request) : ''
  const [settled, setSettled] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSettled(body), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [body])

  const buyAmount = info?.afterPartnerFees.buyAmount
  const netOutput = buyAmount?.quotient.toString()
  // Keep the paired estimate for this quote. Only the underlying reference can be reused by a different quote.
  const query = useMemo(
    () =>
      atomWithQuery<MarketReference | null>(() => ({
        queryKey: [ENDPOINT, body, quoteTimestamp, netOutput],
        enabled: !!body && body === settled && quoteTimestamp !== null,
        queryFn: ({ client }) =>
          client.fetchQuery<MarketReference | null>({
            queryKey: [ENDPOINT, body],
            queryFn: () => fetchReference(body, client),
            staleTime: ({ state }) => (state.data ? Math.max(0, state.data.expiresAt - state.dataUpdatedAt) : 0),
            gcTime: MAX_AGE_MS,
            retry: false,
          }),
        staleTime: ({ state }) => (state.data ? Infinity : 0),
        // Approval can unmount the widget for the remainder of the one-minute quote.
        gcTime: 60_000,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      })),
    [body, settled, quoteTimestamp, netOutput],
  )
  const { data, isPending, isError } = useAtomValue(query)

  return useMemo(() => {
    if (!body || !buyAmount || quoteTimestamp === null) return IDLE
    if (isPending || (body !== settled && !data)) return PENDING
    if (isError) return ERROR
    return data ? buildMarketState(buyAmount, data) : IDLE
  }, [body, buyAmount, quoteTimestamp, settled, isPending, isError, data])
}
