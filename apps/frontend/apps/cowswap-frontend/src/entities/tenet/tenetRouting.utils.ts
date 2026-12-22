import { TokenWithLogo, USDC, USDT0_LOGO_URL, isCircleToken } from '@cowprotocol/common-const'
import { isIframe, isInjectedWidget } from '@cowprotocol/common-utils'
import { AdditionalTargetChainId, areAddressesEqual, type SupportedChainId } from '@cowprotocol/cow-sdk'
import { type BuyTokensParams } from '@cowprotocol/sdk-bridging'

import { OPHIS_SOLANA_CONFIG } from 'entities/solana'

import { TENET_ENABLED } from 'common/constants/featureFlags'

import { TENET_ASSETS, TENET_NETWORKS, type Network, type TenetAsset } from './tenet.const'

export function tenetChains(): number[] {
  return TENET_ENABLED && (!isIframe() || isInjectedWidget()) ? TENET_NETWORKS.map((n) => n.chainId) : []
}

export interface TenetPair {
  source: number
  destination: number
  asset: TenetAsset
  swap: boolean
}

function supportsSwap(network: Network, address: string): boolean {
  const usdc = USDC[network.chainId as SupportedChainId]
  return (
    (usdc?.decimals === 6 && isCircleToken(usdc) && areAddressesEqual(usdc.address, address)) ||
    TENET_ASSETS.some((name) => areAddressesEqual(network[name]?.token, address))
  )
}

export function tenetPairs(source: number, destination: number, sell?: string): TenetPair[] {
  if (source === destination || !tenetChains().includes(source)) return []
  const from: Network | undefined = TENET_NETWORKS.find((n) => n.chainId === source)
  const to: Network | undefined = TENET_NETWORKS.find((n) => n.chainId === destination)
  if (!from || !to) return []
  return TENET_ASSETS.flatMap((asset) => {
    if (!from[asset] || !to[asset]) return []
    const swap = !!sell && !areAddressesEqual(sell, from[asset].token)
    if (swap && sell && !supportsSwap(from, sell)) return []
    return [{ source, destination, asset, swap }]
  })
}

export const SOLANA_USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

export function meshSource(id: number, address?: string): 1 | 42161 | undefined {
  if ((id !== 1 && id !== 42161) || !address || !tenetChains().includes(id)) return
  const listing: Network | undefined = TENET_NETWORKS.find((n) => n.chainId === id)
  return OPHIS_SOLANA_CONFIG?.chain === 'solana:mainnet' && areAddressesEqual(listing?.USDT0?.token, address)
    ? id
    : undefined
}

export function tenetBuyTokens(params?: BuyTokensParams): TokenWithLogo[] {
  if (!params?.sellChainId || !params.buyChainId) return []
  const { sellChainId, buyChainId, sellTokenAddress } = params
  if (buyChainId === AdditionalTargetChainId.SOLANA && meshSource(sellChainId, sellTokenAddress))
    return [new TokenWithLogo('/logos/token-usdt.png', buyChainId, SOLANA_USDT, 6, 'USDT', 'Tether USD')]
  const to: Network | undefined = TENET_NETWORKS.find((n) => n.chainId === buyChainId)
  return tenetPairs(sellChainId, buyChainId, sellTokenAddress).flatMap(({ asset }) => {
    const address = to?.[asset]?.token
    const symbol = buyChainId === 1 && asset !== 'USAT' ? asset.slice(0, -1) : asset
    const tetherLogo = buyChainId === 1 ? '/logos/token-usdt.png' : USDT0_LOGO_URL
    const logo = asset === 'USAT' ? undefined : asset === 'USDT0' ? tetherLogo : '/logos/token-xaut.png'
    return address
      ? [TokenWithLogo.fromToken({ chainId: buyChainId, address, decimals: 6, symbol, name: asset }, logo)]
      : []
  })
}
