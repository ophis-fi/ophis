import { lazy, ReactNode, Suspense } from 'react'

import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import styled from 'styled-components/macro'

import { PRIVATE_SWAP_DOCUMENT } from '../privateSwap/privateSwapSession.utils'
import { proSwapViewAtom } from './swapView.atoms'

const PriceChart = lazy(() => import('../components/PriceChart').then(({ PriceChart }) => ({ default: PriceChart })))

const Layout = styled.div<{ $pro: boolean }>`
  display: grid;
  align-content: safe center;
  width: min(100%, ${({ $pro }) => ($pro ? '960px' : '520px')});
  grid-template-columns: ${({ $pro }) => ($pro ? 'minmax(0, .85fr) minmax(0, 1.15fr)' : 'minmax(0, 1fr)')};
  column-gap: 22px;
  align-items: start;
  min-height: calc(100svh - 200px);
  margin: 0 auto;
  padding: 32px 0;
  > div {
    min-width: 0;
  }
  > h1 {
    grid-column: ${({ $pro }) => ($pro ? 2 : 1)};
    margin: 0 0 12px;
    color: ${({ theme }) => theme.text};
    font: 550 20px/1.2 var(--ophis-font-body);
    letter-spacing: -0.025em;
  }
  @media (max-width: 720px), (pointer: coarse) and (max-height: 500px) {
    grid-template-columns: minmax(0, 1fr);
    max-width: 520px;
    min-height: auto;
    .history {
      grid-row: 3;
      margin-top: 16px;
    }
    padding: 0;
    > h1 {
      display: none;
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

export function DesktopSwapLayout({ children }: { children: ReactNode }): ReactNode {
  const pro = useAtomValue(proSwapViewAtom) === true && !PRIVATE_SWAP_DOCUMENT
  return (
    <Layout $pro={pro}>
      <h1>
        <Trans>Swap</Trans>
      </h1>
      {pro && (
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
    </Layout>
  )
}
