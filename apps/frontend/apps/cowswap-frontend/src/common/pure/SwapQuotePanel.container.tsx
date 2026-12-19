import { type ReactNode, useContext } from 'react'

import type { Currency } from '@cowprotocol/currency'

import { Trans } from '@lingui/react/macro'
import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'
import { createPortal } from 'react-dom'

import { useIsLightning } from 'common/hooks/useIsLightning'
import { isNativeBitcoin } from 'common/state/bitcoinNetwork'

import * as styledEl from './SwapQuotePanel.styled'

function RouteAsset({ currency }: { currency?: Currency | null }): ReactNode {
  const lightning = useIsLightning(currency)
  if (isNativeBitcoin(currency)) return lightning ? 'BTC (Lightning)' : 'BTC (on-chain)'
  return currency?.symbol ?? '—'
}

export interface QuotePanelProps {
  sell?: Currency | null
  buy?: Currency | null
  metrics?: ReactNode
  routeChoice?: ReactNode
  provider?: ReactNode
}

export function QuotePanel({
  sell,
  buy,
  metrics,
  routeChoice,
  provider,
  auction,
  children: details,
}: QuotePanelProps & { auction?: ReactNode; children: ReactNode }): ReactNode {
  const panel = useContext(SwapQuotePanelContext)
  if (!panel)
    return (
      <>
        {routeChoice}
        {details}
      </>
    )
  return (
    <>
      {metrics ? details : null}
      {createPortal(
        <styledEl.Panel aria-label="Swap route and quote">
          {auction ?? (
            <section>
              <h2>
                <Trans>Route</Trans>
              </h2>
              <p>
                <RouteAsset currency={sell} /> → <RouteAsset currency={buy} />
              </p>
              {provider}
              {routeChoice}
            </section>
          )}
          <section className="breakdown">
            {metrics || ((!sell || !buy || sell.chainId !== buy.chainId) && details) || (
              <p>
                <Trans>No quote available.</Trans>
              </p>
            )}
          </section>
        </styledEl.Panel>,
        panel,
      )}
    </>
  )
}
