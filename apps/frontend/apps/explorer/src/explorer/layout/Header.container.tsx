import React, { useState, useCallback, useEffect } from 'react'

import { ARC_CHAIN_ID, CHAIN_INFO, HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'
import { useBodyScrollbarLocker, useFeatureFlags, useMediaQuery } from '@cowprotocol/common-hooks'
import { Media, OphisNavigation } from '@cowprotocol/ui'

import { FaRegHandshake } from 'react-icons/fa6'
import { LuArrowLeftRight, LuCompass, LuSlidersHorizontal, LuTimer, LuUser2 } from 'react-icons/lu'
import { Link } from 'react-router'

import { getMainMenu } from '../../components/common/MenuDropdown/mainMenu'
import { MenuTree } from '../../components/common/MenuDropdown/MenuTree'
import { NetworkSelector } from '../../components/NetworkSelector/NetworkSelector.container'
import { useSolversFeatureFlag } from '../../hooks/useSolversFeatureFlag'
import { useNetworkId } from '../../state/network'
import { COWSWAP_LINK } from '../const'
import { FlexWrap } from '../pages/styled'

export const Header: React.FC = () => {
  const { isOtcEnabled } = useFeatureFlags()
  const isMobile = useMediaQuery(Media.upToSmall(false))
  const isSolversEnabled = useSolversFeatureFlag()
  const [isMobileMenuOpen, setMobileMenuOpen] = useState(false)
  const menu = React.useRef<HTMLDivElement>(null)

  useBodyScrollbarLocker(isMobileMenuOpen && isMobile)

  const handleMobileMenuOnClick = useCallback(() => {
    isMobile && setMobileMenuOpen((isMobileMenuOpen) => !isMobileMenuOpen)
  }, [isMobile])

  useEffect(() => {
    if (!isMobileMenuOpen) return
    if (!isMobile) return setMobileMenuOpen(false)
    const toggle = menu.current?.querySelector('button')
    menu.current?.querySelector<HTMLAnchorElement>('nav a')?.focus()
    const closeMenu = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setMobileMenuOpen(false)
      toggle?.focus()
    }
    window.addEventListener('keydown', closeMenu)
    return () => window.removeEventListener('keydown', closeMenu)
  }, [isMobile, isMobileMenuOpen])

  const networkId = useNetworkId()
  if (!networkId) {
    return null
  }

  const prefixNetwork = CHAIN_INFO[networkId].urlAlias
  const menuList = getMainMenu(isSolversEnabled)
  const hyperEvm = networkId === HYPEREVM_CHAIN_ID
  const arc = networkId === ARC_CHAIN_ID
  const home = `/${prefixNetwork || ''}`
  const trade = `${COWSWAP_LINK}/#/${networkId}`
  return (
    <OphisNavigation.Header>
      <Link aria-label="Ophis explorer home" to={home} onClick={isMobileMenuOpen ? handleMobileMenuOnClick : undefined}>
        <img src={OphisNavigation.logo} alt="" />
        <span>Ophis</span>
      </Link>
      <nav aria-label="Ophis" inert={isMobileMenuOpen}>
        {[
          { label: 'Trade', href: `${trade}/swap`, Icon: LuArrowLeftRight },
          { label: 'Limit', href: `${trade}/limit`, Icon: LuSlidersHorizontal, disabled: hyperEvm },
          { label: 'TWAP', href: `${trade}/advanced`, Icon: LuTimer, disabled: hyperEvm, hidden: arc },
          { label: 'OTC', href: `${COWSWAP_LINK}/#/otc`, Icon: FaRegHandshake, hidden: !isOtcEnabled },
          { label: 'Profile', href: `${COWSWAP_LINK}/#/profile`, Icon: LuUser2 },
        ].map(({ label, href, Icon, disabled, hidden }) => {
          if (hidden) return null
          const content = (
            <>
              <Icon size={16} aria-hidden />
              {label}
            </>
          )
          return disabled ? (
            <OphisNavigation.Unavailable key={label} aria-label={label}>
              {content}
            </OphisNavigation.Unavailable>
          ) : (
            <a key={label} href={href}>
              {content}
            </a>
          )
        })}
        <Link to={home} aria-current="page">
          <LuCompass size={16} aria-hidden />
          Explorer
        </Link>
      </nav>
      <OphisNavigation.Tools>
        <OphisNavigation.NetworkSlot inert={isMobileMenuOpen}>
          <NetworkSelector networkId={networkId} />
        </OphisNavigation.NetworkSlot>
        <FlexWrap ref={menu}>
          <MenuTree
            isMobile={isMobile}
            isMobileMenuOpen={isMobileMenuOpen}
            handleMobileMenuOnClick={handleMobileMenuOnClick}
            menuList={menuList}
          />
        </FlexWrap>
      </OphisNavigation.Tools>
    </OphisNavigation.Header>
  )
}
