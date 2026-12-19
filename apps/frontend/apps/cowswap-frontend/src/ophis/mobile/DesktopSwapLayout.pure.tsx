import { useAtomValue } from 'jotai'
import { lazy, ReactNode, Suspense, useState } from 'react'

import { useMediaQuery } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'
import { createPortal } from 'react-dom'

import * as styledEl from './DesktopSwapLayout.styled'
import { SwapBannerHostContext, SwapChartContext, SwapQuotePanelContext } from './swapQuotePanel.context'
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
  const [history, setHistory] = useState<HTMLDivElement | null>(null)
  const [quotePanel, setQuotePanel] = useState<HTMLDivElement | null>(null)
  const [bannerHost, setBannerHost] = useState<HTMLDivElement | null>(null)
  return (
    <SwapQuotePanelContext.Provider value={pro && wide ? quotePanel : null}>
      <SwapBannerHostContext.Provider value={pro && wide && quotePanel ? bannerHost : null}>
        <styledEl.Layout data-pro={(pro && wide) || undefined}>
          {pro && showChart && <styledEl.History className="history" ref={setHistory} />}
          <SwapChartContext.Provider
            value={
              history &&
              ((sell, buy) =>
                createPortal(
                  <>
                    <Suspense fallback={null}>
                      <PriceChart sell={sell} buy={buy} />
                    </Suspense>
                    <p>
                      <Trans>Price history is unavailable for this token.</Trans>
                    </p>
                  </>,
                  history,
                ))
            }
          >
            <div className="trade-ticket">{children}</div>
          </SwapChartContext.Provider>
          {pro && wide && <div className="quote-panel" ref={setQuotePanel} />}
          {pro && wide && <div className="swap-banners" ref={setBannerHost} />}
        </styledEl.Layout>
      </SwapBannerHostContext.Provider>
    </SwapQuotePanelContext.Provider>
  )
}
