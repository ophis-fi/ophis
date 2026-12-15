import type { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'

export function SunriseNotice({ error }: { error: unknown }): ReactNode {
  switch (error instanceof Error && error.message) {
    case 'address_blocked':
      return <Trans>Sunrise does not allow this wallet to trade this stock.</Trans>
    case 'wallet_review_failed':
      return <Trans>Ophis could not complete wallet approval. Request a fresh quote.</Trans>
    case 'unsupported_order':
      return <Trans>Ophis could not verify the Sunrise order. No signature was requested.</Trans>
    case 'geo_blocked':
      return <Trans>Sunrise stock prices are unavailable in your region.</Trans>
    case 'market_closed':
      return <Trans>The stock market is closed.</Trans>
    case 'trading_paused':
    case 'trading_halted':
      return <Trans>Trading in this stock is paused.</Trans>
    case 'amount_too_small':
    case 'amount_too_large':
    case 'amount_not_on_step':
      return <Trans>Sunrise cannot quote this amount. Try a different size.</Trans>
    case 'rate_limited':
    case 'verification_rate_limited':
      return <Trans>Too many price requests. Try again in a minute.</Trans>
    case 'no_liquidity':
      return <Trans>Sunrise has no stock quote for this amount right now.</Trans>
    default:
      return <Trans>Sunrise prices are temporarily unavailable.</Trans>
  }
}
