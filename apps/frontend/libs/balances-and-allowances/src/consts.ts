import { SWRConfiguration } from 'swr'

export const BASIC_MULTICALL_SWR_CONFIG: SWRConfiguration = {
  refreshWhenHidden: false,
  refreshWhenOffline: false,
  revalidateOnFocus: true,
  revalidateIfStale: false,
  isPaused() {
    return document.hidden
  },
}
