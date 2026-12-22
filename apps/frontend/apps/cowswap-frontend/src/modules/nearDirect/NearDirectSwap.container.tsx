import { useAtomValue } from 'jotai'
import { ReactNode, useCallback, useEffect, useMemo, useRef } from 'react'

import { clampValue, tryParseCurrencyAmount } from '@cowprotocol/common-utils'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { AssetSwapFields } from 'ophis/components/AssetSwap/AssetSwapFields'

import { Field } from 'legacy/state/types'

import { useBitcoinRoute } from 'modules/bitcoinSwap'
import { TradeWidget } from 'modules/trade'
import { useSetTradeQuoteParams } from 'modules/tradeQuote'
import { useSlippageConfig } from 'modules/tradeSlippage'

import { useSafeMemoObject } from 'common/hooks/useSafeMemo'
import { CurrencyInfo } from 'common/pure/CurrencyInputPanel/types'

import { useBitcoinDepositQuote } from './hooks/useBitcoinDepositQuote'
import { useNearFundingBalance } from './hooks/useNearFundingBalance'
import { useNearSwapAddresses } from './hooks/useNearSwapAddresses'
import { useNearSwapSelection } from './hooks/useNearSwapSelection'
import { nearTokensAtom } from './nearDirect.atoms'
import * as styledEl from './nearDirect.styled'
import { findNearToken, nearTokenPickerOptions } from './nearSwapAssets.utils'
import { NearSwapDetails, RefundAddress } from './NearSwapDetails.container'
import { NearSwapSelection } from './useNearSwapEntry'

function depositSlippage(min: number, max: number): number | null {
  const lower = Math.ceil(min)
  const upper = Math.floor(max)
  return lower <= upper ? clampValue(100, lower, upper) : null
}

const widgetParams = {
  externalFunding: true,
  compactView: true,
  showRecipient: true,
  isPriceStatic: true,
  hideTradeWarnings: true,
  disablePriceImpact: true,
  isMarketOrderWidget: true,
  displayChainName: true,
  priceImpact: { priceImpact: undefined, loading: false },
} as const

export function NearDirectSwap({ initial, onExit }: { initial: NearSwapSelection; onExit(): void }): ReactNode {
  useSetTradeQuoteParams({ amount: null })
  const { data: tokens, isPending, error: tokenError, refetch } = useAtomValue(nearTokensAtom)
  const form = useNearSwapSelection(initial, onExit)
  const { selection, recipient, refundTo, preview, busy } = form
  const source = findNearToken(tokens ?? [], selection.input)
  const destination = findNearToken(tokens ?? [], selection.output)
  const fundingBalance = useNearFundingBalance(source, selection.input, refundTo)
  const tokenOptions = useMemo(() => nearTokenPickerOptions(tokens ?? [], true), [tokens])
  const buyTokenOptions = useMemo(
    () => nearTokenPickerOptions(tokens ?? [], false, selection.input),
    [tokens, selection.input],
  )
  const inputAmount = useMemo(
    () => tryParseCurrencyAmount(selection.amount, selection.input) ?? null,
    [selection.amount, selection.input],
  )
  const quoteAmount = inputAmount?.toExact() ?? ''
  const disabled = busy || !!preview
  const resolved = useNearSwapAddresses(source, destination, refundTo, recipient, selection.output?.chainId)
  const { min, max } = useSlippageConfig()
  const addresses = { source, destination, ...resolved, slippage: depositSlippage(min, max) }
  const deposit = useBitcoinDepositQuote({ ...selection, ...addresses, amount: quoteAmount, disabled })
  const quoteSelection = useSafeMemoObject({
    input: selection.input,
    output: selection.output,
    amount: inputAmount,
    recipient: resolved.recipient,
    disabled,
    alternative: deposit.alternative,
    preview: deposit.preview,
    seconds: deposit.seconds,
    withdrawal: deposit.withdrawal,
    alternativeProvider: 'NEAR Intents',
    comparing: deposit.comparing,
  })
  const bitcoin = useBitcoinRoute(quoteSelection)
  const details = useSafeMemoObject({
    ...addresses,
    refundInput: refundTo,
    amount: quoteAmount,
    setRefundTo: form.setRefundTo,
    compared: deposit.transfer,
    preview,
    setPreview: form.setPreview,
    busy,
    setBusy: form.setBusy,
    isPending,
    tokenError: !!tokenError,
    refetch,
  })
  const bottomContent = useCallback(
    (): ReactNode => (
      <>
        {deposit.eligible && bitcoin.action && <RefundAddress {...details} refundTo={details.refundInput} />}
        {bitcoin.panel}
        {bitcoin.action || <NearSwapDetails {...details} />}
        {bitcoin.recovery}
      </>
    ),
    [deposit.eligible, bitcoin.action, bitcoin.panel, bitcoin.recovery, details],
  )
  if (preview) return <SwapReview>{bottomContent()}</SwapReview>
  return (
    <TradeWidget
      inputCurrencyInfo={{ ...currencyInfo(Field.INPUT, selection.input, inputAmount), balance: fundingBalance }}
      outputCurrencyInfo={{
        ...currencyInfo(Field.OUTPUT, selection.output, bitcoin.output ?? deposit.alternative ?? null),
        quoteSource: bitcoin.quoteSource,
      }}
      actions={{
        onCurrencySelection: form.select,
        onSwitchTokens: form.switchTokens,
        onChangeRecipient: (value) => {
          if (!busy) form.setRecipient(value ?? '')
        },
        onUserInput: (field, value) => {
          if (field === Field.INPUT && !busy) form.setSelection((current) => ({ ...current, amount: value ?? '' }))
        },
      }}
      params={{
        ...widgetParams,
        recipient,
        isTradePriceUpdating: busy,
        inputsDisabled: busy,
        inputTokenOptions: tokenOptions,
        outputTokenOptions: buyTokenOptions,
      }}
      disableOutput
      slots={{
        topContent: bitcoin.modal,
        recipientField: bitcoin.recipientField,
        currencyFields: AssetSwapFields,
        settingsWidget: null,
        selectTokenWidget: <></>,
        bottomContent,
      }}
    />
  )
}

function currencyInfo(field: Field, currency: Currency | null, amount: CurrencyAmount<Currency> | null): CurrencyInfo {
  return {
    field,
    currency,
    amount,
    label: field === Field.INPUT ? 'You sell' : 'You buy',
    // The static payout comes from the quote and must retain token precision.
    isIndependent: field === Field.INPUT || !!amount,
    balance: null,
    fiatAmount: null,
    receiveAmountInfo: null,
  }
}

function SwapReview({ children }: { children: ReactNode }): ReactNode {
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    reviewHeading.current?.focus({ preventScroll: true })
    reviewHeading.current?.scrollIntoView({ block: 'start' })
  }, [])
  return (
    <styledEl.ReviewPanel aria-label="Review swap">
      <h2 ref={reviewHeading} tabIndex={-1}>
        Review swap
      </h2>
      {children}
    </styledEl.ReviewPanel>
  )
}
