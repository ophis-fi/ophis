import { useEffect, useMemo, useState } from 'react'

import { CurrencyAmount, type Currency } from '@cowprotocol/currency'

import { useIsLightning } from 'common/hooks/useIsLightning'
import { isNonEvmRecipientChain } from 'common/utils/recipientAddress.utils'

import { getNearFundingDeadline, isNearAddress, previewBitcoinDeposit, requestNearQuote } from '../nearDirect.service'

import type { NearToken, NearTransfer } from '../nearDirect.schemas'

interface Deposit {
  source?: NearToken
  destination?: NearToken
  input: Currency
  output: Currency | null
  amount: string
  recipient: string
  refundTo: string
  slippage: number | null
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

interface Result {
  request: object
  transfer?: NearTransfer
  preview?: Awaited<ReturnType<typeof previewBitcoinDeposit>>
}

export function useBitcoinDepositQuote(deposit: Deposit): {
  eligible: boolean
  comparing: boolean
  transfer?: NearTransfer
  alternative?: CurrencyAmount<Currency>
  preview?: CurrencyAmount<Currency>
  seconds?: number
  withdrawal?: string
} {
  const { input, source, destination, output, amount, recipient, refundTo, slippage } = deposit
  const eligible = canCompare(deposit, useIsLightning(input))
  const request = useMemo(() => {
    if (!eligible || !source || !destination || !amount || slippage === null) return
    const dry = !isNearAddress('btc', refundTo) || !isNearAddress(destination.blockchain, recipient)
    if (dry && isNonEvmRecipientChain(output?.chainId)) return
    return { source, destination, amount, recipient, refundTo, dry, slippage }
  }, [eligible, source, destination, output, amount, recipient, refundTo, slippage])
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState<Result>()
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
      const { source, destination, amount, recipient, refundTo, slippage } = request
      const price: Promise<Result> = request.dry
        ? previewBitcoinDeposit(source, destination, amount, slippage).then((preview) => ({ request, preview }))
        : requestNearQuote(source, destination, amount, recipient, refundTo, slippage).then((transfer) => ({
            request,
            transfer,
          }))
      void price.then((next) => {
        if (cancelled) return
        clearTimeout(timer)
        const remaining = next.transfer ? getNearFundingDeadline(next.transfer.response) - Date.now() - 60000 : 25000
        if (!Number.isFinite(remaining) || remaining <= 0) return expire()
        setResult(next)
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
  const price = current?.preview ?? transfer?.response.quote
  return useMemo(
    () => ({
      eligible,
      comparing: !!request && !current,
      transfer,
      withdrawal: price?.withdrawFee,
      seconds: price?.timeEstimate,
      preview: current?.preview && output ? CurrencyAmount.fromRawAmount(output, current.preview.amountOut) : undefined,
      alternative:
        transfer && output ? CurrencyAmount.fromRawAmount(output, transfer.response.quote.amountOut) : undefined,
    }),
    [eligible, request, current, transfer, output, price],
  )
}
