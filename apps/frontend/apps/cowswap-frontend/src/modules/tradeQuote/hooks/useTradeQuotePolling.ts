import { useAtom, useAtomValue } from 'jotai'
import { useLayoutEffect, useRef } from 'react'

import { useIsOnline, useIsWindowVisible, usePrevious } from '@cowprotocol/common-hooks'
import { getCurrencyAddress } from '@cowprotocol/common-utils'

import { getWaitMode } from 'common/utils/isWaitAndSave.utils'

import { usePollQuoteCallback } from './usePollQuoteCallback'
import { useQuoteParams } from './useQuoteParams'
import { useTradeQuote } from './useTradeQuote'
import { useResetQuoteCounter } from './useTradeQuoteCounter'
import { useTradeQuoteManager } from './useTradeQuoteManager'

import { QUOTE_POLLING_INTERVAL } from '../consts'
import { tradeQuoteCounterAtom } from '../state/tradeQuoteCounterAtom'
import { tradeQuoteInputAtom } from '../state/tradeQuoteInputAtom'
import { TradeQuotePollingParameters } from '../types'
import { getQuoteExpiry } from '../utils/quoteDeadline'

const ONE_SEC = 1000

export function useTradeQuotePolling(quotePollingParams: TradeQuotePollingParameters): null {
  const { isConfirmOpen, isQuoteUpdatePossible } = quotePollingParams
  const { amount, partiallyFillable } = useAtomValue(tradeQuoteInputAtom)
  const [tradeQuotePolling, setTradeQuotePolling] = useAtom(tradeQuoteCounterAtom)
  const resetQuoteCounter = useResetQuoteCounter()
  const tradeQuote = useTradeQuote()
  const prevIsConfirmOpen = usePrevious(isConfirmOpen)
  const tradeQuoteRef = useRef(tradeQuote)
  // eslint-disable-next-line react-hooks/refs
  tradeQuoteRef.current = tradeQuote

  const amountStr = amount?.quotient.toString()
  const quoteParamsState = useQuoteParams(amountStr, partiallyFillable)
  const { quoteParams, inputCurrency } = quoteParamsState || {}
  const wait = getWaitMode(quoteParamsState?.appData?.metadata)

  const currentAmountRef = useRef<string | null>(null)
  // eslint-disable-next-line react-hooks/refs
  currentAmountRef.current = amountStr ?? null

  const expiry = getQuoteExpiry(tradeQuote)
  const reviewExpiry = isConfirmOpen && !tradeQuote.error && !tradeQuote.hasParamsChanged ? expiry : undefined
  const tradeQuoteManager = useTradeQuoteManager(inputCurrency && getCurrencyAddress(inputCurrency), reviewExpiry)

  const isWindowVisible = useIsWindowVisible()
  const isOnline = useIsOnline()

  const pollQuote = usePollQuoteCallback(quotePollingParams, quoteParamsState, currentAmountRef, tradeQuoteManager)
  const pollQuoteRef = useRef(pollQuote)
  // eslint-disable-next-line react-hooks/refs
  pollQuoteRef.current = pollQuote

  /**
   * Clear the quote when the amount is cleared, not when the user opens their wallet.
   */
  useLayoutEffect(() => {
    // Do not reset the quote if the confirm modal is open
    // Because we already have a quote and don't want to reset it
    if (isConfirmOpen || !tradeQuoteManager) return

    if (!amountStr) {
      tradeQuoteManager.reset()
      tradeQuoteManager.resetTracking()
      setTradeQuotePolling(0)
    }
  }, [tradeQuoteManager, isConfirmOpen, amountStr, setTradeQuotePolling])

  /**
   * Fetch the quote instantly once the quote params are changed
   */
  useLayoutEffect(() => {
    /**
     * Quote params are not supposed to be changed once confirm screen is open
     * So, we should not refetch quote
     */
    if (isConfirmOpen) return

    if (pollQuoteRef.current(true)) resetQuoteCounter()
  }, [isConfirmOpen, isQuoteUpdatePossible, quoteParams, wait, resetQuoteCounter, isWindowVisible, isOnline])

  // Review the selected price until its actual expiry, even if the form timer was about to fire.
  useLayoutEffect(() => {
    if (reviewExpiry === undefined) return
    const remaining = Math.ceil((reviewExpiry - Date.now()) / ONE_SEC)
    if (remaining > 0) setTradeQuotePolling(remaining * ONE_SEC)
  }, [reviewExpiry, setTradeQuotePolling])

  useLayoutEffect(() => {
    if (tradeQuotePolling !== 0) return

    pollQuoteRef.current(false, true)
  }, [tradeQuotePolling])

  /**
   * Reset counter and update quote each time when confirmation modal is closed
   */
  useLayoutEffect(() => {
    if (prevIsConfirmOpen === isConfirmOpen || isConfirmOpen) return

    setTradeQuotePolling(0)
  }, [setTradeQuotePolling, prevIsConfirmOpen, isConfirmOpen])

  /**
   * Tick quote polling counter
   */
  useLayoutEffect(() => {
    const interval = setInterval(() => {
      // Do not tick while quote is loading
      if (tradeQuoteRef.current.isLoading) return

      setTradeQuotePolling((state) => {
        const newState = state - ONE_SEC

        if (newState < 0) {
          return QUOTE_POLLING_INTERVAL
        }

        return newState
      })
    }, ONE_SEC)

    return () => {
      clearInterval(interval)
    }
  }, [setTradeQuotePolling])

  // Clearing the quote also invalidates cached funding and bridge amounts during a pending refresh.
  useLayoutEffect(() => {
    if (expiry === undefined || tradeQuote.error) return
    const timeout = setTimeout(
      () => {
        if (tradeQuote.quote !== tradeQuoteRef.current.quote) return
        tradeQuoteManager?.expire()
        setTradeQuotePolling(0)
      },
      Math.max(0, expiry - Date.now()),
    )
    return () => clearTimeout(timeout)
  }, [tradeQuote, expiry, setTradeQuotePolling, tradeQuoteManager])

  return null
}
