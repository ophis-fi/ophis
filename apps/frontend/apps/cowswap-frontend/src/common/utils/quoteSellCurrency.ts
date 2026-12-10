import { getWrappedToken } from '@cowprotocol/common-utils'
import { OrderKind } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'

export function quoteSellCurrency(sell: Currency, buy: Currency, kind?: OrderKind): Currency {
  return kind === OrderKind.BUY && sell.chainId === buy.chainId ? getWrappedToken(sell) : sell
}
