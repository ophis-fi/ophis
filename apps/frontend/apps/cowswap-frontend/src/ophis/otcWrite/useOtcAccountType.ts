import { useAtomValue } from 'jotai'
import { useMemo } from 'react'

import { AccountType } from '@cowprotocol/types'

import { atomWithQuery } from 'jotai-tanstack-query'
import { useOtcPublicClient } from 'ophis/otc'

import type { Address, Hex } from 'viem'

export function classifyOtcAccount(code: Hex | undefined): AccountType {
  if (code === undefined || code === '0x') return AccountType.EOA
  return code.startsWith('0xef0100') ? AccountType.EIP7702EOA : AccountType.SMART_CONTRACT
}

export function useOtcAccountType(account: Address | undefined): AccountType | 'unavailable' | undefined {
  const client = useOtcPublicClient()
  const query = useMemo(
    () =>
      atomWithQuery(() => ({
        queryKey: ['ophis-otc-account-type', client?.uid, account],
        enabled: !!client && !!account,
        queryFn: async () => {
          if (!client || !account) throw new Error('OTC account unavailable')
          return classifyOtcAccount(await client.getCode({ address: account }))
        },
        refetchInterval: 30_000,
        retry: false,
      })),
    [client, account],
  )
  const result = useAtomValue(query)
  return result.error || !client ? 'unavailable' : result.data
}
