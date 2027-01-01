import { HYPERCORE_CHAIN_ID, HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'

import { t } from '@lingui/core/macro'

export function networkDescription(chainId: number): string {
  if (chainId === HYPEREVM_CHAIN_ID) return t`EVM wallet · 999`
  if (chainId === HYPERCORE_CHAIN_ID) return t`HyperCore spot`
  return ''
}

export function getLogo(isDarkMode: boolean, isActive: boolean, darkLogo: string, lightLogo: string): string {
  if (isDarkMode || isActive) {
    return darkLogo
  }

  return lightLogo
}
