import { getCurrencyAddress } from '@cowprotocol/common-utils'
import { areAddressesEqual, OrderKind, QuoteAndPost } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { quoteSellCurrency } from 'common/utils/quoteSellCurrency'

import { getIsFastQuote } from './getIsFastQuote'
import { isQuoteExpired } from './quoteDeadline'

import type { TradeQuoteState } from '../state/tradeQuoteAtom'

export function currentQuoteResponse(
  state: TradeQuoteState,
  hide: boolean,
  sell: Currency | null | undefined,
  buy: Currency | null | undefined,
  input: CurrencyAmount<Currency> | null | undefined,
  output: CurrencyAmount<Currency> | null | undefined,
  kind: OrderKind | undefined,
): QuoteAndPost['quoteResults']['quoteResponse'] | undefined {
  const { quote } = state
  const amount = kind === OrderKind.SELL ? input : output
  if (!quote || !sell || !buy || !amount) return undefined
  if (
    [hide, state.hasParamsChanged, state.error, getIsFastQuote(state.fetchParams), isQuoteExpired(state)].some(Boolean)
  )
    return undefined
  const { tradeParameters, quoteResponse, orderTypedData } = quote.quoteResults
  const expires = Date.parse(quoteResponse.expiration)
  const currency = kind === OrderKind.SELL ? sell : buy
  const matches = [
    sell.chainId === buy.chainId,
    Number(orderTypedData.domain.chainId) === sell.chainId,
    amount.currency.equals(currency),
    tradeParameters.amount === amount.quotient.toString(),
    tradeParameters.kind === kind,
    areAddressesEqual(quoteResponse.quote.sellToken, getCurrencyAddress(quoteSellCurrency(sell, buy, kind))),
    areAddressesEqual(quoteResponse.quote.buyToken, getCurrencyAddress(buy)),
    Number.isFinite(expires) && expires > Date.now(),
  ]
  return matches.every(Boolean) ? quoteResponse : undefined
}
