import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { OPHIS_ETHEREUM_OTC_MANIFEST } from 'ophis/otc'
import { maxUint256, type Address } from 'viem'

import { OTC_CANARY_POLICY } from './otcCanary.const'
import { otcPaymentAmounts } from './otcOrderTerms'

import type { OtcCreateDraft, OtcWriteIntent } from './otcWrite.types'
import type { OtcManifest } from 'ophis/otc'

export interface OtcCanaryPair {
  readonly tokenA: Address
  readonly tokenB: Address
  readonly maxAmountA: bigint
  readonly maxAmountB: bigint
}

export interface OtcCanaryPolicy {
  readonly accounts: readonly Address[]
  readonly pairs: readonly OtcCanaryPair[]
  readonly expiresAt: bigint
}

export function isOtcCanaryAccount(account: Address | undefined, policy: OtcCanaryPolicy = OTC_CANARY_POLICY): boolean {
  return !!account && policy.accounts.some((allowed) => areAddressesEqual(allowed, account))
}

function validLimit(amount: bigint): boolean {
  return amount > 0n && amount <= maxUint256
}

/** Per-action token-unit caps cover both legs, in either direction; no price oracle is trusted. */
export function getOtcCanaryRestriction(
  intent: OtcWriteIntent,
  nowSeconds: bigint,
  policy: OtcCanaryPolicy = OTC_CANARY_POLICY,
  manifest: OtcManifest = OPHIS_ETHEREUM_OTC_MANIFEST,
): string | null {
  if (!isOtcCanaryAccount(intent.account, policy)) return 'This wallet is not in the OTC canary.'
  // Closing trading must not strand an admitted wallet's escrow or existing allowance.
  if (intent.kind === 'cancel' || intent.kind === 'revoke-create' || intent.kind === 'revoke-fill') return null
  if (nowSeconds < 0n || nowSeconds >= policy.expiresAt) return 'The OTC canary trading window is closed.'
  const terms = 'draft' in intent ? intent.draft : intent.order
  return pairRestriction(terms, policy, manifest)
}

function pairRestriction(terms: OtcCreateDraft, policy: OtcCanaryPolicy, manifest: OtcManifest): string | null {
  const pair = policy.pairs.find(
    (candidate) =>
      (areAddressesEqual(candidate.tokenA, terms.tokenA) && areAddressesEqual(candidate.tokenB, terms.tokenB)) ||
      (areAddressesEqual(candidate.tokenA, terms.tokenB) && areAddressesEqual(candidate.tokenB, terms.tokenA)),
  )
  if (!pair) return 'This token pair is not in the OTC canary.'
  const forward = areAddressesEqual(pair.tokenA, terms.tokenA)
  const maxA = forward ? pair.maxAmountA : pair.maxAmountB
  const maxB = forward ? pair.maxAmountB : pair.maxAmountA
  if (
    !validLimit(maxA) ||
    !validLimit(maxB) ||
    terms.amountA > maxA ||
    otcPaymentAmounts(terms.amountB, manifest).takerTotal > maxB
  ) {
    return 'The order exceeds an OTC canary token amount limit.'
  }
  return null
}

export function assertOtcWritePolicy(
  intent: OtcWriteIntent,
  nowSeconds: bigint,
  mode: string | undefined,
  manifest: OtcManifest = OPHIS_ETHEREUM_OTC_MANIFEST,
): void {
  if (
    mode === 'public' &&
    manifest.version === 'swapboard-v1' &&
    (intent.kind === 'create' || intent.kind === 'approve-create')
  ) {
    throw new Error('New public orders use the Ophis fee escrow')
  }
  if (mode === 'public') return
  if (mode !== 'canary') throw new Error('Ophis OTC writes are disabled')
  const restriction = getOtcCanaryRestriction(intent, nowSeconds, OTC_CANARY_POLICY, manifest)
  if (restriction) throw new Error(restriction)
}
