import {
  BARN_ETH_FLOW_ADDRESSES,
  ETH_FLOW_ADDRESSES,
  registerEvmChainIds,
  SupportedChainId,
  WRAPPED_NATIVE_CURRENCIES,
} from '@cowprotocol/cow-sdk'
import type { Currency } from '@cowprotocol/currency'

import { HYPERLIQUID_LOGO } from './bridgeDestination.const'
import { TokenWithLogo } from './types'

export const HYPEREVM_CHAIN_ID = 999 as SupportedChainId

export function isHyperEvmCurrency(currency: { chainId: number } | null | undefined): boolean {
  return currency?.chainId === HYPEREVM_CHAIN_ID
}

const localOrigin = 'http://127.0.0.1:4319'
const preview = process.env.REACT_APP_HYPEREVM_PREVIEW === 'true'
export const HYPEREVM_LOCAL =
  process.env.NODE_ENV === 'development' &&
  preview &&
  typeof window !== 'undefined' &&
  window.location.origin === localOrigin

const publicOrderbook = 'https://hyperevm.ophis.fi'
export const HYPEREVM_SUPERVISED = process.env.REACT_APP_HYPEREVM_SUPERVISED === 'true'
export const HYPEREVM_ORDERBOOK_URL = HYPEREVM_SUPERVISED ? localOrigin : publicOrderbook
export const HYPEREVM_TRADING =
  !preview &&
  process.env.REACT_APP_HYPEREVM_ENABLED === 'true' &&
  process.env.REACT_APP_HYPEREVM_ORDERBOOK_URL === publicOrderbook &&
  (!HYPEREVM_SUPERVISED || (typeof window !== 'undefined' && window.location.origin === localOrigin))
export const HYPEREVM_ENABLED = HYPEREVM_LOCAL || HYPEREVM_TRADING
export const HYPEREVM_ENABLED_CHAIN_IDS: SupportedChainId[] = HYPEREVM_ENABLED ? [HYPEREVM_CHAIN_ID] : []
export const HYPEREVM_SETTLEMENT = '0x0864b65F1EFe752a699d119Ae0419E7331a8Bfce'
export const HYPEREVM_RELAYER = '0x842F655C9310C32e5932A0eBFa80c4Cd358c0205'
export const HYPEREVM_FLOW = '0xd031ce1c577cad1530bd8283caa6a6a106a5b61b'
export const HYPEREVM_RPC_URL = HYPEREVM_LOCAL
  ? `${window.location.origin}/api/hyperevm/rpc`
  : 'https://rpc.hyperliquid.xyz/evm'

if (HYPEREVM_ENABLED) registerEvmChainIds(HYPEREVM_ENABLED_CHAIN_IDS)

// The trading SDK reads these maps directly when preparing native orders.
if (HYPEREVM_TRADING) {
  ETH_FLOW_ADDRESSES[HYPEREVM_CHAIN_ID] = HYPEREVM_FLOW
  BARN_ETH_FLOW_ADDRESSES[HYPEREVM_CHAIN_ID] = HYPEREVM_FLOW
  WRAPPED_NATIVE_CURRENCIES[HYPEREVM_CHAIN_ID] = {
    chainId: HYPEREVM_CHAIN_ID,
    address: '0x5555555555555555555555555555555555555555',
    decimals: 18,
    symbol: 'WHYPE',
    name: 'Wrapped HYPE',
    logoUrl: HYPERLIQUID_LOGO,
  }
}

export const HYPEREVM_USDT0 = new TokenWithLogo(
  '/logos/token-usdt0.png',
  HYPEREVM_CHAIN_ID,
  '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb',
  6,
  'USDT0',
  'USDT0',
)

// Keep signing and the picker bound to the same reviewed contracts even
// when a wallet or cached list supplies different token metadata.
export const HYPEREVM_USDC = new TokenWithLogo(
  '/logos/hyperevm-usdc-250.png',
  HYPEREVM_CHAIN_ID,
  '0xb88339cb7199b77e23db6e890353e22632ba630f',
  6,
  'USDC',
  'USDC',
)

