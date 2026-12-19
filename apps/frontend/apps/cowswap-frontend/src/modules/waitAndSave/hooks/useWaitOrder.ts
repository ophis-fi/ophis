import { useMemo, useState } from 'react'

import { useInterval } from '@cowprotocol/common-hooks'
import { areAddressesEqual, PriceQuality } from '@cowprotocol/cow-sdk'
import { useWalletInfo } from '@cowprotocol/wallet'

import { AppDataInfo, useAppData } from 'modules/appData'
import { TradeDerivedState, useDerivedTradeState } from 'modules/trade'
import { currentQuoteResponse, getQuoteTimeOffset, TradeQuoteState, useTradeQuote } from 'modules/tradeQuote'

import { getWaitMode, WaitMode, waitTime } from 'common/utils/isWaitAndSave.utils'

import { useWaitAndSave } from './useWaitAndSave'

import { BatchSchedule, WaitTiming, waitTiming } from '../schedule.service'

// Undefined uses the ordinary deadline. Null blocks signing while either document is stale.
export function useWaitOrder(): WaitTiming | null | undefined {
  const { enabled, schedule, mode } = useWaitAndSave()
  const trade = useDerivedTradeState()
  const { account } = useWalletInfo()
  const appData = useAppData()
  const state = useTradeQuote()
  const [now, setNow] = useState(Date.now)
  useInterval(() => setNow(Date.now()), enabled ? 1000 : null)

  const { batch, validTo } = scheduledQuote(schedule, state, now) ?? {}
  const order = useMemo(() => (batch && validTo ? { batch, validTo } : null), [batch, validTo])

  if (!matchesMode(enabled ? mode : undefined, appData, state)) return null
  if (!enabled) return undefined
  if (!trade || !account || !matchesTrade(state, trade, account)) return null
  return order
}

function scheduledQuote(schedule: BatchSchedule | null, state: TradeQuoteState, now: number): WaitTiming | null {
  const offset = getQuoteTimeOffset(state)
  return schedule && offset !== undefined ? waitTiming(schedule, waitTime(now, offset)) : null
}

function matchesMode(mode: WaitMode | undefined, appData: AppDataInfo | null, state: TradeQuoteState): boolean {
  const quoted = state.quote?.quoteResults.appDataInfo?.doc.metadata
  const signed = appData?.doc.metadata
  if (![signed, quoted].every((metadata) => getWaitMode(metadata) === mode)) return false
  if (!mode) return true
  const fees = [signed?.partnerFee, quoted?.partnerFee]
  if (mode === 'ophis') return !fees.some(Boolean)
  return JSON.stringify(fees[0]) === JSON.stringify(fees[1])
}

function matchesTrade(state: TradeQuoteState, trade: TradeDerivedState, account: string): boolean {
  const params = state.quote?.quoteResults.tradeParameters
  if (!params || state.bridgeQuote || state.fetchParams?.priceQuality !== PriceQuality.OPTIMAL) return false
  const { inputCurrency, outputCurrency, inputCurrencyAmount, outputCurrencyAmount, orderKind } = trade
  const response = currentQuoteResponse(
    state,
    false,
    inputCurrency,
    outputCurrency,
    inputCurrencyAmount,
    outputCurrencyAmount,
    orderKind,
  )
  if (!response) return false
  return [
    areAddressesEqual(params.owner, account),
    areAddressesEqual(params.receiver, trade.recipientAddress || trade.recipient || account),
    Number(response.protocolFeeBps ?? 0) === 0,
  ].every(Boolean)
}
