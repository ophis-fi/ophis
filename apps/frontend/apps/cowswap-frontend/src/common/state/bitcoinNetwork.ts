import { createContext } from 'react'

import { NATIVE_CURRENCIES, USDC_INK, USDC_LINEA } from '@cowprotocol/common-const'
import { AdditionalTargetChainId } from '@cowprotocol/cow-sdk'
import type { Currency } from '@cowprotocol/currency'

export type BitcoinNetwork = 'Bitcoin' | 'Lightning'

// Both use BTC units. The payment network is local to the swap, never a synthetic chain or token address.
export const BitcoinNetworkContext = createContext<readonly [BitcoinNetwork, (value: BitcoinNetwork) => void] | null>(
  null,
)

export function isNativeBitcoin(currency?: Currency | null): boolean {
  return !!currency && currency.decimals === 8 && NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN].equals(currency)
}

export const BITCOIN_CCTP_TOKENS = [USDC_INK, USDC_LINEA]

// These native USDC routes fund the Bitcoin swap through CCTP, independently of CoW bridge sources.
export function isBitcoinCctpToken(token?: Currency | null): boolean {
  return !!token?.isToken && token.decimals === 6 && BITCOIN_CCTP_TOKENS.some((coin) => coin.equals(token))
}
