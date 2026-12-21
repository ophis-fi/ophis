import {
  createDecodeOnlyBungeeBridgeProvider,
  ophisAcrossApiOptions,
  registerOphisNearIntentsNetworks,
  RelayBridgeProvider,
  RELAY_ENABLED,
} from '@cowprotocol/common-const'
import { EnrichedOrder, SupportedChainId, TokenInfo } from '@cowprotocol/cow-sdk'
import { BridgingSdk } from '@cowprotocol/sdk-bridging'
import { fetchTokenList, OPHIS_TOKENS_LIST_SOURCE } from '@cowprotocol/tokens'

import { orderBookApi } from 'cowSdk'

import { OphisAcrossV5Provider } from './ophisAcrossV5Provider'
import { ACROSS_EXECUTABLE_SOURCE_IDS, OphisAcrossBridgeProvider } from './ophisBridgeProviders'
import { OphisNearIntentsBridgeProvider } from './ophisNearIntentsProvider.service'
import { signRelayHook } from './ophisRelayHooks.service'
import { tradingSdk } from './tradingSdk'

// NEAR networks the SDK does not ship (including Robinhood): registered before
// any provider is used; the SDK reads its network map at call time.
registerOphisNearIntentsNetworks()

// Bungee is registered DECODE-ONLY (shared class in common-const, also used by
// the explorer): it never quotes and never receives token-picker traffic, it
// only lets the SDK resolve historical Bungee orders by their appData hook dappId.
export const bungeeBridgeProvider = createDecodeOnlyBungeeBridgeProvider()

export const acrossBridgeProvider = new OphisAcrossV5Provider(
  new OphisAcrossBridgeProvider({ apiOptions: ophisAcrossApiOptions() }),
  newestOrders,
)

// The wallet's newest 5,000 orders on a chain, 1,000 (the orderbook's maximum) per request.
async function newestOrders(chainId: SupportedChainId, owner: string, offset = 0): Promise<EnrichedOrder[]> {
  const page = await orderBookApi.getOrders({ owner, offset, limit: 1000 }, { chainId })
  if (page.length < 1000 || offset >= 4000) return page
  return [...page, ...(await newestOrders(chainId, owner, offset + 1000))]
}

// Confidential quotes require authentication. Only loopback builds can preview BTC without a key.
// The Ophis subclass fixes the attestation hash the pinned SDK gets wrong AND
// adds referral attribution + the 3 bps integrator appFee (see its header).
export const nearIntentsBridgeProvider = new OphisNearIntentsBridgeProvider({
  apiKey: process.env.REACT_APP_NEAR_API_KEY || undefined,
})

// Isolate dry requests from every provider capable of returning a posting callback.
let previewSdk: BridgingSdk | undefined
export function bitcoinPreviewSdk(): BridgingSdk {
  return (previewSdk ??= new BridgingSdk({
    providers: [new OphisNearIntentsBridgeProvider({ apiKey: process.env.REACT_APP_NEAR_API_KEY || undefined }, true)],
    tradingSdk,
    orderBookApi,
  }))
}

const relayTokens: { list?: Promise<TokenInfo[]> } = {}
export const relayBridgeProvider = new RelayBridgeProvider({
  // Plasma's Shed/Weiroll path is verified for Relay independently of Across.
  isSourceRouteEnabled: (source, destination) =>
    source === SupportedChainId.PLASMA
      ? destination === SupportedChainId.BASE
      : ACROSS_EXECUTABLE_SOURCE_IDS.has(source),
  trustedTokens: () => {
    relayTokens.list ??= fetchTokenList({ source: OPHIS_TOKENS_LIST_SOURCE })
      .then((state) => state.list.tokens)
      .catch((error: unknown) => {
        relayTokens.list = undefined
        throw error
      })
    return relayTokens.list
  },
  signHook: (terms, ...args) => signRelayHook(newestOrders, terms, ...args),
})

export const defaultQuoteBridgeProviders = [
  acrossBridgeProvider,
  nearIntentsBridgeProvider,
  ...(RELAY_ENABLED ? [relayBridgeProvider] : []),
]

// Bungee LAST: the SDK's single-provider getQuote path takes providers[0] for
// a cross-chain request without checking getNetworks, and getAvailableProviders
// preserves this constructor order, so the decode-only entry must never be first.
export const bridgingSdk = new BridgingSdk({
  providers: [acrossBridgeProvider, nearIntentsBridgeProvider, relayBridgeProvider, bungeeBridgeProvider],
  enableLogging: !!localStorage.getItem('enableBridgingSdkLogs'),
  tradingSdk,
  orderBookApi,
})

/**
 * Provider ids the SDK must ALWAYS be able to resolve, whatever set is enabled
 * for quoting. getProviderFromAppData and getOrder search the SDK's available
 * list, so a historical Bungee order needs Bungee in it even when
 * BridgeProvidersUpdater narrows the quote providers (smart-contract wallets,
 * feature flags). Being available costs nothing: the provider advertises no
 * networks and no buy tokens, so no quote or token-list request reaches it.
 */
const DECODE_ONLY_PROVIDER_IDS: readonly string[] = [bungeeBridgeProvider.info.dappId, relayBridgeProvider.info.dappId]

/**
 * The one writer of the SDK's available list: the providers enabled for quoting
 * plus the decode-only registry entries. Every runtime update must go through
 * here so the decode entries can never be dropped.
 */
export function setQuoteBridgeProviders(quoteProviderIds: readonly string[]): void {
  const relayQuoteEnabled = quoteProviderIds.includes(relayBridgeProvider.info.dappId)
  if (relayBridgeProvider.quoteEnabled !== relayQuoteEnabled) bridgingSdk.clearCache()
  relayBridgeProvider.quoteEnabled = relayQuoteEnabled
  bridgingSdk.setAvailableProviders([...new Set([...quoteProviderIds, ...DECODE_ONLY_PROVIDER_IDS])])
}

// Ophis fork (Path A, 2026-05-20): the live providers are Across for EVM<->EVM
// (including Robinhood Chain, Ink and Linea) and NEAR Intents for
// EVM<->Solana/Bitcoin plus its EVM routes, including Robinhood Chain.
//
// Upstream cowswap gates Near + Across behind LaunchDarkly feature flags
// in `BridgeProvidersUpdater`. We don't run LaunchDarkly — the flags
// stay undefined → the updater's early-return preserves whatever's set
// here. To keep the contract simple, both quote providers are advertised
// to the bridging SDK from boot.
setQuoteBridgeProviders(defaultQuoteBridgeProviders.map((provider) => provider.info.dappId))
