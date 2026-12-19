import { useOphisNameResolution } from 'common/hooks/useOphisNameResolution'
import { useSafeMemoObject } from 'common/hooks/useSafeMemo'
import { isNonEvmRecipientChain, isRecipientAddress } from 'common/utils/recipientAddress.utils'

import { DIRECT_NEAR_CHAINS } from '../nearDirect.constants'
import { NearToken } from '../nearDirect.schemas'
import { isNearAddress } from '../nearDirect.service'

function validatedAddress(token: NearToken | undefined, chainId: number | undefined, address: string | null): string {
  if (!address) return ''
  if (token) return isNearAddress(token.blockchain, address) ? address : ''
  return chainId && isRecipientAddress(address, chainId) ? address : ''
}

function useAddress(token: NearToken | undefined, value: string, outputChain?: number): string {
  const chainId = token ? DIRECT_NEAR_CHAINS[token.blockchain]?.id : outputChain
  const nonEvm = isNonEvmRecipientChain(chainId)
  const resolution = useOphisNameResolution(nonEvm ? null : value, chainId)
  if (resolution.integrityError || resolution.loading) return ''
  return validatedAddress(token, chainId, nonEvm ? value.trim() : resolution.address)
}

export function useNearSwapAddresses(
  source: NearToken | undefined,
  destination: NearToken | undefined,
  refundTo: string,
  recipient: string,
  outputChain?: number,
): { recipient: string; refundTo: string } {
  return useSafeMemoObject({
    recipient: useAddress(destination, recipient, outputChain),
    refundTo: useAddress(source, refundTo),
  })
}
