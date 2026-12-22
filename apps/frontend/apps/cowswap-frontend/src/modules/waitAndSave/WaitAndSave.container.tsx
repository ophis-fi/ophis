import { ReactNode, useId, useRef, useState } from 'react'

import { useMachineTimeMs } from '@cowprotocol/common-hooks'
import { Toggle, Tooltip } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'

import { useLingui } from '@lingui/react/macro'
import { isVolumeOnlyChain } from 'ophis/partnerFeeDefault'
import { Info } from 'react-feather'
import SVG from 'react-inlinesvg'

import { useLocalTimeOffset } from 'common/containers/InvalidLocalTimeWarning/localTimeOffsetState'
import { waitTime } from 'common/utils/isWaitAndSave.utils'

import DELIVERY_DATE from './delivery-date.svg'
import { useWaitAndSave } from './hooks/useWaitAndSave'
import { BatchSchedule, WaitTiming, waitTiming } from './schedule.service'
import * as styledEl from './WaitAndSave.styled'

function BatchCountdown({ schedule }: { schedule: BatchSchedule }): ReactNode {
  const { t } = useLingui()
  const offset = useLocalTimeOffset() ?? 0
  const now = waitTime(useMachineTimeMs(1000), offset)
  const timing = waitTiming(schedule, now)
  if (!timing) return null
  const remaining = timing.batch - now
  const duration = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`
  return <span role="timer">{t`Next batch in ${duration}`}</span>
}

function useFeeExplanation(): string {
  const { t } = useLingui()
  const { chainId } = useWalletInfo()
  return isVolumeOnlyChain(chainId)
    ? t`Skip the 0.01% Ophis base fee. Other fees may apply.`
    : t`The protocol waives eligible volume fees. Configured order fees still apply.`
}

function WaitInfo({ fee }: { fee: string }): ReactNode {
  const { t } = useLingui()
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <Tooltip
      containerRef={button}
      show={shown}
      wrapInContainer
      content={
        <span id={id} role="tooltip">
          {fee} {t`Batches run every five minutes. Prices can move while you wait. Your slippage limit still applies.`}
        </span>
      }
    >
      <styledEl.InfoButton
        type="button"
        ref={button}
        aria-label={t`About Smart Save`}
        aria-describedby={shown ? id : undefined}
        onFocus={() => setShown(true)}
        onBlur={() => setShown(false)}
        onMouseEnter={() => setShown(true)}
        onMouseLeave={() => setShown(false)}
        onClick={() => setShown(true)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setShown(false)
        }}
      >
        <Info size={15} aria-hidden="true" />
      </styledEl.InfoButton>
    </Tooltip>
  )
}

export function WaitAndSaveControl(): ReactNode {
  const { t } = useLingui()
  const { enabled, canSelect, schedule, setEnabled } = useWaitAndSave()
  const fee = useFeeExplanation()
  if (!schedule && !enabled) return null
  return (
    <styledEl.Details>
      <styledEl.Row>
        <styledEl.Label>
          <SVG src={DELIVERY_DATE} width={21} height={21} aria-hidden="true" />
          <strong>{t`Smart Save`}</strong>
          <Toggle root="span" checked={enabled} disabled={!enabled && !canSelect} toggle={() => setEnabled(!enabled)} />
        </styledEl.Label>
        <WaitInfo fee={fee} />
        {schedule && (
          <small>
            <BatchCountdown schedule={schedule} />
          </small>
        )}
      </styledEl.Row>
      {!schedule && <small role="alert">{t`Schedule unavailable. Wait for a refresh or turn off Smart Save.`}</small>}
      {enabled && <small>{fee}</small>}
    </styledEl.Details>
  )
}

export function WaitAndSaveReview({ timing }: { timing?: WaitTiming }): ReactNode {
  const { t } = useLingui()
  const fee = useFeeExplanation()
  if (!timing)
    return (
      <small role="alert">{t`Waiting for a matching quote and batch schedule. Go back to change execution.`}</small>
    )
  const batch = new Date(timing.batch * 1000).toLocaleTimeString()
  const expiry = new Date(timing.validTo * 1000).toLocaleTimeString()
  return (
    <styledEl.Details>
      <strong>{t`Smart Save`}</strong>
      <small>{t`Estimated batch at ${batch}. Order expires at ${expiry}.`}</small>
      <small>
        {fee} {t`You can cancel while waiting. Unfilled orders stay in auctions until expiry.`}
      </small>
    </styledEl.Details>
  )
}
