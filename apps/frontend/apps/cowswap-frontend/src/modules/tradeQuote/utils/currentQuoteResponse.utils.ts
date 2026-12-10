import { getCurrencyAddress } from '@cowprotocol/common-utils'
import { areAddressesEqual, OrderKind, QuoteAndPost } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { reportedSellCurrency } from 'common/utils/quoteSellCurrency.utils'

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
  if ([hide, state.hasParamsChanged, state.error, getIsFastQuote(state.fetchParams)].some(Boolean)) return undefined
  const { tradeParameters, quoteResponse, orderTypedData } = quote.quoteResults
  const currency = kind === OrderKind.SELL ? sell : buy
  const matches = [
    sell.chainId === buy.chainId,
    Number(orderTypedData.domain.chainId) === sell.chainId,
    amount.currency.equals(currency),
    tradeParameters.amount === amount.quotient.toString(),
    tradeParameters.kind === kind,
    areAddressesEqual(
      quoteResponse.quote.sellToken,
      getCurrencyAddress(reportedSellCurrency(sell, quoteResponse.quote.sellToken)),
    ),
    areAddressesEqual(quoteResponse.quote.buyToken, getCurrencyAddress(buy)),
    quoteIsCurrent(state, quoteResponse.expiration),
  ]
  return matches.every(Boolean) ? quoteResponse : undefined
}

function quoteIsCurrent(state: TradeQuoteState, expiration: string): boolean {
  const time = Date.parse(expiration)
  return Number.isFinite(time) && !(isQuoteExpired(state) ?? time <= Date.now())
}
