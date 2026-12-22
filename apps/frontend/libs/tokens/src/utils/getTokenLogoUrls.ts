import {
  ARC_CHAIN_ID,
  ARC_CIRBTC,
  ARC_EURC,
  ARC_USDC,
  ARC_USYC,
  cowprotocolTokenLogoUrl,
  TokenWithLogo,
  USDG_LOGO_URL,
  USDT0_LOGOS,
  WETH_MAINNET,
} from '@cowprotocol/common-const'
import { uriToHttp } from '@cowprotocol/common-utils'
import { areAddressesEqual, getAddressKey, SupportedChainId } from '@cowprotocol/cow-sdk'

import { trustTokenLogoUrl } from './trustTokenLogoUrl'

import MPS_LOGO from '../assets/mps.svg'

const ROBINHOOD_CHAIN_ID = 4663 as unknown as SupportedChainId
const ROBINHOOD_USDG_ADDRESS = '0x5fc5360d0400a0fd4f2af552add042d716f1d168'
const ROBINHOOD_WETH_ADDRESS = '0x0bd7d308f8e1639fab988df18a8011f41eacad73'
const ARC_CIRCLE_TOKENS = [ARC_USDC, ARC_EURC, ARC_CIRBTC, ARC_USYC]
export function getTokenLogoUrls(token: TokenWithLogo | undefined): string[] {
  const pinned = token?.address && USDT0_LOGOS[`${token.chainId}:${getAddressKey(token.address)}`]
  const fallbackUrls = token?.address ? getTokenLogoFallbacks(token.address, token.chainId as SupportedChainId) : []

  if (pinned) return [pinned, ...fallbackUrls]

  if (!token?.logoURI) {
    return fallbackUrls
  }

  const urls = /^\/logos\/[a-z0-9-]+\.(?:svg|png|jpg)$/i.test(token.logoURI)
    ? [token.logoURI]
    : uriToHttp(token.logoURI)

  if (fallbackUrls.length) {
    urls.push(...fallbackUrls.filter((url) => !urls.includes(url)))
  }

  return urls
}

function getArcTokenLogoUrls(address: string, chainId: SupportedChainId): string[] {
  // Saved favourites and address imports can predate the token-list artwork.
  if (chainId !== ARC_CHAIN_ID) return []
  const official = ARC_CIRCLE_TOKENS.find((token) => areAddressesEqual(token.address, address))
  return official?.logoURI ? [official.logoURI] : []
}

function getTokenLogoFallbacks(address: string, chainId: SupportedChainId): string[] {
  const logos = getArcTokenLogoUrls(address, chainId)
  const addressKey = getAddressKey(address)

  // Official asset: https://www.mtpelerin.com/brand
  if (
    (chainId === SupportedChainId.MAINNET &&
      areAddressesEqual(address, '0x96c645D3D3706f793Ef52C19bBACe441900eD47D')) ||
    (chainId === SupportedChainId.GNOSIS_CHAIN &&
      areAddressesEqual(address, '0xfa57AA7beED63D03Aaf85fFd1753f5f6242588fb'))
  ) {
    logos.push(MPS_LOGO)
  }

  // Robinhood's canonical Stock Token list currently omits logoURI, while its
  // first-party asset registry publishes every logo at this address-derived URL.
  // Put the bright official mark before generic list fallbacks. USDG and WETH
  // retain their official marks even when discovered outside the app's
  // canonical token constants and arrive without logoURI.
  if (chainId === ROBINHOOD_CHAIN_ID) {
    if (areAddressesEqual(address, ROBINHOOD_USDG_ADDRESS)) {
      logos.push(USDG_LOGO_URL)
    } else if (areAddressesEqual(address, ROBINHOOD_WETH_ADDRESS) && WETH_MAINNET.logoURI) {
      logos.push(WETH_MAINNET.logoURI)
    } else {
      logos.push(`https://cdn.robinhood.com/ncw_assets/logos/${addressKey}.png`)
    }
  }

  logos.push(
    cowprotocolTokenLogoUrl(addressKey, chainId),
    cowprotocolTokenLogoUrl(addressKey, SupportedChainId.MAINNET),
  )

  const trustLogo = trustTokenLogoUrl(address, chainId)

  if (trustLogo) {
    logos.push(trustLogo)
  }

  return logos
}
