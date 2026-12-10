import { useAtomValue } from 'jotai'
import { lazy, ReactNode, Suspense, useState } from 'react'

import { useMediaQuery } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'

import * as styledEl from './DesktopSwapLayout.styled'
import { SwapBannerHostContext, SwapQuotePanelContext } from './swapQuotePanel.context'
import { proSwapViewAtom } from './swapView.atoms'

import { PRIVATE_SWAP_DOCUMENT } from '../privateSwap/privateSwapSession.utils'

const PriceChart = lazy(() => import('../components/PriceChart').then(({ PriceChart }) => ({ default: PriceChart })))

export function DesktopSwapLayout({
  children,
  nativeSolana,
}: {
  children: ReactNode
  nativeSolana?: boolean
}): ReactNode {
  const pro = useAtomValue(proSwapViewAtom) === true && !PRIVATE_SWAP_DOCUMENT && !nativeSolana
  const wide = useMediaQuery('(min-width: 720px)')
  const showChart = useMediaQuery('(min-width: 1100px)')
  const [quotePanel, setQuotePanel] = useState<HTMLDivElement | null>(null)
  const [bannerHost, setBannerHost] = useState<HTMLDivElement | null>(null)
  return (
    <SwapQuotePanelContext.Provider value={pro && wide ? quotePanel : null}>
      <SwapBannerHostContext.Provider value={pro && wide && quotePanel ? bannerHost : null}>
        <styledEl.Layout data-pro={(pro && wide) || undefined}>
          {pro && showChart && (
            <styledEl.History className="history">
              <Suspense fallback={null}>
                <PriceChart />
              </Suspense>
              <p>
                <Trans>Price history is unavailable for this token.</Trans>
              </p>
            </styledEl.History>
          )}
          <div className="trade-ticket">{children}</div>
          {pro && wide && <div className="quote-panel" ref={setQuotePanel} />}
          {pro && wide && <div className="swap-banners" ref={setBannerHost} />}
        </styledEl.Layout>
      </SwapBannerHostContext.Provider>
    </SwapQuotePanelContext.Provider>
  )
}
