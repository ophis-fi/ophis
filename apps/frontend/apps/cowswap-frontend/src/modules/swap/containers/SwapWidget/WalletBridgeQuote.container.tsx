import { useCallback, useState, type ReactNode } from 'react'

import type { CurrencyAmount, Token } from '@cowprotocol/currency'
import { LinkStyledButton, RowBetween } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'

import { t } from '@lingui/core/macro'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { type BridgeSelection } from 'modules/cctp'
import { NetReceivedRowContent } from 'modules/trade'
import { TradeFormBlankButton } from 'modules/tradeFormValidation'

import { CowModal } from 'common/pure/Modal'
import { NewModal } from 'common/pure/NewModal'
import { RateInfo, type RateInfoParams } from 'common/pure/RateInfo'
import { TradeDetailsAccordion } from 'common/pure/TradeDetailsAccordion'

import { type useBridgePreview } from './useBridgePreview'

import { SwapQuotePanel } from '../SwapRateDetails/SwapQuotePanel.container'

export type BridgePreview = ReturnType<typeof useBridgePreview> & {
  usdValue: CurrencyAmount<Token> | null
  rateInfoParams: RateInfoParams
  tooltip: string
}

interface Props {
  selection: BridgeSelection
  preview: BridgePreview
  provider: string
  busy: boolean
  pending: boolean
  insufficient: boolean
  onReview?(): void
  onCompare?(): void
  children: ReactNode
}

export function WalletBridgeQuote(props: Props): ReactNode {
  const { selection, preview, provider, busy, pending, insufficient, children } = props
  const { onReview, onCompare } = props
  const [open, setOpen] = useState(false)
  const { account } = useWalletInfo()
  const connect = useToggleWalletModal()
  const close = (): void => setOpen(false)
  const { input, output, amount } = selection
  const symbol = input?.symbol ?? ''
  const empty = !amount || amount.equalTo(0)
  const review = (): void => {
    setOpen(true)
    if (!pending) onReview?.()
  }
  const label = pending
    ? t`View transfer`
    : !account
      ? t`Connect wallet`
      : empty
        ? t`Enter an amount`
        : insufficient
          ? t`Insufficient ${symbol} balance`
          : t`Review swap`
  const providerLabel = useCallback((): ReactNode => <span>{provider}</span>, [provider])
  const compare = onCompare && !pending && !busy && (
    <LinkStyledButton onClick={onCompare}>{t`Compare other routes`}</LinkStyledButton>
  )
  return (
    <>
      <SwapQuotePanel sell={input} buy={output}>
        {({ open: expanded, toggle }) =>
          preview.output && !empty ? (
            <>
              <NetReceivedRowContent
                netAmount={preview.output}
                netUsd={preview.usdValue}
                grossUsd={null}
                totalCostsUsd={null}
                userPaysGasOnTop
                kind="receive"
                tooltip={preview.tooltip}
              />
              <TradeDetailsAccordion
                rateInfo={
                  <RateInfo
                    noLabel
                    stylized
                    doNotUseSmartQuote
                    rateInfoParams={preview.rateInfoParams}
                    fontSize={13}
                    fontBold
                  />
                }
                feeTotalAmount={null}
                feeUsdTotalAmount={null}
                feeWrapper={providerLabel}
                open={expanded}
                onToggle={toggle}
              >
                <RowBetween>
                  {t`Bridge via ${provider}`}
                  {compare}
                </RowBetween>
                {preview.fee && (
                  <RowBetween>
                    {t`Bridge fee`}
                    <span>{preview.fee}</span>
                  </RowBetween>
                )}
                {preview.tooltip}
              </TradeDetailsAccordion>
            </>
          ) : (
            <>
              <RowBetween>
                {t`Bridge via ${provider}`}
                {compare}
              </RowBetween>
              {preview.loading && <span role="status">{t`Fetching quote…`}</span>}
              {preview.failed && <span role="status">{t`Quote unavailable. Retry or compare other routes.`}</span>}
            </>
          )
        }
      </SwapQuotePanel>
      <TradeFormBlankButton
        disabled={busy || (!pending && !!account && (empty || insufficient))}
        onClick={account || pending ? review : connect}
      >
        {label}
      </TradeFormBlankButton>
      {open && (
        <CowModal isOpen={open} onDismiss={close} maxWidth={440} maxHeight={90}>
          <NewModal modalMode title={pending ? t`Transfer details` : t`Review swap`} onDismiss={close}>
            {children}
          </NewModal>
        </CowModal>
      )}
    </>
  )
}
