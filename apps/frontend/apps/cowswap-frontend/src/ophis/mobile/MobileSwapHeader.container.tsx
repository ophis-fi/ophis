import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { lazy, ReactNode, Suspense } from 'react'

import { CHAIN_INFO } from '@cowprotocol/common-const'
import { useFeatureFlags } from '@cowprotocol/common-hooks'
import { OphisNavigation as styledEl } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'

import { Trans } from '@lingui/react/macro'
import { solanaConnectionAtom } from 'entities/solana'
import { Compass, Handshake, Moon, Sun, UserRound } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router'

import { AccountElement } from 'legacy/components/Header/AccountElement'
import { useDarkModeManager } from 'legacy/state/user/hooks'

import { useAffiliateWallet } from 'modules/affiliate'
import { useInjectedWidgetParams } from 'modules/injectedWidget'
import { NetworkSelector } from 'modules/networkSelector'
import { parameterizeTradeRoute, TradeWidgetLinks, useTradeRouteContext } from 'modules/trade'

import { Routes } from 'common/constants/routes'
import { useNavigate } from 'common/hooks/useNavigate'

import { headerNetworkHostAtom, proSwapViewAtom } from './swapView.atoms'

import { isNativeSolanaSwapSearch, useIsOphisSwap } from '../hooks/useIsOphisSwap'
import { PRIVATE_SWAP_DOCUMENT } from '../privateSwap/privateSwapSession.utils'

const SolanaWalletPicker = lazy(() =>
  import('modules/nativeSolana').then((module) => ({ default: module.SolanaWalletPicker })),
)

function SolanaAccount(): ReactNode {
  const connection = useAtomValue(solanaConnectionAtom)
  if (!connection)
    return (
      <Suspense fallback={null}>
        <SolanaWalletPicker compact />
      </Suspense>
    )
  const address = connection.account.address
  return (
    <Link to={`${Routes.PROFILE}?network=solana`} data-solana-account title={address}>
      {address.slice(0, 4)}…{address.slice(-4)}
    </Link>
  )
}

export function MobileSwapHeader(): ReactNode {
  const { isOtcEnabled } = useFeatureFlags()
  const isSwap = useIsOphisSwap()
  const { pathname, search } = useLocation()
  const { hideNetworkSelector } = useInjectedWidgetParams()
  const { isSolana } = useAffiliateWallet()
  const nativeSolana =
    !PRIVATE_SWAP_DOCUMENT &&
    (isSwap
      ? isNativeSolanaSwapSearch(search)
      : (pathname === Routes.PROFILE || pathname === Routes.PARTNER) && isSolana)
  const navigate = useNavigate()
  const trade = useTradeRouteContext()
  const { chainId } = useWalletInfo()
  const explorerNetwork = nativeSolana ? '' : CHAIN_INFO[chainId]?.urlAlias || ''
  const [darkMode, toggleDarkMode] = useDarkModeManager()
  const setNetworkHost = useSetAtom(headerNetworkHostAtom)
  const [pro, setPro] = useAtom(proSwapViewAtom)

  function openView(nextPro: boolean): void {
    setPro(nextPro)
    if (!isSwap) void navigate(parameterizeTradeRoute(trade, Routes.SWAP, true))
  }

  return (
    <styledEl.Header data-testid="mobile-swap-header">
      <Link to="/" aria-label="Ophis home">
        <img src="/ophis-icon-mono-dark.svg" alt="" />
        <span>
          <Trans>Ophis</Trans>
        </span>
      </Link>
      <nav aria-label="Ophis">
        <TradeWidgetLinks navigation nativeSolana={nativeSolana} />
        {isOtcEnabled && (
          <NavLink to={Routes.OTC}>
            <Handshake size={16} aria-hidden="true" />
            OTC
          </NavLink>
        )}
        <NavLink to={nativeSolana ? `${Routes.PROFILE}?network=solana` : Routes.PROFILE}>
          <UserRound size={16} aria-hidden="true" />
          <span>
            <Trans>Profile</Trans>
          </span>
        </NavLink>
        <a href={`https://explorer.ophis.fi/${explorerNetwork}`}>
          <Compass size={16} aria-hidden="true" />
          <Trans>Explorer</Trans>
        </a>
      </nav>
      <styledEl.Tools>
        {!PRIVATE_SWAP_DOCUMENT && (
          <>
            {!nativeSolana && (
              <styledEl.ViewModes role="group" aria-label="Trading view">
                <button
                  type="button"
                  aria-pressed={pro !== true}
                  title={isSwap ? undefined : 'Open Trade in Lite'}
                  onClick={() => openView(false)}
                >
                  Lite
                </button>
                <button
                  type="button"
                  aria-pressed={pro === true}
                  title={isSwap ? undefined : 'Open Trade in Pro'}
                  onClick={() => openView(true)}
                >
                  Pro
                </button>
              </styledEl.ViewModes>
            )}
            <styledEl.ThemeButton
              type="button"
              aria-label="Dark theme"
              aria-pressed={darkMode}
              onClick={toggleDarkMode}
            >
              {darkMode ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </styledEl.ThemeButton>
            <styledEl.NetworkSlot ref={isSwap ? setNetworkHost : undefined} data-swap-network>
              {!isSwap && !hideNetworkSelector && <NetworkSelector nativeSolanaSelected={nativeSolana} />}
            </styledEl.NetworkSlot>
          </>
        )}
        {nativeSolana ? <SolanaAccount /> : <AccountElement showConnect={!PRIVATE_SWAP_DOCUMENT} />}
      </styledEl.Tools>
    </styledEl.Header>
  )
}
