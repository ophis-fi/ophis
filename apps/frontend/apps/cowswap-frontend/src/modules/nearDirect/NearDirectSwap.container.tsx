import { useAtomValue } from 'jotai'
import { ReactNode, useEffect, useMemo, useRef } from 'react'

import { tryParseCurrencyAmount } from '@cowprotocol/common-utils'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { AssetSwapFields } from 'ophis/components/AssetSwap/AssetSwapFields'

import { Field } from 'legacy/state/types'

import { useBitcoinRoute } from 'modules/bitcoinSwap'
import { TradeWidget } from 'modules/trade'
import { useSetTradeQuoteParams } from 'modules/tradeQuote'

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

export function NearDirectSwap({ initial, onExit }: { initial: NearSwapSelection; onExit(): void }): ReactNode {
  useSetTradeQuoteParams({ amount: null })
  const { data: tokens, isPending, error: tokenError, refetch } = useAtomValue(nearTokensAtom)
  const form = useNearSwapSelection(initial, onExit)
  const { selection, setSelection, recipient, setRecipient, refundTo, setRefundTo } = form
  const { preview, setPreview, busy, setBusy, select, switchTokens } = form
  const source = findNearToken(tokens ?? [], selection.input)
  const destination = findNearToken(tokens ?? [], selection.output)
  const fundingBalance = useNearFundingBalance(source, selection.input, refundTo)
  const tokenOptions = useMemo(() => nearTokenPickerOptions(tokens ?? [], true), [tokens])
  const buyTokenOptions = useMemo(() => nearTokenPickerOptions(tokens ?? []), [tokens])
  const inputAmount = tryParseCurrencyAmount(selection.amount, selection.input) ?? null
  const quoteAmount = inputAmount?.toExact() ?? ''
  const disabled = busy || !!preview
  const resolved = useNearSwapAddresses(source, destination, refundTo, recipient)
  const addresses = { source, destination, ...resolved }
  const deposit = useBitcoinDepositQuote({ ...selection, ...addresses, amount: quoteAmount, disabled })
  const bitcoin = useBitcoinRoute({
    ...selection,
    amount: inputAmount,
    recipient: destination ? resolved.recipient : recipient,
    disabled,
    alternative: deposit.alternative,
    alternativeProvider: 'NEAR Intents',
    comparing: deposit.comparing,
  })
  const bottomContent = (): ReactNode => (
    <>
      {deposit.eligible && bitcoin.action && (
        <RefundAddress source={source} refundTo={refundTo} setRefundTo={setRefundTo} busy={busy} />
      )}
      {bitcoin.panel}
      {bitcoin.action || (
        <NearSwapDetails
          {...addresses}
          refundInput={refundTo}
          amount={quoteAmount}
          setRefundTo={setRefundTo}
          compared={deposit.transfer}
          preview={preview}
          setPreview={setPreview}
          busy={busy}
          setBusy={setBusy}
          isPending={isPending}
          tokenError={!!tokenError}
          refetch={refetch}
        />
      )}
      {bitcoin.recovery}
    </>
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
        onCurrencySelection: select,
        onSwitchTokens: switchTokens,
        onChangeRecipient: (value) => {
          if (!busy) setRecipient(value ?? '')
        },
        onUserInput: (field, value) => {
          if (field === Field.INPUT && !busy) setSelection((current) => ({ ...current, amount: value ?? '' }))
        },
      }}
      params={{
        externalFunding: true,
        compactView: true,
        showRecipient: true,
        recipient,
        isTradePriceUpdating: busy,
        isPriceStatic: true,
        hideTradeWarnings: true,
        disablePriceImpact: true,
        inputsDisabled: busy,
        isMarketOrderWidget: true,
        displayChainName: true,
        inputTokenOptions: tokenOptions,
        outputTokenOptions: buyTokenOptions,
        priceImpact: { priceImpact: undefined, loading: false },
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
