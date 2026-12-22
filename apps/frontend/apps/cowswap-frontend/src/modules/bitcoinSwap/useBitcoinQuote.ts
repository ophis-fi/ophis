import { useMemo } from 'react'

import type { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { useBitcoinComparison } from './useBitcoinComparison'
import { useBitcoinPayment } from './useBitcoinPayment'
import { useBitcoinPrice, type Price } from './useBitcoinPrice'
import { useBitcoinRoutes } from './useBitcoinRoutes'

export interface Selection {
  input?: Currency | null
  output?: Currency | null
  amount?: CurrencyAmount<Currency> | null
  recipient?: string | null
  balance?: CurrencyAmount<Currency> | null
  alternative?: CurrencyAmount<Currency> | null
  alternativeProvider?: string
  seconds?: number
  bridgeFee?: CurrencyAmount<Currency> | null
  withdrawal?: string
  preview?: CurrencyAmount<Currency> | null
  disabled?: boolean
  comparing?: boolean
}

function rawAmount({ input, amount }: Selection): bigint | undefined {
  if (input && amount?.currency.equals(input) && amount.greaterThan(0)) return BigInt(amount.quotient.toString())
  return
}

function beatsBridge({ estimate }: Price, { output, alternative, preview }: Selection, valid: boolean): boolean {
  if (!estimate || !output) return false
  // A dry price must never displace a route the customer can already review.
  const other = alternative ?? (valid ? undefined : preview)
  return !other?.currency.equals(output) || other.lessThan(estimate.quote.net_target_amount)
}

function waitingForPrice(routes: ReturnType<typeof useBitcoinRoutes>, price: Price, selection: Selection): boolean {
  if (routes.loading || (routes.route && !price.failed && !price.estimate)) return true
  return !!price.estimate && !!selection.comparing && !selection.alternative && !selection.preview
}

export function useBitcoinQuote(selection: Selection): {
  directRoutes: boolean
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
  const { directRoutes, asset, sellBtc, rail, lightning, invoice, destination, setInvoice, pairKey } =
    useBitcoinPayment(selection)
  const routes = useBitcoinRoutes(asset, sellBtc, rail)
  const { sdk, catalog, loading, route } = routes
  const valid = !!(route && sdk?.destinationValid(route, destination))
  const units = rawAmount(selection)
  const price = useBitcoinPrice(sdk, catalog, route, units, invoice ? destination : undefined)
  const comparing = useBitcoinComparison(
    directRoutes && !lightning && !!units && waitingForPrice(routes, price, selection),
    pairKey + ':' + units + ':' + selection.recipient,
  )
  const active = directRoutes && (lightning || beatsBridge(price, selection, valid))
  const supported = !!route
  return useMemo(
    () => ({
      directRoutes,
      active,
      supported,
      comparing,
      loading,
      lightning,
      invoice,
      destination,
      setInvoice,
      valid,
      price,
      pairKey,
    }),
    [
      directRoutes,
      active,
      supported,
      comparing,
      loading,
      lightning,
      invoice,
      destination,
      setInvoice,
      valid,
      price,
      pairKey,
    ],
  )
}
