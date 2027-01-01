import { type ReactNode, useEffect, useMemo, useState } from 'react'

import { initPixelAnalytics, useAnalyticsReporter, useCowAnalytics, WebVitalsAnalytics } from '@cowprotocol/analytics'
import { isInjectedWidget } from '@cowprotocol/common-utils'
import { useWalletDetails, useWalletInfo } from '@cowprotocol/wallet'

import { OphisFooter } from 'ophis/components/OphisFooter'
import { ScrollToTop } from 'ophis/components/ScrollToTop'
import { useIsOphisSwap } from 'ophis/hooks/useIsOphisSwap'
import { useOphisWalletFlag } from 'ophis/hooks/useOphisWalletFlag'
import { MobileSwapHeader } from 'ophis/mobile/MobileSwapHeader.container'
import { MobileSwapTheme } from 'ophis/mobile/MobileSwapTheme.container'
import { useLocation } from 'react-router'
import styled from 'styled-components/macro'

// Ophis: route-aware chrome.
//   /          → direct swap redirect, preserving entry parameters.
//   anywhere   → Ophis header (wordmark + wallet controls) + Ophis footer.
// Cowswap's AppMenu, hiring banner, cow scene, snowfall, AMM banner are
// dropped wholesale. See apps/frontend/.ophis-divergences.md.

import { URLWarning } from 'legacy/components/Header/URLWarning'

import { OrdersPanel } from 'modules/account'
import { useInjectedWidgetMetaData } from 'modules/injectedWidget'
import { useInitializeUtm } from 'modules/utm'

import { InvalidLocalTimeWarning } from 'common/containers/InvalidLocalTimeWarning'
import { useCustomTheme } from 'common/hooks/useCustomTheme'
import { useGetMarketDimension } from 'common/hooks/useGetMarketDimension'

import { RecoveryBanner } from './RecoveryBanner'

import { PageBackgroundContext, PageBackgroundVariant } from '../../contexts/PageBackgroundContext'
import * as styledEl from '../App/styled'

// Initialize static analytics instance
const pixel = initPixelAnalytics()

// Ophis body wrapper — neutral dark surface for cowswap routes
// after we strip the upstream chrome. The cowswap swap-form internals
// keep their own card backgrounds; this just paints what's around them.
const OphisBodyWrapper = styled.div`
  flex: 1 1 auto;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding: 56px 16px 64px;
  background: ${({ theme }) => theme.background};
  color: ${({ theme }) => theme.text};

  @media (max-width: 720px) {
    padding: 20px 12px 32px;
  }

  ${({ theme }) => theme.isOphisMobileSwap && `padding: 8px 16px;`}

  & > * {
    margin: 0 auto;
  }
`

interface AppContainerProps {
  children: ReactNode | ReactNode[]
}

/**
 * Subdomain → content map. Both subdomains share the same CF Pages
 * project (`greg`) which serves the cowswap-frontend SPA at root for
 * every host. To present different content per subdomain WITHOUT
 * separate Pages projects, we redirect at the SPA shell on first
 * paint:
 *   - `docs.ophis.fi/*`     → `/docs/` (static HTML served by CF Pages)
 *   - `business.ophis.fi/*` → `/business/` (static HTML in public/business/)
 *
 * The redirect preserves the subdomain in the URL bar. Future upgrade
 * path: when docs/business get their own CF Pages projects (own git
 * deploy + own content), this hook becomes a no-op + the projects
 * serve their roots directly.
 */
const SUBDOMAIN_ROUTING: Record<string, string> = {
  'docs.ophis.fi': '/docs/',
  'business.ophis.fi': '/business/',
}

function useSubdomainRedirect(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return
    const target = SUBDOMAIN_ROUTING[window.location.hostname]
    // Only redirect if (a) we're on a known subdomain, AND (b) we're
    // currently at the root path — once redirected to e.g. /docs/, the
    // path is no longer `/` and this hook becomes a no-op on subsequent
    // navigations.
    if (target && window.location.pathname === '/') {
      window.location.replace(target)
    }
  }, [])
}

export function AppContainer({ children }: AppContainerProps): ReactNode {
  useSubdomainRedirect()
  const isOphisSwap = useIsOphisSwap()
  const { pathname } = useLocation()
  const { chainId, account } = useWalletInfo()
  const { walletName } = useWalletDetails()
  const cowAnalytics = useCowAnalytics()
  const webVitals = useMemo(() => new WebVitalsAnalytics(cowAnalytics), [cowAnalytics])

  useAnalyticsReporter({
    account,
    chainId,
    walletName,
    cowAnalytics,
    pixelAnalytics: pixel,
    webVitalsAnalytics: webVitals,
    marketDimension: useGetMarketDimension() || undefined,
    injectedWidgetAppId: useInjectedWidgetMetaData()?.appCode,
  })

  useOphisWalletFlag(!!account)
  useInitializeUtm()
  const isInjectedWidgetMode = isInjectedWidget()
  const isStandaloneLanding = pathname === '/' && !isInjectedWidgetMode
  const [pageBackgroundVariant, setPageBackgroundVariant] = useState<PageBackgroundVariant>('default')
  const [pageScene, setPageScene] = useState<ReactNode | null>(null)

  const customTheme = useCustomTheme()
  const pageBackgroundValue = useMemo(
    () => ({
      variant: pageBackgroundVariant,
      setVariant: setPageBackgroundVariant,
      scene: pageScene,
      setScene: setPageScene,
    }),
    [pageBackgroundVariant, pageScene],
  )

  // The root redirect renders no page chrome while resolving the swap route.
  if (isStandaloneLanding) {
    return (
      <PageBackgroundContext.Provider value={pageBackgroundValue}>
        <ScrollToTop />
        <styledEl.AppWrapper>{children}</styledEl.AppWrapper>
      </PageBackgroundContext.Provider>
    )
  }

  // Injected-widget mode is host-controlled — render minimal shell.
  if (isInjectedWidgetMode) {
    return (
      <PageBackgroundContext.Provider value={pageBackgroundValue}>
        <styledEl.AppWrapper>
          <styledEl.BodyWrapper customTheme={customTheme} backgroundVariant={pageBackgroundVariant}>
            {children}
            <styledEl.Marginer />
          </styledEl.BodyWrapper>
        </styledEl.AppWrapper>
      </PageBackgroundContext.Provider>
    )
  }

  // Every other route: Ophis chrome wrapping cowswap's body.
  return (
    <MobileSwapTheme>
      <PageBackgroundContext.Provider value={pageBackgroundValue}>
        <ScrollToTop />
        <styledEl.AppWrapper>
          <URLWarning />
          <RecoveryBanner />
          <InvalidLocalTimeWarning />

          <OrdersPanel />

          <MobileSwapHeader />

          <OphisBodyWrapper>
            {children}
            {!isOphisSwap && <styledEl.Marginer />}
          </OphisBodyWrapper>

          <OphisFooter compact={isOphisSwap} />
        </styledEl.AppWrapper>
      </PageBackgroundContext.Provider>
    </MobileSwapTheme>
  )
}
