import { lazy, ReactNode, Suspense } from 'react'

import { useFeatureFlags } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Compass, Handshake, Moon, Sun, UserRound } from 'lucide-react'
import { solanaConnectionAtom } from 'entities/solana'
import { Link, NavLink, useLocation } from 'react-router'

import { useDarkModeManager } from 'legacy/state/user/hooks'
import { AccountElement } from 'legacy/components/Header/AccountElement'

import { TradeWidgetLinks } from 'modules/trade'

import { Routes } from 'common/constants/routes'

import { isNativeSolanaSwapSearch, useIsOphisSwap } from '../hooks/useIsOphisSwap'
import { PRIVATE_SWAP_DOCUMENT } from '../privateSwap/privateSwapSession.utils'
import * as styledEl from './MobileSwapHeader.styled'
import { headerNetworkHostAtom, proSwapViewAtom } from './swapView.atoms'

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

export function MobileSwapHeader({ children }: { children?: ReactNode }): ReactNode {
  const { isOtcEnabled } = useFeatureFlags()
  const isSwap = useIsOphisSwap()
  const { search } = useLocation()
  const nativeSolana = isSwap && !PRIVATE_SWAP_DOCUMENT && isNativeSolanaSwapSearch(search)
  const [darkMode, toggleDarkMode] = useDarkModeManager()
  const setNetworkHost = useSetAtom(headerNetworkHostAtom)
  const [pro, setPro] = useAtom(proSwapViewAtom)
  return (
    <styledEl.Header data-testid="mobile-swap-header">
      <Link to="/" aria-label="Ophis home">
        <img src="/ophis-icon-mono-dark.svg" alt="" />
        <span>
          <Trans>Ophis</Trans>
        </span>
      </Link>
      <nav aria-label="Ophis">
        <TradeWidgetLinks navigation />
        {isOtcEnabled && (
          <NavLink to={Routes.OTC}>
            <Handshake size={16} aria-hidden="true" />
            OTC
          </NavLink>
        )}
        <NavLink to={Routes.PROFILE}>
          <UserRound size={16} aria-hidden="true" />
          <span>
            <Trans>Profile</Trans>
          </span>
        </NavLink>
        <a href="https://explorer.ophis.fi">
          <Compass size={16} aria-hidden="true" />
          <Trans>Explorer</Trans>
        </a>
      </nav>
      <styledEl.Tools>
        {isSwap && !PRIVATE_SWAP_DOCUMENT && (
          <>
            {!nativeSolana && (
              <styledEl.ViewModes role="group" aria-label="Trading view">
                <button type="button" aria-pressed={pro !== true} onClick={() => setPro(false)}>
                  Lite
                </button>
                <button type="button" aria-pressed={pro === true} onClick={() => setPro(true)}>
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
            <styledEl.NetworkSlot ref={setNetworkHost} data-swap-network />
          </>
        )}
        {children ??
          (nativeSolana ? <SolanaAccount /> : <AccountElement showConnect={isSwap && !PRIVATE_SWAP_DOCUMENT} />)}
      </styledEl.Tools>
    </styledEl.Header>
  )
}
