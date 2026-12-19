import { ReactNode } from 'react'

import { useMachineTimeMs } from '@cowprotocol/common-hooks'

import { useLingui } from '@lingui/react/macro'

import { useLocalTimeOffset } from 'common/containers/InvalidLocalTimeWarning/localTimeOffsetState'
import { waitTime } from 'common/utils/isWaitAndSave.utils'

import { Title } from '../TransactionSubmittedContent/styled'

export function WaitForBatch({ start, children }: { start: number; children: ReactNode }): ReactNode {
  const { t } = useLingui()
  const offset = useLocalTimeOffset() ?? 0
  const seconds = start - waitTime(useMachineTimeMs(1000), offset)
  if (seconds <= 0) return children
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  return (
    <div>
      <Title>{t`Wait & Save`}</Title>
      <p role="timer">{t`Expected batch in ${duration}`}</p>
      <p>{t`If the batch misses, your order stays in regular auctions until it fills or expires.`}</p>
    </div>
  )
}
