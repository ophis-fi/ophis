import { useCallback, useMemo, useState } from 'react'

import { HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'
import { Command } from '@cowprotocol/types'
import { Badge, BadgeTypes, ModalHeader } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'
import type { TradeType } from '@cowprotocol/widget-lib'

import { Trans, useLingui } from '@lingui/react/macro'
import IMAGE_CARET from 'assets/icon/caret.svg'
import { ArrowLeftRight, SlidersHorizontal, Timer, TrendingUp, Unplug, type LucideIcon } from 'lucide-react'
import * as OphisNavigation from 'ophis/mobile/MobileSwapHeader.styled'
import SVG from 'react-inlinesvg'
import { Link as RouterLink, useLocation } from 'react-router'

import { useInjectedWidgetParams } from 'modules/injectedWidget'

import { Routes, RoutesValues, SOLANA_SWAP_URL } from 'common/constants/routes'
import { useMenuItems } from 'common/hooks/useMenuItems'

import * as styledEl from './styled'

import { useGetTradeUrlParams } from '../../hooks/useGetTradeUrlParams'
import { useTradeRouteContext } from '../../hooks/useTradeRouteContext'
import { useGetTradeStateByRoute } from '../../hooks/useTradeState'
import { useTradeTypeInfoFromUrl } from '../../hooks/useTradeTypeInfoFromUrl'
import { getDefaultTradeRawState, TradeUrlParams } from '../../types'
import { addChainIdToRoute, parameterizeTradeRoute } from '../../utils/parameterizeTradeRoute'

interface MenuItemConfig {
  route: RoutesValues
  label: string
  badge?: string
  badgeImage?: string
  badgeType?: (typeof BadgeTypes)[keyof typeof BadgeTypes]
}

const TRADE_TYPE_TO_ROUTE: Record<TradeType, string> = {
  swap: Routes.SWAP,
  limit: Routes.LIMIT_ORDERS,
  advanced: Routes.ADVANCED_ORDERS,
  yield: Routes.YIELD,
}

const NAV_ICONS: Partial<Record<RoutesValues, LucideIcon>> = {
  [Routes.SWAP]: ArrowLeftRight,
  [Routes.LIMIT_ORDERS]: SlidersHorizontal,
  [Routes.ADVANCED_ORDERS]: Timer,
  [Routes.HOOKS]: Unplug,
  [Routes.YIELD]: TrendingUp,
}

interface TradeWidgetLinksProps {
  navigation?: boolean
  nativeSolana?: boolean
  isDropdown?: boolean
}

// TODO: Break down this large function into smaller functions
// TODO: Add proper return type annotation
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function TradeWidgetLinks({ isDropdown = false, navigation = false, nativeSolana }: TradeWidgetLinksProps) {
  const tradeContext = useTradeRouteContext()
  const { chainId: selectedNetwork } = useWalletInfo()
  const location = useLocation()
  const currentRoute = useTradeTypeInfoFromUrl()?.route
  const [isDropdownVisible, setDropdownVisible] = useState(false)
  const { enabledTradeTypes } = useInjectedWidgetParams()
  const menuItems = useMenuItems()
  const getTradeStateByType = useGetTradeStateByRoute()
  const getTradeUrlParams = useGetTradeUrlParams()

  const handleMenuItemClick = useCallback((): void => setDropdownVisible(false), [])

  const enabledItems = useMemo(() => {
    return menuItems.filter((item) => {
      if (!enabledTradeTypes?.length) return true

      return enabledTradeTypes.some((type: TradeType) => TRADE_TYPE_TO_ROUTE[type] === item.route)
    })
  }, [menuItems, enabledTradeTypes])

  const menuItemsElements = useMemo(() => {
    return enabledItems.map((item) => {
      const isItemYield = item.route === Routes.YIELD
      const chainId = tradeContext.chainId

      const isCurrentPathYield = location.pathname.startsWith(addChainIdToRoute(Routes.YIELD, chainId))
      const itemTradeState = getTradeStateByType(item.route)
      const defaultState = chainId ? getDefaultTradeRawState(+chainId) : null

      const tradeUrlParams = isCurrentPathYield
        ? ({
            chainId,
            inputCurrencyId: itemTradeState.inputCurrencyId || defaultState?.inputCurrencyId || null,
            outputCurrencyId: itemTradeState.outputCurrencyId,
          } as TradeUrlParams)
        : getTradeUrlParams(item)

      const routePath =
        isItemYield && !isCurrentPathYield
          ? addChainIdToRoute(item.route, chainId)
          : parameterizeTradeRoute(tradeUrlParams, item.route, !isCurrentPathYield)

      const isActive = navigation ? currentRoute === item.route : location.pathname.startsWith(routePath.split('?')[0])

      return (
        <MenuItem
          key={item.label}
          icon={navigation ? NAV_ICONS[item.route] : undefined}
          routePath={nativeSolana && item.route === Routes.SWAP ? SOLANA_SWAP_URL : routePath}
          swapOnly={nativeSolana || selectedNetwork === HYPEREVM_CHAIN_ID}
          item={item}
          isActive={isActive}
          onClick={handleMenuItemClick}
          isDropdownVisible={isDropdown && isDropdownVisible}
        />
      )
    })
  }, [
    currentRoute,
    navigation,
    nativeSolana,
    selectedNetwork,
    isDropdown,
    isDropdownVisible,
    enabledItems,
    tradeContext,
    location.pathname,
    handleMenuItemClick,
    getTradeStateByType,
    getTradeUrlParams,
  ])

  const singleMenuItem = menuItemsElements.length === 1

  const selectedMenuItem = menuItemsElements.find((item) => item.props.isActive) || menuItemsElements[0]

  const { t } = useLingui()

  return isDropdown ? (
    <>
      <styledEl.MenuItem isDropdownVisible={isDropdownVisible}>
        <styledEl.DropdownButton
          type="button"
          aria-label={t`Trading mode`}
          aria-expanded={isDropdownVisible}
          disabled={singleMenuItem}
          onClick={() => setDropdownVisible(!isDropdownVisible)}
        >
          {selectedMenuItem.props.item.label}
          {!singleMenuItem ? <SVG src={IMAGE_CARET} title={t`select`} /> : null}
        </styledEl.DropdownButton>
      </styledEl.MenuItem>

      {isDropdownVisible && (
        <styledEl.SelectMenu>
          <ModalHeader onBack={handleMenuItemClick}>
            <Trans>Trading mode</Trans>
          </ModalHeader>
          <styledEl.TradeWidgetContent>{menuItemsElements}</styledEl.TradeWidgetContent>
        </styledEl.SelectMenu>
      )}
    </>
  ) : (
    <styledEl.Wrapper>{menuItemsElements}</styledEl.Wrapper>
  )
}

const MenuItem = ({
  icon: Icon,
  swapOnly,
  routePath,
  item,
  isActive,
  onClick,
  isDropdownVisible,
}: {
  icon?: LucideIcon
  swapOnly: boolean
  isActive: boolean
  isDropdownVisible: boolean
  item: MenuItemConfig
  onClick: Command
  routePath: string
  // TODO: Add proper return type annotation
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type
}) =>
  Icon && swapOnly && (item.route === Routes.LIMIT_ORDERS || item.route === Routes.ADVANCED_ORDERS) ? (
    <OphisNavigation.Unavailable aria-label={item.label}>
      <Icon aria-hidden="true" size={16} />
      {item.label}
    </OphisNavigation.Unavailable>
  ) : (
    <styledEl.MenuItem isActive={isActive} onClick={onClick} isDropdownVisible={isDropdownVisible}>
      <styledEl.Link
        as={Icon ? RouterLink : undefined}
        aria-current={Icon && isActive ? 'page' : undefined}
        to={routePath}
      >
        {Icon && <Icon aria-hidden="true" size={16} />}
        {item.label}
        {(!isActive && item.badgeImage) || item.badge ? (
          <Badge {...(item.badgeType && { type: item.badgeType })}>
            {item.badgeImage ? <SVG src={item.badgeImage} /> : item.badge}
          </Badge>
        ) : null}
      </styledEl.Link>
    </styledEl.MenuItem>
  )
