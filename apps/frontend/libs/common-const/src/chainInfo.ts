import {
  AdditionalTargetChainId,
  arbitrumOne,
  avalanche,
  base,
  bitcoin,
  bnb,
  ChainInfo,
  gnosisChain,
  HttpsString,
  ink,
  isEvmChainInfo,
  linea,
  mainnet,
  optimism,
  plasma,
  polygon,
  sepolia,
  solana,
  SupportedChainId,
  TargetChainId,
} from '@cowprotocol/cow-sdk'

import { ARC_CHAIN_ID, ARC_ENABLED_CHAIN_IDS, ARC_LABEL } from './arc.const'
import {
  STARKNET_CHAIN_ID,
  ZCASH_CHAIN_ID,
  HYPERCORE_CHAIN_ID,
  HYPERLIQUID_LOGO,
  MONAD_CHAIN_ID,
  SUI_CHAIN_ID,
  TRON_CHAIN_ID,
  XLAYER_CHAIN_ID,
} from './bridgeDestination.const'
import { BRIDGE_DESTINATION_CHAIN_INFO } from './bridgeDestinationChains'
import { HYPEREVM_CHAIN_ID, HYPEREVM_ENABLED_CHAIN_IDS, HYPEREVM_ENABLED } from './hyperevm.const'
import { NATIVE_CURRENCIES } from './nativeAndWrappedTokens'
import {
  ROBINHOOD_CHAIN_BRIDGE,
  ROBINHOOD_CHAIN_DOCS,
  ROBINHOOD_CHAIN_EXPLORER,
  ROBINHOOD_CHAIN_LOGO,
} from './robinhood.const'
import { TokenWithLogo } from './types'

export interface BaseChainInfo {
  readonly docs: HttpsString
  readonly bridge?: HttpsString
  readonly explorer: HttpsString
  readonly infoLink: HttpsString
  readonly logo: { light: HttpsString; dark: HttpsString }
  readonly name: string
  readonly addressPrefix: string
  readonly label: string
  readonly eip155Label?: string
  readonly urlAlias: string
  readonly helpCenterUrl?: string
  readonly explorerTitle: string
  readonly color: string
  readonly nativeCurrency: TokenWithLogo
  /** Explorer path segment for an address page when it is not `address` (e.g. Suiscan uses `account`). */
  readonly addressPath?: string
  /** Explorer path segment for a token page when it differs from addressPath (Suiscan `coin`, Tronscan `token20`, Hyperliquid `token`). */
  readonly tokenPath?: string
  /** Explorer path segment for a transaction page when it is not `tx` (Tronscan uses `transaction`). */
  readonly txPath?: string
}

export type ChainInfoMap = Record<TargetChainId, BaseChainInfo>

function mapChainInfoToBaseChainInfo(
  chainInfo: ChainInfo,
): Pick<
  BaseChainInfo,
  'docs' | 'bridge' | 'explorer' | 'infoLink' | 'logo' | 'addressPrefix' | 'label' | 'explorerTitle' | 'color'
> & { eip155Label?: string } {
  return {
    docs: chainInfo.docs.url,
    bridge: chainInfo.bridges?.[0]?.url,
    explorer: chainInfo.blockExplorer.url ?? '',
    infoLink: chainInfo.website.url,
    logo: {
      light: chainInfo.logo.light as HttpsString,
      dark: chainInfo.logo.dark as HttpsString,
    },
    addressPrefix: chainInfo.addressPrefix,
    label: chainInfo.label,
    explorerTitle: chainInfo.blockExplorer.name,
    color: chainInfo.color,
    eip155Label: isEvmChainInfo(chainInfo) ? chainInfo.eip155Label : undefined,
  }
}

export const BITCOIN_CHAIN = {
  ...bitcoin,
  blockExplorer: { name: 'mempool.space', url: 'https://mempool.space' },
} satisfies ChainInfo

/**
 * Map with chain information for supported networks.
 * Ordered by relevance, first is most relevant.
 * Keep in mind when iterating over this map that the order of keys is guaranteed to be numerically sorted.
 * So this order is mostly for reference and not for iteration.
 */
// Official Arc mark, served with the app so wallet browsers need no third-party image fetch.
const ARC_LOGO = 'https://swap.ophis.fi/logos/chain-arc-network.svg' as HttpsString

