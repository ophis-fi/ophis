import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { OPHIS_PARTNER_FEE_RECIPIENT, OPHIS_SOVEREIGN_BASE_FEE_BPS } from 'ophis/partnerFeeDefault'

export function isOphisBaseFee(fee: unknown): boolean {
  if (!fee || typeof fee !== 'object' || !('volumeBps' in fee) || !('recipient' in fee)) return false
  return (
    fee.volumeBps === OPHIS_SOVEREIGN_BASE_FEE_BPS &&
    typeof fee.recipient === 'string' &&
    areAddressesEqual(fee.recipient, OPHIS_PARTNER_FEE_RECIPIENT)
  )
}

export type WaitMode = 'ophis' | 'cow'

// A positive quote offset includes response latency. Never rewind across a batch boundary.
export function waitTime(nowMs: number, offsetSeconds: number): number {
  return Math.floor(nowMs / 1000 - Math.min(0, offsetSeconds))
}

export function getWaitMode(metadata: unknown): WaitMode | 'conflict' | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined
  const ophis = 'ophisWaitAndSave' in metadata && metadata.ophisWaitAndSave === true
  const cow = 'enableWaitForCow' in metadata && metadata.enableWaitForCow === true
  if (ophis && cow) return 'conflict'
  if (ophis) return 'ophis'
  return cow ? 'cow' : undefined
}

export function isWaitAndSave(metadata: unknown): boolean {
  return !!getWaitMode(metadata)
}
