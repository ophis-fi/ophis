import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'

import { useMatch } from 'react-router'

import { Routes } from 'common/constants/routes'

export function useSwapRecoveryPage(): boolean {
  const swap = useMatch(Routes.SWAP)
  const hooks = useMatch(Routes.HOOKS)
  return !!swap && !hooks && (isInjectedWidget() || !isIframe())
}
