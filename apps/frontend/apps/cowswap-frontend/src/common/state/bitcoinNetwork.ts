import { createContext, useContext } from 'react'

import { NATIVE_CURRENCIES } from '@cowprotocol/common-const'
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

export function useIsLightning(currency?: Currency | null): boolean {
  return useContext(BitcoinNetworkContext)?.[0] === 'Lightning' && isNativeBitcoin(currency)
}
