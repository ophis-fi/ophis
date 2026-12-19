import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { JsonRpcProvider, StaticJsonRpcProvider } from '@ethersproject/providers'

export const ETHEREUM_GATEWAY = 'https://swap.ophis.fi/rpc'
export const ETHEREUM_READ_FALLBACK = 'https://ethereum-rpc.publicnode.com'

// The gateway restricts log filters and its node retains only recent state and transaction hashes.
function needsArchive(method: string, params: unknown[]): boolean {
  if (['eth_getLogs', 'eth_getTransactionByHash', 'eth_getTransactionReceipt'].includes(method)) return true
  const tag = method === 'eth_getStorageAt' ? params[2] : params[1]
  return (
    ['eth_call', 'eth_getCode', 'eth_getBalance', 'eth_getStorageAt', 'eth_getTransactionCount'].includes(method) &&
    (typeof tag === 'object' || (typeof tag === 'string' && (tag.startsWith('0x') || tag === 'earliest')))
  )
}

function isUnavailable(error: unknown): boolean {
  const { code, reason, status } = (error ?? {}) as { code?: string; reason?: string; status?: number }
  return (
    code === 'TIMEOUT' ||
    (code === 'SERVER_ERROR' &&
      (reason === 'missing response' ||
        reason === 'failed response' ||
        status === 429 ||
        (status !== undefined && status >= 500)))
  )
}

// The gateway is pinned to mainnet. Browsing must work even when every read endpoint is down.
export class EthereumReadProvider extends StaticJsonRpcProvider {
  private readonly archive: JsonRpcProvider
  private readonly backup = new JsonRpcProvider(
    { url: ETHEREUM_READ_FALLBACK, timeout: 2000, throttleLimit: 1 },
    SupportedChainId.MAINNET,
  )

  constructor(archiveUrl: string) {
    super(
      { url: ETHEREUM_GATEWAY, timeout: 2000, throttleLimit: 1, throttleCallback: async () => false },
      SupportedChainId.MAINNET,
    )
    this.archive = new JsonRpcProvider(archiveUrl, SupportedChainId.MAINNET)
  }

  override async send(method: string, params: unknown[]): Promise<unknown> {
    if (needsArchive(method, params)) return this.archive.send(method, params)
    try {
      return await super.send(method, params)
    } catch (error) {
      // Never replay execution errors, signatures or transaction submissions.
      if (
        !['eth_call', 'eth_getCode', 'eth_getBalance', 'eth_chainId', 'eth_blockNumber'].includes(method) ||
        !isUnavailable(error)
      )
        throw error
      return this.backup.send(method, params)
    }
  }
}
