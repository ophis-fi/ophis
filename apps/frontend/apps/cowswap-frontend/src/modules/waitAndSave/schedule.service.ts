import { MAX_VALID_TO_EPOCH } from '@cowprotocol/common-utils'

import { isVolumeOnlyChain } from 'ophis/partnerFeeDefault'

export interface BatchSchedule {
  hosted: boolean
  intervalSeconds: number
  nextBatch: number
  nextBatchValidTo: number
}

export interface WaitTiming {
  batch: number
  validTo: number
}

export function isOphisOrderbook(base: string, chainId: number): boolean {
  const network = ({ 10: 'optimism', 4663: 'robinhood', 5042: 'arc' } as Record<number, string>)[chainId]
  if (!network) return false
  const origin = base.replace(/\/$/, '')
  return (
    origin === `https://${network}-mainnet.ophis.fi` ||
    (process.env.NODE_ENV !== 'production' && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  )
}

export function parseSchedule(value: unknown, chainId: number): BatchSchedule | null {
  if (value === null || typeof value !== 'object') return null
  const {
    intervalSeconds,
    nextBatch,
    nextBatchValidTo,
    chainId: network,
  } = value as Partial<BatchSchedule & { chainId: number }>
  const hosted = !isVolumeOnlyChain(chainId)
  if (hosted ? network !== undefined : network !== chainId) return null
  if (intervalSeconds !== 300 || typeof nextBatch !== 'number') return null
  if (![Number.isSafeInteger(nextBatch), nextBatch > 0, nextBatch % intervalSeconds === 0].every(Boolean)) return null
  if (nextBatchValidTo !== nextBatch + 360 || nextBatchValidTo > MAX_VALID_TO_EPOCH) return null
  return { intervalSeconds, nextBatch, nextBatchValidTo, hosted }
}

export async function fetchSchedule(
  base: string,
  chainId: number,
  signal?: AbortSignal,
): Promise<BatchSchedule | null> {
  const path = isVolumeOnlyChain(chainId) ? 'ophis/wait_and_save' : 'canonical_batch_schedule'
  const timeout = AbortSignal.timeout(10000)
  const response = await fetch(`${base.replace(/\/$/, '')}/api/v1/${path}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
    redirect: 'error',
  })
  return response.ok ? parseSchedule(await response.json(), chainId) : null
}

export function waitTiming(schedule: BatchSchedule, now: number): WaitTiming | null {
  const { intervalSeconds, nextBatch, nextBatchValidTo } = schedule
  if (!Number.isSafeInteger(now) || nextBatch - now > intervalSeconds + 5 || now - nextBatch > intervalSeconds) {
    return null
  }
  // Roll the preview at equality. Only the order book assigns the actual start.
  const shift = Math.max(0, Math.floor((now - nextBatch) / intervalSeconds) + 1) * intervalSeconds
  const batch = nextBatch + shift
  const validTo = nextBatchValidTo + shift + (schedule.hosted ? 30 + (now % 30) : 0)
  return validTo <= MAX_VALID_TO_EPOCH ? { batch, validTo } : null
}
