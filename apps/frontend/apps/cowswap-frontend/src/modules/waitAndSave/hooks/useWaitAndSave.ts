import { useAtom } from 'jotai'
import { useCallback, useMemo } from 'react'

import { getCurrencyAddress } from '@cowprotocol/common-utils'
import { useWalletInfo } from '@cowprotocol/wallet'

import { isVolumeOnlyChain } from 'ophis/partnerFeeDefault'

import { useDerivedTradeState } from 'modules/trade'

import { waitSelectionAtom } from 'common/state/waitSelection.atoms'
import { WaitMode } from 'common/utils/isWaitAndSave.utils'

import { useEligibleBase } from './useEligibleBase'
import { useSchedule } from './useSchedule'

import { BatchSchedule } from '../schedule.service'

interface WaitAndSave {
  mode: WaitMode
  enabled: boolean
  schedule: BatchSchedule | null
  canSelect: boolean
  setEnabled(enabled: boolean): void
}

export function useWaitAndSave(): WaitAndSave {
  const { account, chainId } = useWalletInfo()
  const { inputCurrency, outputCurrency, orderKind } = useDerivedTradeState() || {}
  const base = useEligibleBase()
  const schedule = useSchedule(base, chainId)
  const [selected, setSelected] = useAtom(waitSelectionAtom)
  const key =
    base && account && inputCurrency && outputCurrency
      ? [base, chainId, account, getCurrencyAddress(inputCurrency), getCurrencyAddress(outputCurrency), orderKind].join(
          '/',
        )
      : null

  const enabled = key !== null && key === selected
  const canSelect = !!key && !!schedule
  const setEnabled = useCallback(
    (next: boolean) => setSelected(next && canSelect ? key : null),
    [canSelect, key, setSelected],
  )
  return useMemo<WaitAndSave>(
    () => ({ mode: isVolumeOnlyChain(chainId) ? 'ophis' : 'cow', enabled, schedule, canSelect, setEnabled }),
    [chainId, enabled, schedule, canSelect, setEnabled],
  )
}
