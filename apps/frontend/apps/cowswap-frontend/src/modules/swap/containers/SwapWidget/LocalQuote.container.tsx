import { ReactNode, useCallback } from 'react'

import { HYPEREVM_CHAIN_ID, HYPEREVM_USDT0 } from '@cowprotocol/common-const'
import { FractionUtils, getIsNativeToken, tryParseCurrencyAmount } from '@cowprotocol/common-utils'
import { OrderKind } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'
import { ButtonPrimary, LinkStyledButton } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'

import { AssetSwapFields } from 'ophis/components/AssetSwap/AssetSwapFields'

import { Field } from 'legacy/state/types'

import { TradeWidget, TradeWidgetSlots, useSetupTradeAmountsFromUrl, useSwitchTokensPlaces } from 'modules/trade'

import { Container } from './styled'

import { useHyperEvmQuote } from '../../hooks/useHyperEvmQuote'
import { useSwapDerivedState } from '../../hooks/useSwapDerivedState'
import { useSwapWidgetActions } from '../../hooks/useSwapWidgetActions'

function asset(currency: Currency | null): 'HYPE' | 'USDT0' | undefined {
  if (currency?.chainId !== HYPEREVM_CHAIN_ID) return undefined
  if (getIsNativeToken(currency)) return 'HYPE'
  return HYPEREVM_USDT0.equals(currency) ? 'USDT0' : undefined
}

interface PreviewFooterProps {
  valid: boolean
  hasAmount: boolean
  preview: ReturnType<typeof useHyperEvmQuote>
}

function PreviewFooter({ valid, hasAmount, preview }: PreviewFooterProps): ReactNode {
  const { quote, loading, error, refresh } = preview
  return (
    <>
      <small role="status">
        {!valid && 'Select HYPE and USDT0.'}
        {valid && !hasAmount && 'Enter a sell amount.'}
        {loading && 'Comparing live pool prices…'}
        {quote && (
          <span title={`HyperEVM block ${quote.block}`}>{quote.venue} · Pool estimate before gas and Ophis fees</span>
        )}
        {error && (
          <>
            {error} <LinkStyledButton onClick={refresh}>Refresh price</LinkStyledButton>
          </>
        )}
      </small>
      <ButtonPrimary disabled>Trading disabled</ButtonPrimary>
    </>
  )
}

// Keep the normal form and token navigation, with no approval, signing or order submission controls.
export function LocalQuote({ headerContent }: { headerContent?: ReactNode }): ReactNode {
  useSetupTradeAmountsFromUrl({ onlySell: true })
  const { inputCurrency, outputCurrency, inputCurrencyAmount } = useSwapDerivedState()
  const { chainId } = useWalletInfo()
  const actions = useSwapWidgetActions()
  const sell = asset(inputCurrency)
  const buy = asset(outputCurrency)
  const valid = !!sell && !!buy && sell !== buy
  const preview = useHyperEvmQuote(valid ? sell : undefined, inputCurrencyAmount?.toExact() ?? '')
  const output = tryParseCurrencyAmount(preview.quote?.buyAmount, outputCurrency ?? undefined) ?? null
  const switchTokens = useSwitchTokensPlaces({
    orderKind: OrderKind.SELL,
    inputCurrencyAmount: FractionUtils.serializeFractionToJSON(output),
    outputCurrencyAmount: null,
  })
  const disableTokenSwitch = chainId !== HYPEREVM_CHAIN_ID
  const onSwitchTokens = useCallback((): boolean => {
    if (disableTokenSwitch) return false
    switchTokens()
    return true
  }, [disableTokenSwitch, switchTokens])
  const hasAmount = !!inputCurrencyAmount
  const bottomContent = useCallback(
    (): ReactNode => <PreviewFooter valid={valid} hasAmount={hasAmount} preview={preview} />,
    [valid, hasAmount, preview],
  )
  const slots: TradeWidgetSlots = {
    headerContent,
    currencyFields: AssetSwapFields,
    settingsWidget: null,
    bottomContent,
  }
  const empty = { balance: null, fiatAmount: null, receiveAmountInfo: null }
  return (
    <Container>
      <TradeWidget
        disableOutput
        actions={{ ...actions, onSwitchTokens }}
        slots={slots}
        inputCurrencyInfo={{
          ...empty,
          field: Field.INPUT,
          currency: inputCurrency,
          amount: inputCurrencyAmount,
          isIndependent: true,
        }}
        outputCurrencyInfo={{
          ...empty,
          field: Field.OUTPUT,
          currency: outputCurrency,
          amount: output,
          isIndependent: false,
        }}
        params={{
          compactView: true,
          disableTokenSwitch,
          showRecipient: false,
          isMarketOrderWidget: true,
          isPriceStatic: true,
          isTradePriceUpdating: preview.loading,
          disableQuotePolling: true,
          disablePriceImpact: true,
          disableSuggestedSlippageApi: true,
          disableTradeNotifications: true,
          hideTradeWarnings: true,
          priceImpact: { loading: false, priceImpact: undefined },
        }}
      />
    </Container>
  )
}
