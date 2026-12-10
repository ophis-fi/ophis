import { ReactNode } from 'react'

import { useFeatureFlags } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'
import { useAtom, useSetAtom } from 'jotai'
import { Compass, Handshake, Moon, Sun, UserRound } from 'lucide-react'
import { Link, NavLink } from 'react-router'
import styled from 'styled-components/macro'

import { useDarkModeManager } from 'legacy/state/user/hooks'
import { AccountElement } from 'legacy/components/Header/AccountElement'

import { TradeWidgetLinks } from 'modules/trade'

import { Routes } from 'common/constants/routes'

import { useIsOphisSwap } from '../hooks/useIsOphisSwap'
import { PRIVATE_SWAP_DOCUMENT } from '../privateSwap/privateSwapSession.utils'
import { headerNetworkHostAtom, proSwapViewAtom } from './swapView.atoms'

const Header = styled.header`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 8px 20px;
  margin: 0 auto;
  background: ${({ theme }) => theme.background};
  > a {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: ${({ theme }) => theme.text};
    text-decoration: none;
    font-size: 15px;
  }
  nav {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    margin-inline: auto;
    border: 1px solid ${({ theme }) => theme.border};
    border-radius: 24px;
    background: ${({ theme }) => theme.bg2};
  }
  nav > div {
    gap: inherit;
    padding: 0;
    background: transparent;
  }
  nav a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    border: 0;
    border-bottom: 1px solid transparent;
    background: transparent;
    border-radius: 20px;
    color: ${({ theme }) => (theme.darkMode ? theme.text4 : '#686d78')};
    text-decoration: none;
    font-size: 14px;
    padding: 8px 12px;
  }
  nav a[aria-current='page'] {
    color: ${({ theme }) => theme.text};
    background: ${({ theme }) => theme.paper};
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }
  nav .lucide {
    flex: none;
  }
  @media (max-width: 1150px), (pointer: coarse) and (max-height: 500px) {
    flex-wrap: wrap;
    nav {
      flex: 1 0 100%;
      order: 3;
      justify-content: center;
      gap: 4px;
      margin: 0;
    }
  }
  @media (max-width: 720px), (pointer: coarse) and (max-height: 500px) {
    padding: 8px 12px;
    gap: 4px;
    nav {
      flex-wrap: wrap;
      gap: 0;
      border: 0;
      background: transparent;
    }
    nav > div {
      display: contents;
    }
    nav a {
      flex-direction: column;
      justify-content: center;
      gap: 3px;
      min-width: 44px;
      min-height: 44px;
      padding: 4px;
      font-size: 12px;
    }
  }
  @media (min-width: 1151px) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    > a {
      justify-self: start;
    }
  }
  @media (max-width: 570px) {
    > a span {
      display: none;
    }
  }
  > a img {
    width: 24px;
    height: 24px;
    filter: ${({ theme }) => (theme.darkMode ? 'invert(1)' : 'none')};
  }
`

const ViewModes = styled.div`
  display: inline-flex;
  flex: none;
  padding: 3px;
  background: ${({ theme }) => theme.bg2};
  border-radius: 999px;
  button {
    min-height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: ${({ theme }) => theme.text};
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    background: ${({ theme }) => theme.paper};
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }
`

const Tools = styled.div`
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  @media (max-width: 720px) {
    flex: 1 1 auto;
  }
`

const ThemeButton = styled.button`
  width: 36px;
  height: 36px;
  min-height: 36px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: ${({ theme }) => theme.bg2};
  color: ${({ theme }) => theme.text};
  cursor: pointer;
`

const NetworkSlot = styled.div`
  &:empty {
    display: none;
  }
  button[aria-haspopup='dialog'] {
    background: ${({ theme }) => theme.bg2};
    border: 0;
    height: 36px;
    min-height: 36px;
    padding: 0 12px;
    font-weight: 500;
    img {
      width: 16px;
      height: 16px;
    }
    svg:last-child {
      display: none;
    }
    @media (max-width: 720px) {
      width: 36px;
      padding: 0 10px;
      div {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }
    }
  }
`

export function MobileSwapHeader({ children }: { children?: ReactNode }): ReactNode {
  const { isOtcEnabled } = useFeatureFlags()
  const isSwap = useIsOphisSwap()
  const [darkMode, toggleDarkMode] = useDarkModeManager()
  const setNetworkHost = useSetAtom(headerNetworkHostAtom)
  const [pro, setPro] = useAtom(proSwapViewAtom)
  return (
    <Header data-testid="mobile-swap-header">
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
      <Tools>
        {isSwap && !PRIVATE_SWAP_DOCUMENT && (
          <>
            <ViewModes role="group" aria-label="Trading view">
              <button type="button" aria-pressed={pro !== true} onClick={() => setPro(false)}>
                Lite
              </button>
              <button type="button" aria-pressed={pro === true} onClick={() => setPro(true)}>
                Pro
              </button>
            </ViewModes>
            <ThemeButton type="button" aria-label="Dark theme" aria-pressed={darkMode} onClick={toggleDarkMode}>
              {darkMode ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </ThemeButton>
            <NetworkSlot ref={setNetworkHost} />
          </>
        )}
        {children ?? <AccountElement showConnect={isSwap && !PRIVATE_SWAP_DOCUMENT} />}
      </Tools>
    </Header>
  )
}
