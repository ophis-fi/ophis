import { useAtomValue } from 'jotai'

import { isInjectedWidget } from '@cowprotocol/common-utils'

import { widgetDirectRoutesAtom } from 'common/state/injectedWidget.atoms'

import { useSwapRecoveryPage } from './useSwapRecoveryPage'

export function useDirectSwapPage(): boolean {
  const allowed = useAtomValue(widgetDirectRoutesAtom)
  return useSwapRecoveryPage() && (!isInjectedWidget() || allowed)
}
