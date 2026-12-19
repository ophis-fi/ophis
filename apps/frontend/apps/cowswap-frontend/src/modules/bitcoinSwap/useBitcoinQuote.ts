import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'

import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import type { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { atomWithQuery } from 'jotai-tanstack-query'
import { useIsOphisSwap } from 'ophis/hooks/useIsOphisSwap'

import { isNativeBitcoin, useIsLightning } from 'common/state/bitcoinNetwork'

import { QUOTE_TTL } from './bitcoinSwap.constants'

import type { BitcoinEstimate, BitcoinRail, BitcoinRoute } from './bitcoinRates.service'

type Rates = typeof import('./bitcoinRates.service')
type Catalog = Awaited<ReturnType<Rates['discoverBitcoinPairs']>>

export interface Selection {
  input?: Currency | null
  output?: Currency | null
  amount?: CurrencyAmount<Currency> | null
  recipient?: string | null
  balance?: CurrencyAmount<Currency> | null
  alternative?: CurrencyAmount<Currency> | null
  alternativeProvider?: string
  preview?: CurrencyAmount<Currency> | null
  disabled?: boolean
  comparing?: boolean
}

interface Price {
  estimate?: BitcoinEstimate
  failed?: boolean
}

function usePrice(
  sdk: Rates | undefined,
  catalog: Catalog | undefined,
  route: BitcoinRoute | undefined,
  units: bigint | undefined,
  invoice?: string,
): Price {
  const request = useMemo(() => ({ route, units, invoice }), [route, units, invoice])
  const [result, setResult] = useState<Price & { request: object }>()
  useEffect(() => {
    if (!sdk || !catalog || !route || !units) return
    let cancelled = false
    let timer = setTimeout(fetchPrice, 400)
    function fetchPrice(): void {
      if (!sdk || !catalog || !route || !units || (invoice && !sdk.payableInvoice(invoice))) return
      void sdk
        .estimateBitcoin(catalog, route, units, invoice)
        .then(
          (estimate) => {
            if (!cancelled) setResult({ request, estimate })
          },
          () => {
            if (!cancelled) setResult({ request, failed: true })
          },
        )
        .finally(() => {
          if (!cancelled) timer = setTimeout(fetchPrice, QUOTE_TTL - 5000)
        })
    }
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [request, sdk, catalog, route, units, invoice])
  const current = result?.request === request ? result : undefined
  const estimate = current?.estimate
  useEffect(() => {
    if (!estimate) return
    const timer = setTimeout(
      () => setResult((old) => (old?.estimate === estimate ? undefined : old)),
      estimate.at + QUOTE_TTL - Date.now(),
    )
    return () => clearTimeout(timer)
  }, [estimate])
  return current ?? {}
}

function assetId({ input, output, disabled }: Selection, sellBtc: boolean): string | undefined {
  const bitcoin = sellBtc ? input : output
  const token = sellBtc ? output : input
  if (disabled || !bitcoin || !token?.isToken || token.decimals !== 6) return
  if (!isNativeBitcoin(bitcoin)) return
  return token.chainId + ':' + token.address.toLowerCase()
}

function useRoutes(
  asset: string | undefined,
  sellBtc: boolean,
  rail: BitcoinRail,
): {
  sdk?: Rates
  catalog?: Catalog
  loading: boolean
  route?: BitcoinRoute
} {
  const enabled = !!asset
  const sdkAtom = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['bitcoin-rates'],
        queryFn: () => import('./bitcoinRates.service'),
        enabled,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: false,
      })),
    [enabled],
  )
  const { data: sdk, isLoading: loadingSdk } = useAtomValue(sdkAtom)
  const coin = sdk?.coins.find((c) => sdk.coinId(c) === asset && (sellBtc || c.bridge !== 'LayerZero'))
  const discover = coin && sdk?.discoverBitcoinPairs
  const pairsAtom = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['bitcoin-pairs'],
        queryFn: discover,
        enabled: !!discover,
        staleTime: 60000,
        refetchOnWindowFocus: false,
        retry: false,
      })),
    [discover],
  )
  const { data: catalog, isLoading: loadingPairs } = useAtomValue(pairsAtom)
  const supported = !!(coin && catalog && sdk?.pairFor({ coin, sellBtc, rail }, catalog.pairs))
  const route = useMemo<BitcoinRoute | undefined>(
    () => (coin && supported ? { coin, sellBtc, rail } : undefined),
    [coin, sellBtc, rail, supported],
  )
  return { sdk, catalog, loading: (enabled && loadingSdk) || (!!coin && loadingPairs), route }
}

