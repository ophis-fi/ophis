import { useMemo } from 'react'

import type { useWalletProvider } from '@cowprotocol/wallet-provider'

import { useOtcEscrow, useOtcPublicClient } from 'ophis/otc'

import { toOtcForkClients, toOtcLegacyForkClients } from './otcWriteAdapters'
import { isOtcMainnetMode } from './otcWriteMode.utils'

import type { Address } from 'viem'

type WalletClientResult = Parameters<typeof toOtcForkClients>[0] | undefined

export function useOtcBaseClients(
  account: Address | undefined,
  walletClient: WalletClientResult,
  legacyProvider: ReturnType<typeof useWalletProvider>,
): { canaryClient: ReturnType<typeof useOtcPublicClient>; baseClients: ReturnType<typeof toOtcForkClients> | null } {
  const publicClient = useOtcPublicClient()
  const manifest = useOtcEscrow()
  const canaryMode = isOtcMainnetMode(process.env.REACT_APP_OTC_WRITE_MODE)
  const canaryClient = canaryMode ? publicClient : undefined
  const baseClients = useMemo(() => {
    if (canaryMode && !canaryClient) return null
    if (walletClient) return toOtcForkClients(walletClient, undefined, canaryClient, manifest)
    if (legacyProvider && account)
      return toOtcLegacyForkClients(legacyProvider, account, undefined, canaryClient, manifest)
    return null
  }, [account, canaryClient, canaryMode, legacyProvider, manifest, walletClient])
  return useMemo(() => ({ canaryClient, baseClients }), [canaryClient, baseClients])
}
