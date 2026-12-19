import { useEffect, useMemo, useState } from 'react'

import { QUOTE_TTL } from './bitcoinSwap.const'

import type { BitcoinEstimate, BitcoinRoute } from './bitcoinRates.service'
import type { Catalog, Rates } from './useBitcoinRoutes'

export interface Price {
  estimate?: BitcoinEstimate
  failed?: boolean
}

const emptyPrice: Price = {}

export function useBitcoinPrice(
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
  return current ?? emptyPrice
}
