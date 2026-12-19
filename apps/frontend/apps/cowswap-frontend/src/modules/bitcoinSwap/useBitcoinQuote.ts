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
  preview?: CurrencyAmount<Currency> | null
  disabled?: boolean
  comparing?: boolean
}

function rawAmount({ input, amount }: Selection): bigint | undefined {
  if (input && amount?.currency.equals(input) && amount.greaterThan(0)) return BigInt(amount.quotient.toString())
  return
}

function beatsBridge({ estimate }: Price, { output, alternative }: Selection): boolean {
  if (!estimate || !output) return false
  return !alternative?.currency.equals(output) || alternative.lessThan(estimate.quote.net_target_amount)
}

function waitingForPrice(routes: ReturnType<typeof useBitcoinRoutes>, price: Price, selection: Selection): boolean {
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
    useBitcoinPayment(selection)
  const routes = useBitcoinRoutes(asset, sellBtc, rail)
  const { sdk, catalog, loading, route } = routes
  const valid = !!(route && sdk?.destinationValid(route, destination))
  const units = rawAmount(selection)
  const price = useBitcoinPrice(sdk, catalog, route, units, invoice ? destination : undefined)
  const comparing = useBitcoinComparison(
    !lightning && !!units && waitingForPrice(routes, price, selection),
    pairKey + ':' + units + ':' + selection.recipient,
  )
  const active = lightning || beatsBridge(price, selection)
  const supported = !!route
  return useMemo(
    () => ({
      standalone,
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
      standalone,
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
