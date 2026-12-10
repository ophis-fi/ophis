import { lazy, ReactNode, Suspense, useState } from 'react'

import { useMediaQuery } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'

import { PRIVATE_SWAP_DOCUMENT } from '../privateSwap/privateSwapSession.utils'
import { SwapQuotePanelContext } from './swapQuotePanel.context'
import * as styledEl from './DesktopSwapLayout.styled'
import { proSwapViewAtom } from './swapView.atoms'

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
  return (
    <SwapQuotePanelContext.Provider value={pro && wide ? quotePanel : null}>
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
        <div>{children}</div>
        {pro && wide && <div className="quote-panel" ref={setQuotePanel} />}
      </styledEl.Layout>
    </SwapQuotePanelContext.Provider>
  )
}
