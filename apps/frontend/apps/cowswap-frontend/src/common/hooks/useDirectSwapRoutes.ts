import { useIsBridgingEnabled } from '@cowprotocol/common-hooks'

import { useDirectSwapPage } from './useDirectSwapPage'

export function useDirectSwapRoutes(): boolean {
  const page = useDirectSwapPage()
  return useIsBridgingEnabled() && page
}
