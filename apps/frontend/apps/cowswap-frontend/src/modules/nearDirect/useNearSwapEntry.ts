import { atom, useAtomValue } from 'jotai'
import { useCallback, useMemo, useState } from 'react'

import { useFeatureFlags } from '@cowprotocol/common-hooks'
import { isSupportedChainId } from '@cowprotocol/common-utils'
import { Currency } from '@cowprotocol/currency'

import { Field } from 'legacy/state/types'

import { TokenPickerOptions } from 'modules/tokensList'
import { useDerivedTradeState } from 'modules/trade'

import { useDirectSwapRoutes } from 'common/hooks/useDirectSwapRoutes'
import { useSwapRecoveryPage } from 'common/hooks/useSwapRecoveryPage'

import { nearTokensAtom } from './nearDirect.atoms'
import { NearToken } from './nearDirect.schemas'
import { nearTokenPickerOptions } from './nearSwapAssets.utils'

const inactiveTokensAtom = atom<{ data: NearToken[] }>({ data: [] })

export interface NearSwapSelection {
  input: Currency
  output: Currency | null
  amount: string
}

export function useNearSwapEntry(): {
  selection: NearSwapSelection | null
  enabled: boolean
  showRecovery: boolean
  tokenOptions: TokenPickerOptions | undefined
  tokenError: boolean
  retryTokens(): void
  enter(field: Field, currency: Currency | null): boolean
  exit(): void
} {
  const showRecovery = useSwapRecoveryPage()
  const { isNearIntentsBridgeProviderEnabled } = useFeatureFlags()
  const enabled = useDirectSwapRoutes() && isNearIntentsBridgeProviderEnabled === true
  const tokenQuery = useAtomValue(enabled ? nearTokensAtom : inactiveTokensAtom)
  const { data: tokens } = tokenQuery
  const [selection, setSelection] = useState<NearSwapSelection | null>(null)
  const state = useDerivedTradeState()
  const tokenOptions = useMemo(
    () => (enabled ? nearTokenPickerOptions(tokens ?? [], true) : undefined),
    [enabled, tokens],
  )
  const input = state?.inputCurrency ?? null
  const output = state?.outputCurrency ?? null
  const refetch = 'refetch' in tokenQuery ? tokenQuery.refetch : undefined
  const tokenError = 'error' in tokenQuery && !!tokenQuery.error
  const retryTokens = useCallback((): void => {
    void refetch?.()
  }, [refetch])
  const exit = useCallback((): void => setSelection(null), [])
  const enter = useCallback(
    (field: Field, currency: Currency | null): boolean => {
      if (!enabled || field !== Field.INPUT || !currency || isSupportedChainId(currency.chainId)) return false
      setSelection({ input: currency, output: output?.equals(currency) ? input : output, amount: '' })
      return true
    },
    [enabled, input, output],
  )
  return useMemo(
    () => ({
      selection: enabled ? selection : null,
      enabled,
      showRecovery,
      tokenOptions,
      tokenError,
      retryTokens,
      enter,
      exit,
    }),
    [selection, enabled, showRecovery, tokenOptions, tokenError, retryTokens, enter, exit],
  )
}
