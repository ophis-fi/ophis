import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { getAddressKey } from '@cowprotocol/cow-sdk'
import { AccountType } from '@cowprotocol/types'
import { useAccountType, useWalletInfo } from '@cowprotocol/wallet'

import { atomWithQuery } from 'jotai-tanstack-query'
import { createPublicClient, http } from 'viem'

import { bridgeCode } from 'common/utils/bridgeWallet'

// Only the backup read retries. Signing rechecks both networks.
export function useBridgeAccountType(
  smart: boolean | undefined,
  source: number | undefined,
  rpc: string | undefined,
): AccountType | null | undefined {
  const type = useAccountType()
  const { account, chainId } = useWalletInfo()
  const owner = !smart && type === undefined && source === chainId ? account : undefined
  const query = useMemo(
    () =>
      atomWithQuery<AccountType>(() => ({
        queryKey: ['directBridgeCode', source, getAddressKey(owner ?? ''), rpc],
        enabled: Boolean(owner && source && rpc),
        retry: 1,
        retryDelay: 1000,
        queryFn: async () => {
          if (!owner || !source || !rpc) throw new Error('Missing source wallet')
          const client = createPublicClient({ transport: http(rpc, { retryCount: 0, timeout: 3500 }) })
          const code = await bridgeCode(client, source, owner)
          return code === '0x' ? AccountType.EOA : AccountType.SMART_CONTRACT
        },
      })),
    [source, owner, rpc],
  )
  const { data, error } = useAtomValue(query)
  if (!owner) return type
  return error ? null : data
}
