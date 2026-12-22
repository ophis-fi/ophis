import { CCTP_ENABLED } from 'common/constants/featureFlags'
import { useDirectSwapPage } from 'common/hooks/useDirectSwapPage'

export function useIsCctpEnabled(): boolean {
  return useDirectSwapPage() && CCTP_ENABLED
}
