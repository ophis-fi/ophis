import { useContext } from 'react'

import type { Currency } from '@cowprotocol/currency'

import { BitcoinNetworkContext, isNativeBitcoin } from '../state/bitcoinNetwork'

export function useIsLightning(currency?: Currency | null): boolean {
  return useContext(BitcoinNetworkContext)?.[0] === 'Lightning' && isNativeBitcoin(currency)
}
