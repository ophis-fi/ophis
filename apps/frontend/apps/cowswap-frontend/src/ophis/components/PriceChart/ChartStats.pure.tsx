import { ReactNode } from 'react'

import { Trans } from '@lingui/react/macro'

import type { PriceChartRange, PricePoint } from 'modules/usdAmount'

import * as styledEl from './PriceChart.styled'

export function ChartStats({
  points,
  range,
  price,
  poolVolume,
}: {
  points: readonly PricePoint[]
  range: PriceChartRange
  price: Intl.NumberFormat
  poolVolume?: number
}): ReactNode {
  const high = points.reduce((value, point) => Math.max(value, point.high ?? point.value), -Infinity)
  const low = points.reduce((value, point) => Math.min(value, point.low ?? point.value), Infinity)
  return (
    <styledEl.Stats>
      <div>
        <dt>
          {points[0].high === undefined ? (
            <Trans>Sample high</Trans>
          ) : range === '1D' ? (
            <Trans>24h high</Trans>
          ) : (
            <Trans>Period high</Trans>
          )}
        </dt>
        <dd>{price.format(high)}</dd>
      </div>
      <div>
        <dt>
          {points[0].low === undefined ? (
            <Trans>Sample low</Trans>
          ) : range === '1D' ? (
            <Trans>24h low</Trans>
          ) : (
            <Trans>Period low</Trans>
          )}
        </dt>
        <dd>{price.format(low)}</dd>
      </div>
      <div>
        <dt>{poolVolume !== undefined ? <Trans>24h pool volume</Trans> : <Trans>Open</Trans>}</dt>
        <dd>
          {poolVolume !== undefined
            ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', notation: 'compact' }).format(
                poolVolume,
              )
            : price.format(points[0].open ?? points[0].value)}
        </dd>
      </div>
      <div>
        <dt>
          <Trans>Close</Trans>
        </dt>
        <dd>{price.format(points[points.length - 1].value)}</dd>
      </div>
    </styledEl.Stats>
  )
}
