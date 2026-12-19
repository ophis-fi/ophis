import { ARC_CHAIN_ID, getRpcProvider } from '@cowprotocol/common-const'
import { withTimeout } from '@cowprotocol/common-utils'
import { JsonRpcProvider } from '@ethersproject/providers'

// Latest-state reads only. Keep the archive RPCs for historical queries and wallet configuration.
const balanceProviders = new Map<number, JsonRpcProvider>()
const backupUrls: Record<number, string> = {
  1: 'https://ethereum-rpc.publicnode.com',
  10: 'https://mainnet.optimism.io',
}

function getBackup(chainId: number): JsonRpcProvider | null {
  const url = backupUrls[chainId]
  if (!url) return getRpcProvider(chainId)
  let provider = balanceProviders.get(chainId)
  if (!provider) {
    provider = new JsonRpcProvider({ url, timeout: 4000, throttleLimit: 1 }, chainId)
    balanceProviders.set(chainId, provider)
  }
  return provider
}

export async function readTokenState<T>(
  provider: JsonRpcProvider,
  chainId: number,
  read: (source: JsonRpcProvider) => Promise<T>,
  retry = true,
): Promise<T> {
  const mismatch = new Error('Balance network mismatch')
  async function checked(source: JsonRpcProvider): Promise<T> {
    if ((await source.getNetwork()).chainId !== chainId) throw mismatch
    return read(source)
  }

  // Arc already has a bounded two-endpoint provider. Local Arc must never fall back to mainnet.
  if (chainId === ARC_CHAIN_ID || !retry) return withTimeout(checked(provider), 10000, 'Balance read')
  try {
    return await withTimeout(checked(provider), 4000, 'Balance read')
  } catch (error) {
    if (error === mismatch) throw error
    const backup = getBackup(chainId)
    if (!backup || backup === provider) throw error
    return withTimeout(checked(backup), 5000, 'Backup balance read')
  }
}
