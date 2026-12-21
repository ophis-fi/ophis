import { useAtomValue } from 'jotai'
import type { ReactNode } from 'react'

import type { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { FiatAmount } from '@cowprotocol/ui'

import { atomWithQuery } from 'jotai-tanstack-query'

import { TokenAmountDisplay } from 'common/pure/TokenAmountDisplay'

import { getBitcoinUsdPrice } from './apis/getDefillamaUsdPrice'

const bitcoinUsdPriceAtom = atomWithQuery(() => ({
  queryKey: ['bitcoin-usd'],
  queryFn: getBitcoinUsdPrice,
  refetchInterval: 60000,
  staleTime: 30000,
  retry: false,
}))

type BitcoinValueProps = { amount: CurrencyAmount<Currency>; withToken?: boolean }

// BTC has no wrapped token or USD settlement token here. This reference price is for display only.
export function BitcoinFiatValue({ amount, withToken }: BitcoinValueProps): ReactNode {
  const { data: price, error, isLoading } = useAtomValue(bitcoinUsdPriceAtom)
  const dollars = !error && price ? price.multiply(amount.quotient).divide(100_000_000) : null
  if (withToken)
    return <TokenAmountDisplay currencyAmount={amount} usdValue={dollars} displaySymbol hideTokenIcon fullPrecision />
  if (isLoading) return null
  if (!dollars || !price) return <small>USD price unavailable</small>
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