function rawAmount({ input, amount }: Selection): bigint | undefined {
  if (input && amount?.currency.equals(input) && amount.greaterThan(0)) return BigInt(amount.quotient.toString())
  return
}

function beatsBridge({ estimate }: Price, { output, alternative }: Selection): boolean {
  if (!estimate || !output) return false
  return !alternative?.currency.equals(output) || alternative.lessThan(estimate.quote.net_target_amount)
}

// A slow provider must not prevent review of a current quote from another one.
function useComparing(pending: boolean, key: string): boolean {
  const [expired, expire] = useState<string>()
  useEffect(() => {
    if (!pending) {
      expire(undefined)
      return
    }
    const timer = setTimeout(() => expire(key), 10000)
    return () => clearTimeout(timer)
  }, [pending, key])
  return pending && expired !== key
}

function usePayment(selection: Selection): {
  standalone: boolean
  sellBtc: boolean
  lightning: boolean
  asset?: string
  pairKey: string
  rail: BitcoinRail
  invoice: boolean
  destination: string
  setInvoice(value: string): void
} {
  const { input, output, recipient } = selection
  const standalone = useIsOphisSwap()
  const sellBtc = input?.chainId === AdditionalTargetChainId.BITCOIN
  const lightning = useIsLightning(sellBtc ? input : output) && standalone
  const rail = lightning ? 'Lightning' : 'Bitcoin'
  const asset = standalone ? assetId(selection, sellBtc) : undefined
  const pairKey = String(asset) + ':' + sellBtc + ':' + rail
  const [bolt, setInvoice] = useState('')
  useEffect(() => setInvoice(''), [pairKey])
  const invoice = lightning && !sellBtc
  const destination = invoice ? bolt : (recipient ?? '')
  return { standalone, sellBtc, lightning, asset, pairKey, rail, invoice, destination, setInvoice }
}

function waitingForPrice(routes: ReturnType<typeof useRoutes>, price: Price, selection: Selection): boolean {
  if (routes.loading || (routes.route && !price.failed && !price.estimate)) return true
  return !!price.estimate && !!selection.comparing && !selection.alternative
}

export function useBitcoinQuote(selection: Selection): {
  standalone: boolean
  active: boolean
  supported: boolean
  comparing: boolean
  loading: boolean
  lightning: boolean
  invoice: boolean
  destination: string
  setInvoice(value: string): void
  valid: boolean
  price: Price
  pairKey: string
} {
  const { standalone, asset, sellBtc, rail, lightning, invoice, destination, setInvoice, pairKey } =
    usePayment(selection)
  const routes = useRoutes(asset, sellBtc, rail)
  const { sdk, catalog, loading, route } = routes
  const valid = !!(route && sdk?.destinationValid(route, destination))
  const units = rawAmount(selection)
  const price = usePrice(sdk, catalog, route, units, invoice ? destination : undefined)
  const comparing = useComparing(
    !lightning && !!units && waitingForPrice(routes, price, selection),
    pairKey + ':' + units + ':' + selection.recipient,
  )
  return {
    standalone,
    active: lightning || beatsBridge(price, selection),
    supported: !!route,
    comparing,
    loading,
    lightning,
    invoice,
    destination,
    setInvoice,
    valid,
    price,
    pairKey,
  }
}
