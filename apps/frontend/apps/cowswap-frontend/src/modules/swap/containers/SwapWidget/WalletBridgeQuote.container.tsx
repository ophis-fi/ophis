import { useState, type ReactNode } from 'react'

import { LinkStyledButton } from '@cowprotocol/ui'
import { useWalletInfo } from '@cowprotocol/wallet'

import { t } from '@lingui/core/macro'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { type BridgeSelection } from 'modules/cctp'
import { TradeFormBlankButton } from 'modules/tradeFormValidation'

import { CowModal } from 'common/pure/Modal'
import { NewModal } from 'common/pure/NewModal'
import { TokenAmountDisplay, type TokenAmountDisplayProps } from 'common/pure/TokenAmountDisplay'

import { type useBridgePreview } from './useBridgePreview'

import { SwapQuotePanel } from '../SwapRateDetails/SwapQuotePanel.container'

export type BridgePreview = ReturnType<typeof useBridgePreview> & Pick<TokenAmountDisplayProps, 'usdValue'>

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
  return (
    <>
      <SwapQuotePanel sell={input} buy={output}>
        {() => (
          <div>
            <p>{t`Bridge via ${provider}`}</p>
            {preview.loading && <p role="status">{t`Fetching quote…`}</p>}
            {preview.failed && <p role="status">{t`Quote unavailable. Retry or compare other routes.`}</p>}
            <TokenAmountDisplay currencyAmount={preview.output} usdValue={preview.usdValue} displaySymbol hideTokenIcon>
              {t`You receive (net)`} ·
            </TokenAmountDisplay>
            {preview.fee && (
              <p>
                {t`Bridge fee`} · {preview.fee}
              </p>
            )}
            {onCompare && !pending && !busy && (
              <LinkStyledButton onClick={onCompare}>{t`Compare other routes`}</LinkStyledButton>
            )}
          </div>
        )}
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
