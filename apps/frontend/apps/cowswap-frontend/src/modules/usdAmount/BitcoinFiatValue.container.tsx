import type { ReactNode } from 'react'

import type { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { FiatAmount } from '@cowprotocol/ui'

import useSWR from 'swr'

import { getBitcoinUsdPrice } from './apis/getDefillamaUsdPrice'

// BTC has no wrapped token or USD settlement token here. This reference price is for display only.
export function BitcoinFiatValue({ amount }: { amount: CurrencyAmount<Currency> }): ReactNode {
  const {
    data: price,
    error,
    isLoading,
  } = useSWR('bitcoin-usd', getBitcoinUsdPrice, {
    refreshInterval: 60000,
    dedupingInterval: 30000,
    shouldRetryOnError: false,
  })
  if (isLoading) return null
  if (error || !price) return <small>USD price unavailable</small>
  const dollars = price.multiply(amount.quotient).divide(100_000_000)
  return (
    <div aria-label="Bitcoin value in USD">
      <FiatAmount amount={dollars} />{' '}
      <small>
        {' '}
        · 1 BTC <FiatAmount amount={price} />
      </small>
    </div>
  )
}
