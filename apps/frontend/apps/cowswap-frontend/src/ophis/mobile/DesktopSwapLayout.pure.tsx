import { createContext, lazy, ReactNode, Suspense, useState } from 'react'

import { useMediaQuery } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import styled from 'styled-components/macro'

import { PRIVATE_SWAP_DOCUMENT } from '../privateSwap/privateSwapSession.utils'
import { proSwapViewAtom } from './swapView.atoms'

const PriceChart = lazy(() => import('../components/PriceChart').then(({ PriceChart }) => ({ default: PriceChart })))

export const SwapQuotePanelContext = createContext<HTMLDivElement | null>(null)

const Layout = styled.div`
  display: grid;
  align-content: safe center;
  align-items: start;
  justify-content: center;
  width: 100%;
  flex: 1;
  grid-template-columns: minmax(0, 440px);
  gap: 16px;
  padding: 8px 0 16px;
  > * {
    min-width: 0;
  }
  &[data-pro]:has(.quote-panel:not(:empty)) {
    max-width: 1360px;
    grid-template-columns: minmax(0, 1fr) 420px minmax(0, 1fr);
  }
  .quote-panel:empty,
  &:has(.quote-panel:empty) .history {
    display: none;
  }
  &:has([data-picker-open]) .quote-panel {
    visibility: hidden;
  }
  @media (max-width: 1099px) {
    &[data-pro]:has(.quote-panel:not(:empty)) {
      max-width: 940px;
      grid-template-columns: 420px minmax(0, 1fr);
    }
  }
`

const History = styled.div`
  width: 100%;
  & > p {
    padding: 20px;
    margin: 0;
    border: 1px solid ${({ theme }) => theme.border};
    border-radius: 16px;
    background: ${({ theme }) => theme.paper};
    color: ${({ theme }) => theme.text};
  }
  & > aside + p {
    display: none;
  }
`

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
      <Layout data-pro={(pro && wide) || undefined}>
        {pro && showChart && (
          <History className="history">
            <Suspense fallback={null}>
              <PriceChart />
            </Suspense>
            <p>
              <Trans>Price history is unavailable for this token.</Trans>
            </p>
          </History>
        )}
        <div>{children}</div>
        {pro && wide && <div className="quote-panel" ref={setQuotePanel} />}
      </Layout>
    </SwapQuotePanelContext.Provider>
  )
}
