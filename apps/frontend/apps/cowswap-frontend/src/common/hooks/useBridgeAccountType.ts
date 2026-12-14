import { AccountType } from '@cowprotocol/types'
import { useAccountType, useWalletInfo } from '@cowprotocol/wallet'

import useSWR from 'swr'
import { createPublicClient, http } from 'viem'

import { bridgeCode } from 'common/utils/bridgeWallet'

// A failed wallet RPC read must not permanently hide direct routes. Only retry
// the read, scoped to this source account and chain. Signing rechecks both ends.
export function useBridgeAccountType(
  smart: boolean | undefined,
  source: number | undefined,
  rpc: string | undefined,
): AccountType | null | undefined {
  const type = useAccountType()
  const { account, chainId } = useWalletInfo()
  const enabled = !smart && type === undefined && source === chainId
  const { data, error } = useSWR(
    enabled && source && account && rpc ? (['directBridgeCode', source, account, rpc] as const) : null,
    async ([, id, owner, url]) => {
      const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 3500 }) })
      const code = await bridgeCode(client, id, owner)
      return code === '0x' ? AccountType.EOA : AccountType.SMART_CONTRACT
    },
    { errorRetryCount: 1, errorRetryInterval: 1000, keepPreviousData: false },
  )
  if (!enabled) return type
  return error ? null : data
}