export const CHAIN_INFO: ChainInfoMap = {
  ...(HYPEREVM_ENABLED && {
    [HYPEREVM_CHAIN_ID]: {
      docs: 'https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm',
      explorer: 'https://hyperevmscan.io',
      infoLink: 'https://hyperliquid.xyz',
      logo: { light: HYPERLIQUID_LOGO as HttpsString, dark: HYPERLIQUID_LOGO as HttpsString },
      addressPrefix: 'hyperevm',
      label: 'HyperEVM',
      eip155Label: 'HyperEVM',
      explorerTitle: 'HyperEVMScan',
      color: '#97FCE4',
      name: 'hyperevm',
      urlAlias: 'hyperevm',
      nativeCurrency: NATIVE_CURRENCIES[HYPEREVM_CHAIN_ID],
    } satisfies BaseChainInfo,
  }),
  [ARC_CHAIN_ID]: {
    docs: 'https://docs.arc.io',
    explorer: 'https://arcscan.app',
    infoLink: 'https://www.arc.io',
    logo: { light: ARC_LOGO, dark: ARC_LOGO },
    addressPrefix: 'arc',
    label: ARC_LABEL,
    eip155Label: ARC_LABEL,
    explorerTitle: 'Arcscan',
    color: '#2775ca',
    name: 'arc',
    urlAlias: 'arc',
    nativeCurrency: NATIVE_CURRENCIES[ARC_CHAIN_ID],
  },
  [SupportedChainId.MAINNET]: {
    ...mapChainInfoToBaseChainInfo(mainnet),
    name: 'ethereum',
    urlAlias: '',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.MAINNET],
  },
  [SupportedChainId.BNB]: {
    ...mapChainInfoToBaseChainInfo(bnb),
    name: 'bnb',
    urlAlias: 'bnb',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.BNB],
  },
  [SupportedChainId.BASE]: {
    ...mapChainInfoToBaseChainInfo(base),
    name: 'base',
    urlAlias: 'base',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.BASE],
  },
  [SupportedChainId.ARBITRUM_ONE]: {
    ...mapChainInfoToBaseChainInfo(arbitrumOne),
    name: 'arbitrum_one',
    urlAlias: 'arb1',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.ARBITRUM_ONE],
  },
  [SupportedChainId.POLYGON]: {
    ...mapChainInfoToBaseChainInfo(polygon),
    name: 'polygon',
    urlAlias: 'pol',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.POLYGON],
  },
  [SupportedChainId.AVALANCHE]: {
    ...mapChainInfoToBaseChainInfo(avalanche),
    name: 'avalanche',
    urlAlias: 'avax',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.AVALANCHE],
  },
  [SupportedChainId.GNOSIS_CHAIN]: {
    ...mapChainInfoToBaseChainInfo(gnosisChain),
    name: 'gnosis_chain',
    urlAlias: 'gc',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.GNOSIS_CHAIN],
  },
  [SupportedChainId.LINEA]: {
    ...mapChainInfoToBaseChainInfo(linea),
    name: 'linea',
    urlAlias: 'linea',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.LINEA],
  },
  [SupportedChainId.PLASMA]: {
    ...mapChainInfoToBaseChainInfo(plasma),
    name: 'plasma',
    urlAlias: 'plasma',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.PLASMA],
  },
  [SupportedChainId.INK]: {
    ...mapChainInfoToBaseChainInfo(ink),
    name: 'ink',
    urlAlias: 'ink',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.INK],
  },
  [SupportedChainId.SEPOLIA]: {
    ...mapChainInfoToBaseChainInfo(sepolia),
    name: 'sepolia',
    urlAlias: 'sepolia',
    nativeCurrency: NATIVE_CURRENCIES[SupportedChainId.SEPOLIA],
  },
  [AdditionalTargetChainId.SOLANA]: {
    ...mapChainInfoToBaseChainInfo(solana),
    name: 'solana',
    urlAlias: 'solana',
    nativeCurrency: NATIVE_CURRENCIES[AdditionalTargetChainId.SOLANA],
  },
  [AdditionalTargetChainId.BITCOIN]: {
    ...mapChainInfoToBaseChainInfo(BITCOIN_CHAIN),
    name: 'bitcoin',
    urlAlias: 'bitcoin',
    nativeCurrency: NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN],
  },
  [AdditionalTargetChainId.OPTIMISM]: {
    ...mapChainInfoToBaseChainInfo(optimism),
    name: 'optimism',
    urlAlias: 'opt',
    nativeCurrency: NATIVE_CURRENCIES[AdditionalTargetChainId.OPTIMISM],
  },
  [4663 as unknown as SupportedChainId]: {
    docs: ROBINHOOD_CHAIN_DOCS,
    bridge: ROBINHOOD_CHAIN_BRIDGE,
    explorer: ROBINHOOD_CHAIN_EXPLORER,
    infoLink: ROBINHOOD_CHAIN_DOCS,
    logo: {
      light: ROBINHOOD_CHAIN_LOGO,
      dark: ROBINHOOD_CHAIN_LOGO,
    },
    addressPrefix: 'rbh',
    label: 'Robinhood Chain',
    eip155Label: 'Robinhood Chain',
    explorerTitle: 'Robinhood Chain Blockscout',
    // Brand neon per the Robinhood Chain team (2026-08-02); drives
    // getChainAccentColors() in the token-picker chain selector. The old
    // #00C805 green is retired.
    color: '#CCFF00',
    name: 'robinhood',
    urlAlias: 'robinhood',
    nativeCurrency: NATIVE_CURRENCIES[4663 as unknown as SupportedChainId],
  },
}

