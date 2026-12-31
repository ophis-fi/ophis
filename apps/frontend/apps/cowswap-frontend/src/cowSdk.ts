import { useEffect, useMemo } from 'react'

import {
  ARC_ENABLED,
  ARC_CHAIN_ID,
  ARC_ORDERBOOK_URL,
  HYPEREVM_CHAIN_ID,
  HYPEREVM_ORDERBOOK_URL,
  HYPEREVM_TRADING,
  getRpcProvider,
  LAUNCH_DARKLY_VIEM_MIGRATION,
} from '@cowprotocol/common-const'
import { getCurrentChainIdFromUrl, isBarnBackendEnv } from '@cowprotocol/common-utils'
import {
  ApiBaseUrls,
  DEFAULT_BACKOFF_OPTIONS,
  MetadataApi,
  OrderBookApi,
  setGlobalAdapter,
  SupportedChainId,
  AbstractProviderAdapter,
} from '@cowprotocol/cow-sdk'
import { PERMIT_ACCOUNT } from '@cowprotocol/permit-utils'
import { EthersV5Adapter } from '@cowprotocol/sdk-ethers-v5-adapter'
import { ViemAdapter } from '@cowprotocol/sdk-viem-adapter'
import { useWalletProvider, withOphisBaseWalletClient, withOphisBasePublicClient } from '@cowprotocol/wallet-provider'
import { useWeb3React } from '@web3-react/core'

import { usePublicClient, useWalletClient } from 'wagmi'

import { retryOrderBookRequest } from './cowSdk.retry'
import { withAppRpcFallback } from './cowSdk.utils'

const chainId = getCurrentChainIdFromUrl()

// Ophis fork: hardcode the full OrderBook baseUrls map including OP mainnet (chain 10).
// We always pass an explicit map so that the SDK uses our Ophis OP orderbook URL.
// Override via REACT_APP_ORDER_BOOK_URLS env if needed (merged on top of this base).
const PROD_BASE_URL = 'https://api.cow.fi'
const OPHIS_OP_ORDERBOOK_URL = 'https://optimism-mainnet.ophis.fi'
const OPHIS_ROBINHOOD_ORDERBOOK_URL = 'https://robinhood-mainnet.ophis.fi'

const OPHIS_ORDERBOOK_BASE_URLS = {
  ...(ARC_ENABLED ? { [ARC_CHAIN_ID]: ARC_ORDERBOOK_URL } : {}),
  ...(HYPEREVM_TRADING ? { [HYPEREVM_CHAIN_ID]: HYPEREVM_ORDERBOOK_URL } : {}),
  [SupportedChainId.MAINNET]: `${PROD_BASE_URL}/mainnet`,
  [SupportedChainId.GNOSIS_CHAIN]: `${PROD_BASE_URL}/xdai`,
  [SupportedChainId.ARBITRUM_ONE]: `${PROD_BASE_URL}/arbitrum_one`,
  [SupportedChainId.BASE]: `${PROD_BASE_URL}/base`,
  [SupportedChainId.SEPOLIA]: `${PROD_BASE_URL}/sepolia`,
  [SupportedChainId.POLYGON]: `${PROD_BASE_URL}/polygon`,
  [SupportedChainId.AVALANCHE]: `${PROD_BASE_URL}/avalanche`,
  [SupportedChainId.BNB]: `${PROD_BASE_URL}/bnb`,
  [SupportedChainId.LINEA]: `${PROD_BASE_URL}/linea`,
  [SupportedChainId.PLASMA]: `${PROD_BASE_URL}/plasma`,
  [SupportedChainId.INK]: `${PROD_BASE_URL}/ink`,
  // Ophis OP mainnet orderbook (verified live)
  [10 as unknown as SupportedChainId]: OPHIS_OP_ORDERBOOK_URL,
  // Ophis Robinhood Chain mainnet orderbook
  [4663 as unknown as SupportedChainId]: OPHIS_ROBINHOOD_ORDERBOOK_URL,
} as unknown as ApiBaseUrls

const envBaseUrls = process.env.REACT_APP_ORDER_BOOK_URLS
  ? JSON.parse(process.env.REACT_APP_ORDER_BOOK_URLS)
  : undefined

const baseUrls: ApiBaseUrls & { [ARC_CHAIN_ID]?: string } = {
  ...OPHIS_ORDERBOOK_BASE_URLS,
  ...envBaseUrls,
}
if (HYPEREVM_TRADING) baseUrls[HYPEREVM_CHAIN_ID] = HYPEREVM_ORDERBOOK_URL
else delete baseUrls[HYPEREVM_CHAIN_ID]

// Use the orderbook that served the data. A local UI can target the production API.
export function solverRegistryEnvironment(chainId: SupportedChainId): 'prod' | 'staging' | undefined {
  const base = baseUrls[chainId]?.replace(/\/$/, '')
  if (base && base === OPHIS_ORDERBOOK_BASE_URLS[chainId]?.replace(/\/$/, '')) return 'prod'
  if (base?.startsWith('https://barn.api.cow.fi/')) return 'staging'
  return undefined
}

const legacyAdapter = new EthersV5Adapter({
  provider: getRpcProvider(chainId)!,
})

setGlobalAdapter(legacyAdapter)

export const orderBookApi = new OrderBookApi({
  env: isBarnBackendEnv ? 'staging' : 'prod',
  baseUrls,
  backoffOpts: {
    ...DEFAULT_BACKOFF_OPTIONS,
    retry: (error, attempt) =>
      retryOrderBookRequest(
        error,
        attempt,
        ARC_ENABLED ? baseUrls[ARC_CHAIN_ID] : undefined,
        baseUrls[HYPEREVM_CHAIN_ID],
      ),
  },
})

export const metadataApiSDK = new MetadataApi()

export function CowSdkUpdater(): null {
  const publicClient = usePublicClient()
  const attributedPublicClient = useMemo(() => publicClient && withOphisBasePublicClient(publicClient), [publicClient])
  const { data: walletClient } = useWalletClient()
  const attributedWalletClient = useMemo(() => walletClient && withOphisBaseWalletClient(walletClient), [walletClient])
  const { chainId, account } = useWeb3React()
  const provider = useWalletProvider()

  useEffect(() => {
    if (!LAUNCH_DARKLY_VIEM_MIGRATION) return
    if (!attributedPublicClient) return
    if (attributedWalletClient) {
      // TODO: fix the type casting
      setGlobalAdapter(
        new ViemAdapter({
          provider: attributedPublicClient,
          walletClient: attributedWalletClient,
        }) as AbstractProviderAdapter,
      )
    } else {
      setGlobalAdapter(
        new ViemAdapter({ provider: attributedPublicClient, signer: PERMIT_ACCOUNT }) as AbstractProviderAdapter,
      )
    }
  }, [attributedPublicClient, attributedWalletClient])

  useEffect(() => {
    if (LAUNCH_DARKLY_VIEM_MIGRATION) return
    if (!provider) return
    // Reads: the wallet first, the app RPC when the wallet's RPC fails (see cowSdk.utils.ts).
    // Signing stays on the wallet; the signer adapter keeps its own provider, so a
    // wallet JsonRpcSigner is never re-connected.
    legacyAdapter.setProvider(withAppRpcFallback(chainId, provider))
    legacyAdapter.setSigner(provider.getSigner())
  }, [chainId, account, provider])

  return null
}
