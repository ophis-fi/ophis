import { useEffect, useMemo, useState } from 'react'

import { CurrencyAmount, type Currency } from '@cowprotocol/currency'

import { useIsLightning } from 'common/hooks/useIsLightning'

import { getNearFundingDeadline, isNearAddress, requestNearQuote } from '../nearDirect.service'

import type { NearToken, NearTransfer } from '../nearDirect.schemas'

interface Deposit {
  source?: NearToken
  destination?: NearToken
  input: Currency
  output: Currency | null
  amount: string
  recipient: string
  refundTo: string
  disabled: boolean
}

function canCompare({ disabled, source, destination, output }: Deposit, lightning: boolean): boolean {
  return (
    !!process.env.REACT_APP_NEAR_API_KEY &&
    !disabled &&
    !lightning &&
    source?.blockchain === 'btc' &&
    !!destination &&
    output?.decimals === 6
  )
}

export function useBitcoinDepositQuote(deposit: Deposit): {
  eligible: boolean
  comparing: boolean
  transfer?: NearTransfer
  alternative?: CurrencyAmount<Currency>
} {
  const { input, source, destination, output, amount, recipient, refundTo } = deposit
  const eligible = canCompare(deposit, useIsLightning(input))
  const request = useMemo(() => {
    if (!eligible || !source || !destination || !amount) return
    if (!isNearAddress('btc', refundTo) || !isNearAddress(destination.blockchain, recipient)) return
    return { source, destination, amount, recipient, refundTo }
  }, [eligible, source, destination, amount, recipient, refundTo])
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState<{ request: object; transfer?: NearTransfer }>()
  useEffect(() => {
    if (!request) return
    let cancelled = false
    const expire = (): void => {
      if (!cancelled) setResult({ request })
    }
    let timer: ReturnType<typeof setTimeout>
    const debounce = setTimeout(() => {
      timer = setTimeout(() => {
        expire()
        cancelled = true
      }, 10000)
      void requestNearQuote(
        request.source,
        request.destination,
        request.amount,
        request.recipient,
        request.refundTo,
      ).then((transfer) => {
        if (cancelled) return
        clearTimeout(timer)
        const remaining = getNearFundingDeadline(transfer.response) - Date.now() - 60000
        if (!Number.isFinite(remaining) || remaining <= 0) return expire()
        setResult({ request, transfer })
        timer = setTimeout(() => {
          if (cancelled) return
          setResult(undefined)
          refresh((current) => current + 1)
        }, remaining)
      }, expire)
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(debounce)
      clearTimeout(timer)
    }
  }, [request, revision])
  const current = request && result?.request === request ? result : undefined
  const transfer = current?.transfer
  return useMemo(
    () => ({
      eligible,
      comparing: !!request && !current,
      transfer,
      alternative:
        transfer && output ? CurrencyAmount.fromRawAmount(output, transfer.response.quote.amountOut) : undefined,
    }),
    [eligible, request, current, transfer, output],
  )
}
