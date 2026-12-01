import { OTC_MAINNET_ASSETS } from '@cowprotocol/common-const'
import { getAddressKey } from '@cowprotocol/cow-sdk'

import { getAddress, type Address } from 'viem'

export interface OtcTokenMeta {
  address: Address
  symbol: string
  name: string
  logoURI: string
  decimals: number
  escrowRisks: readonly string[]
}

export const OTC_CURATED_TOKENS: readonly OtcTokenMeta[] = Object.freeze(
  OTC_MAINNET_ASSETS.map(({ token, escrowRisks }) => {
    const { symbol, name, decimals } = token
    if (!symbol || !name) throw new Error('OTC token metadata is incomplete')
    return {
      address: getAddress(token.address),
      symbol,
      name,
      decimals,
      logoURI: `/logos/token-${symbol.toLowerCase()}.png`,
      escrowRisks,
    }
  }),
)

export const OTC_CURATED_TOKEN_COUNT = OTC_CURATED_TOKENS.length

const CURATED_BY_KEY = new Map(OTC_CURATED_TOKENS.map((token) => [getAddressKey(token.address), token]))

export function getOtcTokenMeta(address: string): OtcTokenMeta | null {
  return CURATED_BY_KEY.get(getAddressKey(address)) ?? null
}

/** True when both order legs are Ophis-curated (reviewed for escrow display). */
export function isOtcOrderDisplayReviewed(order: { tokenA: string; tokenB: string }): boolean {
  return getOtcTokenMeta(order.tokenA) !== null && getOtcTokenMeta(order.tokenB) !== null
}
