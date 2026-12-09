import { ROBINHOOD_CHAIN_EXPLORER, ROBINHOOD_CHAIN_PUBLIC_RPC, USDG_LOGO_URL } from '@cowprotocol/common-const'

import { defineChain, parseAbi, type Address, type Chain } from 'viem'
import { arbitrum, base, ink, mainnet } from 'viem/chains'

// Production values from docs.paxos.com/guides/path/supported-networks, read
// back from the live messengers and tokens on 2026-12-07. Never take them from elsewhere.
export const PAXOS_PATH_API = 'https://api.paxos.com/v2'
export const PAXOS_PATH_TERMS = 'https://www.paxos.com/terms-and-conditions'
// Every PATH amount is carried in 6-decimal PATH Messenger units.
export const PAXOS_PATH_DECIMALS = 6
// features bit 0: Paxos submits the mint and deducts its delivery fee.
export const PAXOS_PATH_AUTO_DELIVERY = 1n
export const PAXOS_PATH_QUOTE_LIFETIME_MS = 60_000

const robinhood = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [ROBINHOOD_CHAIN_PUBLIC_RPC] } },
  blockExplorers: { default: { name: 'Blockscout', url: ROBINHOOD_CHAIN_EXPLORER } },
})

export interface PaxosPathNetwork {
  chain: Chain
  rpc: string
  /** PATH chain ID. Not the EIP-155 chain ID. */
  pathChainId: number
  /** Network name in the PATH API. */
  apiName: string
  messenger: Address
}

// ponytail: EVM networks the app already serves with a wallet. X Layer, Mantle
// and Solana are PATH networks too; add them when the app can sign there.
// Each rpc is a keyless endpoint from another provider than the app's default for that
// network: a recovery read, or a claim before its authorization expires, must survive one
// provider's outage or rate limit.
export const PAXOS_PATH_NETWORKS: readonly PaxosPathNetwork[] = [
  {
    chain: mainnet,
    rpc: 'https://ethereum-rpc.publicnode.com',
    pathChainId: 1,
    apiName: 'ETHEREUM',
    messenger: '0x40D16A860e295fb4E096Cdb5e99C32721194add4',
  },
  {
    chain: arbitrum,
    rpc: 'https://arb1.arbitrum.io/rpc',
    pathChainId: 2,
    apiName: 'ARBITRUM_ONE',
    messenger: '0x9DB353112A0b78cC12aEAD618f792c826D5C679A',
  },
  {
    chain: base,
    rpc: 'https://base-rpc.publicnode.com',
    pathChainId: 3,
    apiName: 'BASE',
    messenger: '0x3FA5458C54e5A40923552bC6FE2992FFd803fC75',
  },
  {
    chain: ink,
    rpc: 'https://rpc-gel.inkonchain.com',
    pathChainId: 4,
    apiName: 'INK',
    messenger: '0x9a9165Ebd450ac4C20f11e29bdA5CBe141458058',
  },
  {
    chain: robinhood,
    rpc: 'https://robinhood.drpc.org',
    pathChainId: 8,
    apiName: 'ROBINHOOD',
    messenger: '0xB1d84E3fE81Ed394677FDa105bF966288287d656',
  },
]

export function paxosPathNetwork(chainId: number): PaxosPathNetwork {
  const network = PAXOS_PATH_NETWORKS.find((item) => item.chain.id === chainId)
  if (!network) throw new Error('Unsupported Paxos PATH network')
  return network
}

export const PAXOS_PATH_ASSET_SYMBOLS = ['USDG', 'PAXG'] as const
export type PaxosPathAsset = (typeof PAXOS_PATH_ASSET_SYMBOLS)[number]

interface PaxosPathAssetInfo {
  /** Asset domain ID in the PATH contracts. */
  domain: number
  decimals: number
  name: string
  logo: string
  /** Token contract by EIP-155 chain ID. */
  tokens: Readonly<Record<number, Address | undefined>>
}

export const PAXOS_PATH_ASSETS: Readonly<Record<PaxosPathAsset, PaxosPathAssetInfo>> = {
  USDG: {
    domain: 3,
    decimals: 6,
    name: 'Global Dollar',
    logo: USDG_LOGO_URL,
    tokens: {
      1: '0xe343167631d89B6Ffc58B88d6b7fB0228795491D',
      42161: '0x004B506865409877C9fA29bfb1ebA929984B9bbC',
      57073: '0xe343167631d89B6Ffc58B88d6b7fB0228795491D',
      4663: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
    },
  },
  PAXG: {
    domain: 4,
    decimals: 18,
    name: 'Paxos Gold',
    logo: '/logos/token-paxg.png',
    tokens: {
      1: '0x45804880De22913dAFE09f4980848ECE6EcbAf78',
      8453: '0xe904AEA5E1b110c9174728fA2efFc8aeD19E98Ef',
      4663: '0x121BbE58fe4684057FB66d2dd535A19e16B4f66F',
    },
  },
}

export function paxosPathToken(chainId: number, asset: PaxosPathAsset): Address {
  const token = PAXOS_PATH_ASSETS[asset].tokens[chainId]
  if (!token) throw new Error(`Paxos PATH does not carry ${asset} on this network`)
  return token
}

export const PAXOS_PATH_ABI = parseAbi([
  'function sendTo(address burnToken,uint256 amount,uint16 destinationChainId,bytes32 destinationAddress,uint64 features)',
  'function completeSend(bytes borshAttestation,bytes witnessSignature,bytes attestorSignature,uint128 mintAmount,uint64 expirationTimestamp)',
  'function getOutboundTokenConfig(uint16 destinationChainId,address burnToken) view returns (bool configured,uint32 assetDomainId,uint8 decimalDelta,uint128 maxCanonicalAmount,uint8 destinationAddressFormat)',
  'function getRemainingOutbound(uint16 destinationChainId,uint32 assetDomainId,uint256 timestamp) view returns (uint256)',
  'function getRemainingInbound(uint16 sourceChainId,uint32 assetDomainId,uint256 timestamp) view returns (uint256)',
  'function burnsPaused() view returns (bool)',
  'function mintsPaused() view returns (bool)',
  'function openToAll() view returns (bool)',
  'function pathChainId() view returns (uint16)',
  'function usedNonces(bytes16 nonce) view returns (bool)',
  'event CrossChainSendInitiated(uint16 sourceChainId,uint64 burnNonce,address indexed sender,uint16 destinationChainId,bytes32 destinationAddress,uint32 assetDomainId,uint128 canonicalAmount,uint32 instructionIndex,uint64 features,bytes16 nonce,bytes32 indexed receipt)',
])

/** The PATH tokens' own guards, read on the destination network before a burn. */
export const PAXOS_PATH_TOKEN_ABI = parseAbi([
  'function isFrozen(address account) view returns (bool)',
  'function paused() view returns (bool)',
])
