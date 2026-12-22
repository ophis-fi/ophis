import { lazy, type ReactNode, Suspense, useCallback, useContext, useMemo, useState } from 'react'

import { CurrencyAmount, type Currency } from '@cowprotocol/currency'

import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'

import { useSwapRecoveryPage } from 'common/hooks/useSwapRecoveryPage'
import { QuotePanel } from 'common/pure/SwapQuotePanel.container'

import { feeBreakdown } from './bitcoinFees.utils'
import { PreviewButton, ReviewButton } from './BitcoinRoute.container'
import { BitcoinRoutes } from './BitcoinRoutes.container'
import { storedVault } from './bitcoinStorage.service'
import { Invoice, Provider, Recovery } from './bitcoinSwap.styled'
import { useBitcoinQuote, type Selection } from './useBitcoinQuote'

import type { Review } from './BitcoinQuote.container'
import type { BitcoinEstimate } from './bitcoinRates.service'

const BitcoinSwap = lazy(() => import('./BitcoinSwap.container').then((m) => ({ default: m.BitcoinSwap })))

function hasHistory(): boolean {
  try {
    return !!storedVault()
  } catch {
    return false
  }
}

interface BitcoinView {
  active: boolean
  label?: string
  params?: {
    isPriceStatic: true
    disablePriceImpact: true
    hideTradeWarnings: true
    disableTradeNotifications: true
    isTradePriceUpdating: false
    disableQuotePolling?: boolean
  }
  output: CurrencyAmount<Currency> | null
  provider?: ReactNode
  quoteSource?: ReactNode
  manage?: () => void
  recipientField?: ReactNode
  panel?: ReactNode
  routes?: ReactNode
  action?: ReactNode
  recovery?: ReactNode
  modal?: ReactNode
}

type Dialog = 'history' | { key: string; destination: string }

function currentReview(
  dialog: Dialog | undefined,
  key: string,
  quote: ReturnType<typeof useBitcoinQuote>,
): Review | undefined {
  if (!dialog || dialog === 'history') return
  const matches =
    quote.active && !quote.comparing && quote.valid && key === dialog.key && dialog.destination === quote.destination
  return { estimate: matches ? quote.price.estimate : undefined, destination: dialog.destination }
}

function providerLabel(quote: ReturnType<typeof useBitcoinQuote>, selection: Selection, inPanel: boolean): ReactNode {
  if (quote.comparing || !quote.directRoutes) return null
  const estimate = !quote.active && !!selection.preview && !selection.alternative
  const name = quote.active
    ? quote.price.estimate && 'Satora'
    : estimate
      ? 'NEAR Intents'
      : selection.alternative && selection.alternativeProvider
  if (!name) return null
  const label = name.toLowerCase() === 'near intents' ? 'NEAR Intents' : name
  if (!inPanel)
    return (
      <small data-btc-provider={label} data-quote-kind={estimate ? 'estimate' : 'quote'}>
        {estimate ? 'Estimate from' : 'via'} {label}
      </small>
    )
  return (
    <Provider data-btc-provider={label} data-quote-kind={estimate ? 'estimate' : 'quote'}>
      <span>{estimate ? 'Estimate from' : 'Provider'}</span>
      <strong>{label}</strong>
    </Provider>
  )
}

function quoteDetails(
  { price, invoice, supported }: ReturnType<typeof useBitcoinQuote>,
  { input }: Selection,
): ReactNode {
  if (!supported || (invoice && !price.estimate && !price.failed)) return null
  const { estimate } = price
  if (!estimate)
    return <small role="status">{price.failed ? 'No quote for this amount.' : 'Waiting for a quote…'}</small>
  return (
    <small>
      {invoice &&
        input &&
        'Pay ' +
          CurrencyAmount.fromRawAmount(input, estimate.quote.net_source_amount).toExact() +
          ' ' +
          input.symbol +
          ' · '}
      {feeBreakdown(estimate)} · Delivery estimate unavailable
    </small>
  )
}

function quotedPayout(estimate: BitcoinEstimate | undefined, output: Selection['output']): BitcoinView['output'] {
  return estimate && output ? CurrencyAmount.fromRawAmount(output, estimate.quote.net_target_amount) : null
}

