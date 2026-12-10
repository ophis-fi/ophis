import { ReactNode } from 'react'

import { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { useUsdAmount } from 'modules/usdAmount'

import { TokenAmountDisplay } from 'common/pure/TokenAmountDisplay'

export function QuoteAmount({ value }: { value: CurrencyAmount<Currency> }): ReactNode {
  const usd = useUsdAmount(value)
  return <TokenAmountDisplay currencyAmount={value} usdValue={usd.value} displaySymbol hideTokenIcon />
}
