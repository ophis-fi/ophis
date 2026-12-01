import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { createPublicClient, http } from 'viem'
import { mainnet } from 'viem/chains'
import { usePublicClient } from 'wagmi'

// The desk verifies recent blocks. Keep these reads off the swap app's busy archive endpoint.
const url = process.env.REACT_APP_OTC_RPC_URL
const deskClient =
  url && process.env.REACT_APP_OTC_WRITE_MODE !== 'fork'
    ? createPublicClient({ chain: mainnet, transport: http(url) })
    : undefined

export function useOtcPublicClient(): ReturnType<typeof usePublicClient> {
  const configured = usePublicClient({ chainId: SupportedChainId.MAINNET })
  return deskClient ?? configured
}