function quoteLayout(
  quote: ReturnType<typeof useBitcoinQuote>,
  selection: Selection,
  visible: boolean,
  preview: Selection['preview'],
  inPanel: boolean,
): Pick<BitcoinView, 'panel' | 'provider' | 'quoteSource' | 'routes'> {
  const provider = providerLabel(quote, selection, inPanel)
  const summary = visible ? preview : selection.alternative
  const other = selection.alternative ?? selection.preview
  const compared =
    !quote.comparing &&
    quote.directRoutes &&
    !quote.lightning &&
    !!(quote.price.estimate || preview) &&
    !!selection.output &&
    !!other?.currency.equals(selection.output)
  const routes = compared ? <BitcoinRoutes quote={quote} selection={selection} /> : null
  return {
    routes,
    provider: inPanel ? provider : null,
    quoteSource: inPanel ? null : provider,
    panel: (visible || routes || (inPanel && provider)) && (
      <QuotePanel
        sell={selection.input}
        buy={selection.output}
        provider={provider}
        routeChoice={routes}
        metrics={
          summary && (
            <p>
              Estimated payout · {summary.toExact()} {summary.currency.symbol}
            </p>
          )
        }
      >
        {quote.active && !compared && quoteDetails(quote, selection)}
      </QuotePanel>
    ),
  }
}

export function useBitcoinRoute(selection: Selection): BitcoinView {
  const quote = useBitcoinQuote(selection)
  const inPanel = !!useContext(SwapQuotePanelContext)
  const history = useSwapRecoveryPage() && hasHistory()
  const [dialog, open] = useState<Dialog>()
  const close = useCallback(() => open(undefined), [])
  return useMemo<BitcoinView>(() => {
    const { active, price, destination, pairKey } = quote
    const { estimate } = price
    const { output } = selection
    const preview = !quote.directRoutes || active || quote.comparing || selection.alternative ? null : selection.preview
    const payout = quotedPayout(estimate, output)
    const key = pairKey + ':' + selection.amount?.quotient.toString()
    const review = currentReview(dialog, key, quote)
    const canManage = quote.directRoutes || history
    const visible = active || quote.comparing || !!preview
    return {
      active: visible,
      label: preview ? 'Estimated payout' : undefined,
      params: visible
        ? {
            isPriceStatic: true,
            disablePriceImpact: true,
            hideTradeWarnings: true,
            disableTradeNotifications: true,
            isTradePriceUpdating: false,
            disableQuotePolling: quote.lightning,
          }
        : undefined,
      output: active ? payout : (preview ?? null),
      manage: canManage ? () => open('history') : undefined,
      recipientField: invoiceField(quote),
      ...quoteLayout(quote, selection, visible, preview, inPanel),
      action: preview ? (
        <PreviewButton selection={selection} />
      ) : (
        visible && <ReviewButton quote={quote} selection={selection} review={() => open({ key, destination })} />
      ),
      recovery: history && (
        <Recovery type="button" aria-haspopup="dialog" onClick={() => open('history')}>
          Manage BTC swaps
        </Recovery>
      ),
      modal: canManage && dialog && (
        <Suspense fallback={<span role="status">Loading swap…</span>}>
          <BitcoinSwap
            allowFunding={quote.directRoutes}
            review={quote.directRoutes ? review : undefined}
            close={close}
          />
        </Suspense>
      ),
    }
  }, [quote, selection, inPanel, history, dialog, close])
}

function invoiceField(quote: ReturnType<typeof useBitcoinQuote>): ReactNode {
  const { invoice, destination, valid } = quote
  return invoice ? (
    <Invoice>
      Lightning invoice
      <input
        placeholder="lnbc…"
        autoCapitalize="none"
        autoCorrect="off"
        value={destination}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={!!destination && !valid}
        onChange={(event) => quote.setInvoice(event.target.value.trim())}
      />
      <small>Use a Bitcoin mainnet invoice with a fixed amount in whole sats.</small>
    </Invoice>
  ) : undefined
}
