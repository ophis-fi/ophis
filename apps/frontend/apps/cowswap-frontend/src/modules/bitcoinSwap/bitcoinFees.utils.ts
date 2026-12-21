import { formatUnits } from 'viem'

import type { BitcoinEstimate } from './bitcoinRates.service'

export function feeBreakdown({ quote, route }: BitcoinEstimate): string {
  const network = quote.network_fee + quote.gasless_network_fee
  const bridge = quote.bridge_fee
    ? ' · Bridge ' + formatUnits(BigInt(quote.bridge_fee), 6) + ' ' + route.coin.symbol
    : ''
  return 'Protocol ' + quote.protocol_fee + ' sats · Network ' + network + ' sats' + bridge
}
