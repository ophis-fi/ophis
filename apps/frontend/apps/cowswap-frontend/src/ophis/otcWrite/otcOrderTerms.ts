import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { OPHIS_ETHEREUM_OTC_MANIFEST, SWAPBOARD_V1_ADDRESS } from 'ophis/otc'
import { encodeAbiParameters, keccak256, maxUint256, parseAbiParameters, type Hex } from 'viem'

import type { OtcManifest, OtcOrder } from 'ophis/otc'

const TERMS = parseAbiParameters('uint256, address, uint256, address, address, uint256, address, uint256')

export function reviewedOtcTermsHash(order: OtcOrder, manifest: OtcManifest): Hex {
  return keccak256(
    encodeAbiParameters(TERMS, [
      BigInt(manifest.chainId),
      manifest.contract.address,
      order.orderId,
      order.maker,
      order.tokenA,
      order.amountA,
      order.tokenB,
      order.amountB,
    ]),
  )
}

export function assertOtcEscrowVersion(manifest: OtcManifest): void {
  const legacyAddress = areAddressesEqual(manifest.contract.address, SWAPBOARD_V1_ADDRESS)
  if (manifest.version !== (legacyAddress ? 'swapboard-v1' : 'ophis-fees-v2')) {
    throw new Error('Ophis OTC escrow version and address disagree')
  }
}

export function otcPaymentAmounts(
  price: bigint,
  manifest: OtcManifest = OPHIS_ETHEREUM_OTC_MANIFEST,
): {
  makerFee: bigint
  takerFee: bigint
  makerNet: bigint
  takerTotal: bigint
} {
  const withFees = manifest.version === 'ophis-fees-v2'
  const makerFee = withFees ? price / 2000n : 0n
  const takerFee = withFees ? price / 1000n : 0n
  return { makerFee, takerFee, makerNet: price - makerFee, takerTotal: price + takerFee }
}

export function otcFillAmountAllowed(price: bigint, manifest: OtcManifest = OPHIS_ETHEREUM_OTC_MANIFEST): boolean {
  return otcPaymentAmounts(price, manifest).takerTotal < maxUint256
}
