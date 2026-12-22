import { useAtomValue } from 'jotai'

import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'
import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'

import { useMatch } from 'react-router'

import { Routes } from 'common/constants/routes'
import { widgetDirectRoutesAtom } from 'common/state/injectedWidget.atoms'

export function useDirectSwapPage(): boolean {
  const swap = useMatch(Routes.SWAP)
  const hooks = useMatch(Routes.HOOKS)
  const allowed = useAtomValue(widgetDirectRoutesAtom)
  return !!swap && !hooks && (isInjectedWidget() ? allowed : !isIframe())
}

export function useDirectSwapRoutes(): boolean {
  const page = useDirectSwapPage()
  return useIsBridgingEnabled() && page
}
