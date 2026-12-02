import EXPERIMENT_ICON from '@cowprotocol/assets/cow-swap/experiment.svg'
import { isInjectedWidget } from '@cowprotocol/common-utils'
import { BadgeTypes } from '@cowprotocol/ui'

import { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

export const TRADE_WIDGET_PREFIX = isInjectedWidget() ? '/widget' : ''
export const SOLANA_SWAP_URL = '/swap?network=solana'
export const YIELD_AVAILABLE = process.env.NODE_ENV !== 'production'

export const Routes = {
  HOME: '/',
  SOLANA: '/solana',
  SWAP: `/:chainId?${TRADE_WIDGET_PREFIX}/swap/:inputCurrencyId?/:outputCurrencyId?`,
  HOOKS: `/:chainId?${TRADE_WIDGET_PREFIX}/swap/hooks/:inputCurrencyId?/:outputCurrencyId?`,
  LIMIT_ORDERS: `/:chainId?${TRADE_WIDGET_PREFIX}/limit/:inputCurrencyId?/:outputCurrencyId?`,
  YIELD: `/:chainId?${TRADE_WIDGET_PREFIX}/yield/:inputCurrencyId?/:outputCurrencyId?`,
  ADVANCED_ORDERS: `/:chainId?${TRADE_WIDGET_PREFIX}/advanced/:inputCurrencyId?/:outputCurrencyId?`,
  LONG_LIMIT_ORDER: `/:chainId?${TRADE_WIDGET_PREFIX}/limit-orders/:inputCurrencyId?/:outputCurrencyId?`,
  LONG_ADVANCED_ORDERS: `/:chainId?${TRADE_WIDGET_PREFIX}/advanced-orders/:inputCurrencyId?/:outputCurrencyId?`,
  ACCOUNT_PROXIES: '/:chainId/account-proxy',
  ACCOUNT_PROXY: '/:chainId/account-proxy/:proxyAddress',
  ACCOUNT_PROXY_RECOVER: '/:chainId/account-proxy/:proxyAddress/recover/:tokenAddress',
  ACCOUNT_PROXY_HELP: '/:chainId/account-proxy/help',
  SEND: '/send',
  CCTP: '/bridge',
  ACCOUNT: '/account',
  ACCOUNT_TOKENS: '/account/tokens',
  ACCOUNT_TOKENS_SINGLE: '/account/tokens/:address',
  ABOUT: '/about',
  // Ophis: '/legal' is the single consolidated legal route (Terms + Privacy
  // + Entity disclosure). The upstream PRIVACY_POLICY / COOKIE_POLICY /
  // TERMS_CONDITIONS enums are retained for compatibility with upstream
  // header/footer/sitemap code that may still reference them, but no
  // Ophis-side Route element wires them — they fall through to NotFound.
  LEGAL: '/legal',
  // Ophis: '/brand' = brand kit page (logo variants, color tokens,
  // typography spec).
  BRAND: '/brand',
  // Ophis: '/contact' = message form relaying to the Ophis inbox via
  // /api/contact. No email address is rendered anywhere on the site.
  CONTACT: '/contact',
  // Ophis: '/institutional' = pitch page for OTC desks, funds, treasuries.
  INSTITUTIONAL: '/institutional',
  // Ophis: '/otc' = read-only fixed-price peer-to-peer order browser against
  // the external immutable Swapboard escrow contract (Ethereum only). OTC
  // Milestone B surface: enabled read-only in production (isOtcEnabled), with
  // every Milestone C write behind an independent local-fork flag. Spec:
  // docs/development/plans/
  // 2026-08-18-ophis-otc.md.
  OTC: '/otc',
  // Ophis: '/otc/:orderId' = single-order detail; performs a direct getOrder
  // re-read against Ethereum before rendering terms.
  OTC_ORDER: '/otc/:orderId',
  OTC_ESCROW_ORDER: '/otc/:chainId/:escrow/:orderId',
  // Ophis: '/profile' = wallet-aware trader identity page (Phase C1).
  // Replaces the upstream `/profile → /account` redirect alias.
  PROFILE: '/profile',
  // Ophis: '/affiliate' = self-serve affiliate dashboard. The dashboard body
  // now lives folded into '/profile' (Phase C restructure, 2026-06-11); this
  // route redirects to '/profile'. Kept so old links + the ?ref share copy
  // resolve. Calls the native rebate-indexer API (rebates.ophis.fi).
  AFFILIATE: '/affiliate',
  // Ophis: '/leaderboard' = public rebate leaderboard, ranked wallet rows by
  // 30-day volume from GET rebates.ophis.fi/leaderboard. Public (no wallet
  // needed); the connected wallet's own row is highlighted.
  LEADERBOARD: '/leaderboard',
  // Ophis: '/partner' = whitelist + signature gated partner dashboard.
  // Partner stats + referee table only render after a successful signed
  // POST /partner against the rebate-indexer API.
  PARTNER: '/partner',
  // Ophis: '/rewards' = partner rewards unlocked with XP (1 XP per $1 of
  // lifetime fee-bearing volume, GET rebates.ophis.fi/xp/:wallet). Public
  // page; wallet connection needed for progress + the claim validation.
  REWARDS: '/rewards',
  // Legacy alias: the page shipped as '/cash-prize' (2026-07-09 morning) and
  // was renamed same day. Redirects to REWARDS in RoutesApp.
  CASH_PRIZE: '/cash-prize',
  // Ophis: '/learn' = orientation / navigation hub linking the existing
  // Ophis pages + upstream CoW Protocol context. Not a publication archive.
  LEARN: '/learn',
  // Ophis: '/protocol' = trading-mechanism deep-dive + the upstream-CoW vs
  // Ophis stack-delta table. Bridges /about (overview) and docs.ophis.fi
  // (reference). Not a second /about — mechanism only.
  PROTOCOL: '/protocol',
  PRIVACY_POLICY: '/privacy-policy',
  COOKIE_POLICY: '/cookie-policy',
  TERMS_CONDITIONS: '/terms-and-conditions',
  FAQ: '/faq',
  FAQ_PROTOCOL: '/faq/protocol',
  FAQ_TOKEN: '/faq/token',
  FAQ_TRADING: '/faq/trading',
  FAQ_LIMIT_ORDERS: '/faq/limit-order',
  FAQ_ETH_FLOW: '/faq/sell-native',
  PLAY_COWRUNNER: '/play/cow-runner',
  PLAY_MEVSLICER: '/play/mev-slicer',
  ANYSWAP_AFFECTED: '/anyswap-affected-users',
  CHAT: '/chat',
  DOCS: '/docs',
  STATS: '/stats',
  TWITTER: '/twitter',
} as const

export type RoutesKeys = keyof typeof Routes
export type RoutesValues = (typeof Routes)[RoutesKeys]

export interface IMenuItem {
  route: RoutesValues
  label: string
  fullLabel?: string
  description: string
  badge?: string
  badgeImage?: string
  badgeType?: (typeof BadgeTypes)[keyof typeof BadgeTypes]
}

export interface I18nIMenuItem extends Omit<IMenuItem, 'label' | 'fullLabel' | 'description' | 'badge'> {
  label: MessageDescriptor
  fullLabel?: MessageDescriptor
  description: MessageDescriptor
  badge?: MessageDescriptor
}

export const MENU_ITEMS: I18nIMenuItem[] = [
  {
    route: Routes.SWAP,
    label: msg`Trade`,
    description: msg`Trade tokens`,
  },
  {
    route: Routes.LIMIT_ORDERS,
    label: msg`Limit`,
    fullLabel: msg`Limit order`,
    description: msg`Set your own price`,
  },
  {
    route: Routes.ADVANCED_ORDERS,
    label: msg`TWAP`,
    description: msg`Place orders with a time-weighted average price`,
  },
]

export const HOOKS_STORE_MENU_ITEM: I18nIMenuItem = {
  route: Routes.HOOKS,
  label: msg`Hooks`,
  description: msg`Powerful tool to generate pre/post interaction with Ophis`,
  badgeImage: EXPERIMENT_ICON,
  badgeType: BadgeTypes.INFORMATION,
}

export const YIELD_MENU_ITEM: I18nIMenuItem = {
  route: Routes.YIELD,
  label: msg`Yield`,
  fullLabel: msg`Yield`,
  description: msg`Provide liquidity`,
  badge: msg`New`,
  badgeType: BadgeTypes.ALERT,
}
