import { getCurrencyAddress, getWrappedToken } from '@cowprotocol/common-utils'
import { areAddressesEqual, OrderKind } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'

export function quoteSellCurrency(sell: Currency, buy: Currency, kind?: OrderKind): Currency {
  return kind === OrderKind.BUY && sell.chainId === buy.chainId ? getWrappedToken(sell) : sell
}

// ETH-flow sends native currency into the contract but the settlement and quote can identify WETH.
export function reportedSellCurrency(selected: Currency, reportedAddress?: string): Currency {
  const wrapped = getWrappedToken(selected)
  return reportedAddress && areAddressesEqual(getCurrencyAddress(wrapped), reportedAddress) ? wrapped : selected
}
