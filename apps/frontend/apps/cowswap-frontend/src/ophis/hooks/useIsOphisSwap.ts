import { isInjectedWidget } from '@cowprotocol/common-utils'

import { OPHIS_SOLANA_CONFIG } from 'entities/solana'
import { useLocation } from 'react-router'

/** Standalone swap styling; partner embeds and hook builders keep their own UI. */
export function useIsOphisSwap(): boolean {
  const { pathname } = useLocation()
  return !isInjectedWidget() && /^\/(?:\d+\/)?swap(?:$|\/(?!hooks(?:\/|$)))/.test(pathname)
}

export function isNativeSolanaSwapSearch(search: string): boolean {
  return !!OPHIS_SOLANA_CONFIG && new URLSearchParams(search).get('network') === 'solana'
}
