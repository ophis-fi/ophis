import { ReactNode } from 'react'

import { Currency, CurrencyAmount } from '@cowprotocol/currency'

import { Trans } from '@lingui/react/macro'

import type { PriceImpact } from 'legacy/hooks/usePriceImpact'

import type { ReceiveAmountInfo } from 'modules/trade'
import { useTradeSlippageValueAndType } from 'modules/tradeSlippage'

function amount(value: CurrencyAmount<Currency>): string {
  return value.toSignificant(6) + ' ' + value.currency.symbol
}

export function ProQuoteFacts({ info, impact }: { info: ReceiveAmountInfo; impact: PriceImpact }): ReactNode {
  const slippage = useTradeSlippageValueAndType()
  const { costs, isSell, amountsToSign } = info
  return (
    <dl className="quote-metrics">
      <div>
        <dt>{isSell ? <Trans>Min. received</Trans> : <Trans>Max. sold</Trans>}</dt>
        <dd>{amount(isSell ? amountsToSign.buyAmount : amountsToSign.sellAmount)}</dd>
      </div>
      <div>
        <dt>
          <Trans>Price impact</Trans>
        </dt>
        <dd>{!impact.loading && impact.priceImpact ? impact.priceImpact.toFixed(2) + '%' : '—'}</dd>
      </div>
      <div>
        <dt>
          <Trans>Protocol fee</Trans>
        </dt>
        <dd>{costs.protocolFee ? amount(costs.protocolFee.amount) : '—'}</dd>
      </div>
      <div>
        <dt>
          <Trans>Network cost</Trans>
        </dt>
        <dd>{amount(costs.networkFee.amountInSellCurrency)}</dd>
      </div>
      <div>
        <dt>
          <Trans>Slippage</Trans>
        </dt>
        <dd>
          {slippage.type === 'user' ? '' : 'Auto '}
          {slippage.value / 100}%
        </dd>
      </div>
    </dl>
  )
}
