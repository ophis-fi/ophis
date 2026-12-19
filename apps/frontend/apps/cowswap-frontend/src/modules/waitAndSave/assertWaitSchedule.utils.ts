import { SupportedChainId } from '@cowprotocol/cow-sdk'

import { t } from '@lingui/core/macro'

import { getWaitBase } from './getWaitBase.utils'
import { fetchSchedule } from './schedule.service'

// Permit and receiver checks can outlive the schedule shown in the confirmation.
export async function assertWaitSchedule(chainId: SupportedChainId, batch: number): Promise<void> {
  const base = getWaitBase(chainId)
  const current = base && (await fetchSchedule(base, chainId).catch(() => null))
  if (!current || current.nextBatch !== batch) {
    throw new Error(t`The quote or scheduled batch has changed. Review the swap again.`)
  }
}