function listed(symbol: string, name: string, address: string, decimals: number, logo: string): TokenWithLogo {
  return new TokenWithLogo(`/logos/${logo}`, HYPEREVM_CHAIN_ID, address, decimals, symbol, name)
}

export const HYPEREVM_TOKENS: readonly TokenWithLogo[] = [
  HYPEREVM_USDT0,
  HYPEREVM_USDC,
  listed('UBTC', 'Unit Bitcoin', '0x9fdbda0a5e284c32744d2f17ee5c74b284993463', 8, 'hyperevm-ubtc.svg'),
  listed('UETH', 'Unit Ethereum', '0xbe6727b535545c67d5caa73dea54865b92cf7907', 18, 'hyperevm-ueth.svg'),
  listed('USOL', 'Unit Solana', '0x068f321fa8fb9f0d135f290ef6a3e2813e1c8a29', 9, 'hyperevm-usol.svg'),
  listed('kHYPE', 'Kinetiq Staked HYPE', '0xfd739d4e423301ce9385c1fb8850539d657c296d', 18, 'hyperevm-khype-250.png'),
  listed('UPUMP', 'Unit Pump', '0x27ec642013bcb3d80ca3706599d3cda04f6f4452', 6, 'hyperevm-upump.svg'),
  listed('KNTQ', 'Kinetiq', '0x000000000000780555bd0bca3791f89f9542c2d6', 18, 'hyperevm-kntq-250.png'),
  listed('PURR', 'Purr', '0x9b498c3c8a0b8cd8ba1d9851d40d186f1872b44e', 18, 'hyperevm-purr-250.png'),
  listed('XAUt0', 'Tether Gold Tokens', '0xf4d9235269a96aadafc9adae454a0618ebe37949', 6, 'hyperevm-xaut0-250.png'),
  listed('USDHL', 'Hyper USD', '0xb50a96253abdf803d85efcdce07ad8becbc52bd5', 6, 'hyperevm-usdhl-250.jpg'),
  listed('USDH', 'USDH', '0x111111a1a0667d36bd57c0a9f569b98057111111', 6, 'hyperevm-usdh-250.png'),
  listed('USDe', 'Ethena USDe', '0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34', 18, 'hyperevm-usde-250.png'),
  listed('USDM', 'Monetrix USD', '0xe2d2959f89b6389deb624bf076fe7d9e5401f377', 6, 'hyperevm-usdm-250.png'),
  listed('USDV', 'Delpho USDV', '0x8c6eb3c8d1fddc752684274fb4a3eb98dbe9cd26', 6, 'hyperevm-usdv-250.png'),
  listed(
    'beHYPE',
    'Hyperbeat x Ether.fi HYPE',
    '0xd8fc8f0b03eba61f64d08b0bef69d80916e5dda9',
    18,
    'hyperevm-behype-250.png',
  ),
  listed('LHYPE', 'Looped Hype', '0x5748ae796ae46a4f1348a1693de4b50560485562', 18, 'hyperevm-lhype-250.png'),
  listed('DRV', 'Derive', '0x9628bba16db41ea7fe1fd84f9ce53bc27c63f59b', 18, 'hyperevm-drv-250.png'),
  listed('NEST', 'NEST', '0x07c57e32a3c29d5659bda1d3efc2e7bf004e3035', 18, 'hyperevm-nest-250.png'),
  listed('KITTEN', 'Kittenswap', '0x618275f8efe54c2afa87bfb9f210a52f0ff89364', 18, 'hyperevm-kitten-250.jpg'),
  listed('SWAP', 'HyperSwap', '0x03832767bdf9a8ef007449942125ad605acfadb8', 18, 'hyperevm-swap-250.png'),
  listed('QONE', 'qONE', '0x4f9e014f620d83b08342c8bdff3043fb2220b727', 18, 'hyperevm-qone-250.jpg'),
  listed('TREAD', 'Tread.fi', '0xd5ee1c81fe161e985dce6b90713c965f9979cf80', 18, 'hyperevm-tread-250.png'),
]

export function isHyperEvmToken(currency: Currency): boolean {
  return HYPEREVM_TOKENS.some((token) => token.equals(currency) && token.decimals === currency.decimals)
}