/**
 * Sorted array of chain IDs in order of relevance.
 * TODO: Sort by TVL? Reference: https://defillama.com/chain/gnosis
 */
export const SORTED_CHAIN_IDS: SupportedChainId[] = [
  ...ARC_ENABLED_CHAIN_IDS,
  SupportedChainId.MAINNET,
  SupportedChainId.BNB,
  SupportedChainId.BASE,
  SupportedChainId.ARBITRUM_ONE,
  SupportedChainId.POLYGON,
  SupportedChainId.AVALANCHE,
  SupportedChainId.LINEA, // TODO: decide where to place Linea
  SupportedChainId.PLASMA, // TODO: decide where to place Plasma
  SupportedChainId.INK, // TODO: decide where to place Ink
  SupportedChainId.GNOSIS_CHAIN,
  AdditionalTargetChainId.OPTIMISM as unknown as SupportedChainId,
  4663 as unknown as SupportedChainId, // Ophis fork: Robinhood Chain
  ...HYPEREVM_ENABLED_CHAIN_IDS,
]

/**
 * Sorted array of chain IDs in order of relevance.
 * TODO: Sort by TVL? Reference: https://defillama.com/chain/gnosis
 */
export const SORTED_DST_CHAIN_IDS: TargetChainId[] = [
  ...ARC_ENABLED_CHAIN_IDS,
  SupportedChainId.MAINNET,
  SupportedChainId.BNB,
  SupportedChainId.BASE,
  SupportedChainId.ARBITRUM_ONE,
  SupportedChainId.POLYGON,
  SupportedChainId.AVALANCHE,
  SupportedChainId.LINEA, // TODO: decide where to place Linea
  SupportedChainId.PLASMA, // TODO: decide where to place Plasma
  SupportedChainId.INK, // TODO: decide where to place Ink
  SupportedChainId.GNOSIS_CHAIN,
  AdditionalTargetChainId.OPTIMISM,
  4663 as unknown as TargetChainId, // Ophis fork: Robinhood Chain
  MONAD_CHAIN_ID as TargetChainId, // Ophis fork: NEAR Intents destination only
  XLAYER_CHAIN_ID as TargetChainId, // Ophis fork: NEAR Intents destination only
  AdditionalTargetChainId.SOLANA,
  SUI_CHAIN_ID as TargetChainId, // Ophis fork: NEAR Intents destination only (non-EVM)
  TRON_CHAIN_ID as TargetChainId, // Ophis fork: NEAR Intents destination only (non-EVM)
  HYPERCORE_CHAIN_ID as TargetChainId, // Ophis fork: NEAR Intents destination only (non-EVM)
  STARKNET_CHAIN_ID as TargetChainId,
  ZCASH_CHAIN_ID as TargetChainId,
  AdditionalTargetChainId.BITCOIN,
]

export const CHAIN_INFO_ARRAY: BaseChainInfo[] = SORTED_CHAIN_IDS.map((id) => CHAIN_INFO[id])

export function getChainInfo(chainId: TargetChainId): BaseChainInfo {
  // Bridge-only destinations (Monad, X Layer) are not trading chains, so they
  // live outside CHAIN_INFO; see bridgeDestinationChains.ts.
  return CHAIN_INFO[chainId] ?? (BRIDGE_DESTINATION_CHAIN_INFO[chainId as number] as BaseChainInfo)
}
