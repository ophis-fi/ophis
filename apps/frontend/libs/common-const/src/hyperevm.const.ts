import {
  BARN_ETH_FLOW_ADDRESSES,
  ETH_FLOW_ADDRESSES,
  registerEvmChainIds,
  SupportedChainId,
  WRAPPED_NATIVE_CURRENCIES,
} from '@cowprotocol/cow-sdk'

import { HYPERLIQUID_LOGO } from './bridgeDestination.const'
import { TokenWithLogo } from './types'

export const HYPEREVM_CHAIN_ID = 999 as SupportedChainId

export function isHyperEvmCurrency(currency: { chainId: number } | null | undefined): boolean {
  return currency?.chainId === HYPEREVM_CHAIN_ID
}

// Keep wallet registration closed until the complete signing flow ships.
export const HYPEREVM_LOCAL = false as boolean
export const HYPEREVM_SUPERVISED = false as boolean
export const HYPEREVM_ORDERBOOK_URL = 'https://hyperevm.ophis.fi'
export const HYPEREVM_TRADING = false as boolean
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
