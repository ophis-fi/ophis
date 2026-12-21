import type { ReactNode } from 'react'

import { ButtonPrimary } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import type { Selection, useBitcoinQuote } from './useBitcoinQuote'

type Quote = ReturnType<typeof useBitcoinQuote>

export function ReviewButton({
  quote,
  selection,
  review,
}: {
  quote: Quote
  selection: Selection
  review(): void
}): ReactNode {
  const { account } = useWalletInfo()
  const connect = useToggleWalletModal()
  const estimate = quote.price.estimate
  if (estimate && !estimate.route.sellBtc && !account)
    return <ButtonPrimary onClick={connect}>Connect wallet</ButtonPrimary>
  const reason = reviewDisabled(quote, selection)
  return (
    <ButtonPrimary disabled={!!reason} onClick={review}>
      {reason ?? 'Review swap'}
    </ButtonPrimary>
  )
}

export function PreviewButton({ selection }: { selection: Selection }): ReactNode {
  const { amount, balance, recipient } = selection
  const insufficient = amount && balance?.currency.equals(amount.currency) && balance.lessThan(amount)
  const reason = !recipient ? 'Enter a recipient to refresh quotes' : 'Preview only'
  return (
    <ButtonPrimary disabled>
      {insufficient ? 'Insufficient ' + amount.currency.symbol + ' balance' : reason}
    </ButtonPrimary>
  )
}

function reviewDisabled(quote: Quote, selection: Selection): string | null {
  const { price, valid, invoice } = quote
  const { amount, balance, input } = selection
  const estimate = price.estimate
  const debit = estimate?.quote.net_source_amount
  const insufficient = debit && input && balance?.currency.equals(input) && balance.lessThan(debit)
  if (quote.comparing) return 'Comparing quotes…'
  if (quote.loading) return 'Getting quote…'
  if (!quote.supported) return 'Lightning unavailable for this pair'
  if (!amount?.greaterThan(0)) return 'Enter an amount'
  if (!valid && invoice) return 'Enter a valid Lightning invoice'
  if (price.failed) return 'Quote unavailable'
  if (!estimate) return 'Getting quote…'
  if (insufficient) return 'Insufficient ' + input?.symbol + ' balance'
  return valid ? null : 'Enter a valid recipient'
}
