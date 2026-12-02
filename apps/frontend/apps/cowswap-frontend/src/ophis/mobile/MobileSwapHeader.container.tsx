import { ReactNode } from 'react'

import { useFeatureFlags } from '@cowprotocol/common-hooks'

import { Trans } from '@lingui/react/macro'
import { Compass, Handshake, UserRound } from 'lucide-react'
import { Link, NavLink } from 'react-router'
import styled from 'styled-components/macro'

import { AccountElement } from 'legacy/components/Header/AccountElement'

import { TradeWidgetLinks } from 'modules/trade'

import { Routes } from 'common/constants/routes'

const Header = styled.header`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  max-width: 1200px;
  padding: 16px 24px;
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
    gap: 24px;
    margin-right: auto;
    margin-left: 32px;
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
    border-radius: 0;
    color: ${({ theme }) => (theme.darkMode ? theme.text4 : '#686d78')};
    text-decoration: none;
    font-size: 14px;
    padding: 12px 0;
  }
  nav a[aria-current='page'] {
    color: ${({ theme }) => theme.text};
    border-bottom: 1px solid currentColor;
  }
  nav .lucide {
    flex: none;
  }
  @media (max-width: 960px), (pointer: coarse) and (max-height: 500px) {
    flex-wrap: wrap;
    nav {
      flex: 1 0 100%;
      order: 3;
      justify-content: center;
      gap: 16px;
      margin: 0;
    }
  }
  @media (max-width: 720px), (pointer: coarse) and (max-height: 500px) {
    padding: 8px 12px;
    gap: 4px;
    nav {
      flex-wrap: wrap;
      gap: 0;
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
  > a img {
    width: 24px;
    height: 24px;
    filter: ${({ theme }) => (theme.darkMode ? 'invert(1)' : 'none')};
  }
`

export function MobileSwapHeader({ children = <AccountElement /> }: { children?: ReactNode }): ReactNode {
  const { isOtcEnabled } = useFeatureFlags()
  return (
    <Header data-testid="mobile-swap-header">
      <Link to="/">
        <img src="/ophis-icon-mono-dark.svg" alt="" />
        <Trans>Ophis</Trans>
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
      {children}
    </Header>
  )
}
