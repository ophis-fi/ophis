import type { ReactNode } from 'react'

import { CurrencyAmount } from '@cowprotocol/currency'

import { isNativeBitcoin } from 'common/state/bitcoinNetwork'

import { feeBreakdown } from './bitcoinFees.utils'
import { Routes } from './bitcoinSwap.styled'

import type { Selection, useBitcoinQuote } from './useBitcoinQuote'

function delivery(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return 'Delivery estimate unavailable'
  return 'Est. bridge time ' + (seconds < 60 ? Math.ceil(seconds) + ' sec' : Math.ceil(seconds / 60) + ' min')
}

export function BitcoinRoutes({
  quote,
  selection,
}: {
  quote: ReturnType<typeof useBitcoinQuote>
  selection: Selection
}): ReactNode {
  const { output, alternative, preview, alternativeProvider, seconds, bridgeFee } = selection
  const other = alternative ?? preview
  const { estimate } = quote.price
  if (!output || !other) return null
  const name =
    alternativeProvider && alternativeProvider.toLowerCase() !== 'near intents' ? alternativeProvider : 'NEAR Intents'
  const withdrawal = selection.withdrawal
  const cost =
    withdrawal && /^\d{1,27}$/.test(withdrawal) && !bridgeFee
      ? 'Withdrawal ' +
        (isNativeBitcoin(output)
          ? withdrawal + ' sats'
          : CurrencyAmount.fromRawAmount(output, withdrawal).toExact() + ' ' + output.symbol) +
        ' included'
      : bridgeFee?.currency.equals(output) && bridgeFee.greaterThan(0)
        ? 'Est. bridge cost ' + bridgeFee.toExact() + ' ' + output.symbol
        : 'Fees included in payout'
  if (!estimate)
    return (
      <small>
        {cost} · {delivery(seconds)}
        {quote.price.failed && ' · Satora quote unavailable'}
      </small>
    )
  const payout = CurrencyAmount.fromRawAmount(output, estimate.quote.net_target_amount)
  const primary = { name: 'Satora', payout, fees: feeBreakdown(estimate), timing: delivery() }
  const secondary = { name, payout: other, fees: cost, timing: delivery(seconds) }
  const rows = quote.active ? [primary, secondary] : [secondary, primary]
  return (
    <Routes aria-label="Bitcoin route comparison" role="group">
      <small>{alternative ? 'Estimated net payouts' : 'Preview · Net payouts'}</small>
      {rows.map((row) => (
        <div key={row.name} data-btc-route={row.name}>
          <div>
            <strong>{row.name}</strong>
            <strong>
              {row.payout.toExact()} {output.symbol}
            </strong>
          </div>
          <small>
            {row.fees} · {row.timing}
          </small>
        </div>
      ))}
      <small>Wallet gas and claim costs may apply.</small>
    </Routes>
  )
}
