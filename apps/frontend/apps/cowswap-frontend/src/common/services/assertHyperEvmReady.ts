import { HYPEREVM_CHAIN_ID, HYPEREVM_ORDERBOOK_URL, HYPEREVM_TRADING } from '@cowprotocol/common-const'
import { fetchWithTimeout } from '@cowprotocol/common-utils'

// A quote can outlive a supervised session. Check again before opening the wallet.
export async function assertHyperEvmReady(chainId: number): Promise<void> {
  if (chainId !== HYPEREVM_CHAIN_ID) return
  if (HYPEREVM_TRADING) {
    const response = await fetchWithTimeout(HYPEREVM_ORDERBOOK_URL + '/api/hyperevm/ready', {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      timeout: 15000,
    })
    if (response.status === 204) return
  }
  throw new Error('HyperEVM is temporarily unavailable. Refresh the quote before signing.')
}
