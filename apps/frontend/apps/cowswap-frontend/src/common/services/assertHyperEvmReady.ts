import { HYPEREVM_CHAIN_ID, HYPEREVM_ORDERBOOK_URL, HYPEREVM_TRADING } from '@cowprotocol/common-const'
import { fetchWithTimeout } from '@cowprotocol/common-utils'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { Signer } from '@ethersproject/abstract-signer'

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

export function assertHyperEvmDeadline(expires: number | undefined): void {
  if (expires === undefined || !Number.isFinite(expires) || Date.now() >= expires) {
    throw new Error('Quote expired. Please refresh.')
  }
}

export async function assertHyperEvmWallet(
  chainId: number,
  signer: unknown,
  account: string,
  expires: number | undefined,
  postingSigner?: Pick<Signer, 'getAddress'>,
): Promise<void> {
  if (chainId !== HYPEREVM_CHAIN_ID) return
  await assertHyperEvmReady(chainId)
  const provider = Signer.isSigner(signer) && signer.provider
  if (!provider || !('send' in provider) || typeof provider.send !== 'function') {
    throw new Error('Reconnect the wallet on HyperEVM.')
  }
  if (!matchesPostingProvider(postingSigner, provider)) {
    throw new Error('Wallet provider changed. Please refresh.')
  }
  const [network, accounts, owner] = await Promise.all([
    provider.send('eth_chainId', []),
    provider.send('eth_accounts', []),
    (postingSigner ?? signer).getAddress(),
  ])
  if (Number(network) !== chainId || !matchesOwner(accounts, owner, account)) {
    throw new Error('Wallet network or account changed. Please refresh.')
  }
  assertHyperEvmDeadline(expires)
}

// The pinned Ethers adapter wraps the signer chosen at posting time.
function matchesPostingProvider(
  adapter: Pick<Signer, 'getAddress'> | undefined,
  provider: Signer['provider'],
): boolean {
  return (
    adapter === undefined ||
    ('_signer' in adapter && Signer.isSigner(adapter._signer) && adapter._signer.provider === provider)
  )
}

function matchesOwner(accounts: unknown, owner: string, account: string): boolean {
  return (
    Array.isArray(accounts) &&
    typeof accounts[0] === 'string' &&
    areAddressesEqual(accounts[0], account) &&
    areAddressesEqual(owner, account)
  )
}
