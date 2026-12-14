import { useAtomValue } from 'jotai'
import { type ReactNode, useMemo } from 'react'

import { Trans } from '@lingui/react/macro'

import { AssetIcon } from '../pure/AssetPicker.pure'
import * as styledEl from '../pure/SolanaSwapLayout.styled'
import { sunriseStockAtom } from '../state/sunrise.atoms'

import type { SolanaAsset } from '../services/assets.service'

function format(value: number, currency?: string | null, compact = false): string {
  return value.toLocaleString(undefined, {
    ...(currency && { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }),
    ...(compact ? { notation: 'compact', maximumSignificantDigits: 3 } : { maximumFractionDigits: 8 }),
  })
}

export function SunriseStockDetails({ stock }: { stock: SolanaAsset }): ReactNode {
  const { mint } = stock
  const details = useAtomValue(useMemo(() => sunriseStockAtom(mint), [mint]))
  const info = details.data
  return (
    <>
      <styledEl.Overview>
        <div>
          <AssetIcon asset={stock} />
          <div>
            <strong>{info?.ticker ?? stock.symbol}</strong>
            <small>{stock.name}</small>
          </div>
          {info?.exchange && (
            <div>
              <small>
                <Trans>Exchange</Trans>
              </small>
              {info.exchange}
            </div>
          )}
        </div>
        {details.isPending && (
          <p role="status">
            <Trans>Checking Sunrise…</Trans>
          </p>
        )}
        {details.isError && (
          <p role="status">
            <Trans>Stock details are unavailable.</Trans>
          </p>
        )}
        {info && info.marketCap !== null && (
          <div>
            <small>
              <Trans>Market cap at previous close</Trans>
            </small>
            <strong>{format(info.marketCap, info.currency, true)}</strong>
          </div>
        )}
      </styledEl.Overview>
      {info && (info.earnings || info.shares || info.dividend) && (
        <styledEl.Stats>
          {info.earnings && (
            <div>
              <dt>
                <Trans>Earnings per share</Trans>
                <small>
                  <Trans>Last reported</Trans> · {info.earnings.date}
                </small>
              </dt>
              <dd>{format(info.earnings.value, info.currency)}</dd>
            </div>
          )}
          {info.shares && (
            <div>
              <dt>
                <Trans>Basic shares outstanding</Trans>
                <small>
                  <Trans>As of</Trans> {info.shares.date}
                </small>
              </dt>
              <dd>{format(info.shares.value, null, true)}</dd>
            </div>
          )}
          {info.dividend && (
            <div>
              <dt>
                <Trans>Latest dividend per share</Trans>
                <small>
                  <Trans>Ex-dividend date</Trans> · {info.dividend.date}
                </small>
              </dt>
              <dd>{format(info.dividend.value, info.currency)}</dd>
            </div>
          )}
        </styledEl.Stats>
      )}
    </>
  )
}
