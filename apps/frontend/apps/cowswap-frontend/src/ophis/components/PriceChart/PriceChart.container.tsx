/**
 * Price chart for the swap page side rail.
 *
 * Uses pool candles for intraday pairs and DefiLlama observations for other histories.
 *
 * Chart library is lightweight-charts, Apache-2.0, already a dependency of the
 * explorer app and pinned to the same `^3.3.0` range so pnpm keeps ONE copy.
 * Do not move to ^4 or ^5 without porting the explorer too: v4 renamed
 * `layout.backgroundColor`, v5 replaced `addAreaSeries()` with `addSeries()`.
 */
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import type { Currency } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'

import { Trans } from '@lingui/react/macro'
import { createChart, UTCTimestamp } from 'lightweight-charts'
import { useTheme } from 'styled-components/macro'

import { useDerivedTradeState } from 'modules/trade'
import { PriceChartRange, PricePoint } from 'modules/usdAmount'

import * as styledEl from './PriceChart.styled'
import { usePriceChartData } from './usePriceChartData'

const RANGES: readonly PriceChartRange[] = ['1H', '1D', '7D', '1M']

const CHART_HEIGHT = 220

export function PriceChart(): ReactNode {
  const tradeState = useDerivedTradeState()
  const [range, setRange] = useState<PriceChartRange>('1D')
  const currency = tradeState?.inputCurrency ?? tradeState?.outputCurrency
  const tokenAddress = currency?.wrapped?.address
  const quoteCurrency = pairedCurrency(currency, tradeState?.outputCurrency)
  // Take the chain from the CURRENCY, not from useWalletInfo(). The wallet chain
  // lags a URL-driven chain switch (useSetupTradeState.ts:41-44), and a token
  // paired with the wrong chain silently charts a different asset or nothing.
  const chainId = currency?.chainId

  const { points, isLoading, poolVolume, poolUrl } = usePriceChartData(
    chainId,
    tokenAddress,
    range,
    quoteCurrency?.wrapped.address,
  )

  // An empty period must leave other ranges accessible.
  if (!tokenAddress) return null

  const latest = points[points.length - 1]?.value
  const price = new Intl.NumberFormat(undefined, {
    style: quoteCurrency ? 'decimal' : 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: latest !== undefined && latest >= 1 ? 2 : 8,
  })

  return (
    <styledEl.Panel aria-labelledby="ophis-price-chart-title">
      <styledEl.ChartCard>
        <styledEl.Head>
          <PairTitle sell={currency} buy={quoteCurrency} />{' '}
          <styledEl.Ranges role="group" aria-label="Chart range">
            {RANGES.map((option) => (
              <styledEl.RangeButton
                key={option}
                type="button"
                active={option === range}
                aria-pressed={option === range}
                onClick={() => setRange(option)}
              >
                {option === '7D' ? '1W' : option}
              </styledEl.RangeButton>
            ))}
          </styledEl.Ranges>
        </styledEl.Head>

        <PriceHeadline points={points} poolUrl={poolUrl} price={price} />
        {points.length === 0 ? (
          <styledEl.Placeholder>
            {isLoading ? <Trans>Loading price history…</Trans> : <Trans>No price history for this period.</Trans>}
          </styledEl.Placeholder>
        ) : (
          <AreaChart points={points} />
        )}
      </styledEl.ChartCard>
      {points.length > 0 && <ChartStats points={points} range={range} price={price} poolVolume={poolVolume} />}
    </styledEl.Panel>
  )
}

function pairedCurrency(sell?: Currency | null, buy?: Currency | null): Currency | undefined {
  if (
    !sell ||
    !buy ||
    sell.chainId !== buy.chainId ||
    !buy.wrapped?.address ||
    areAddressesEqual(buy.wrapped.address, sell.wrapped?.address)
  )
    return undefined
  return buy
}

function PriceHeadline({
  points,
  poolUrl,
  price,
}: {
  points: readonly PricePoint[]
  poolUrl?: string
  price: Intl.NumberFormat
}): ReactNode {
  const latest = points[points.length - 1]?.value
  if (latest === undefined) return null
  const change = points.length > 1 ? (latest / (points[0].open ?? points[0].value) - 1) * 100 : undefined
  return (
    <styledEl.Price>
      {price.format(latest)}{' '}
      {change !== undefined && (
        <small data-negative={change < 0}>
          {change > 0 ? '+' : ''}
          {change.toFixed(2)}%
        </small>
      )}
      <span className="source">
        {poolUrl ? (
          <a href={poolUrl} target="_blank" rel="noopener noreferrer">
            GeckoTerminal · <Trans>Pool candles</Trans>
          </a>
        ) : (
          <Trans>DefiLlama · Sampled prices</Trans>
        )}{' '}
        ·{' '}
        <time dateTime={new Date(points[points.length - 1].time * 1000).toISOString()}>
          {new Date(points[points.length - 1].time * 1000).toLocaleString()}
        </time>
      </span>
    </styledEl.Price>
  )
}

function AreaChart({ points }: { points: readonly PricePoint[] }): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const theme = useTheme()
  // Optional access: the chart must not be the thing that throws if a surface
  // ever renders it outside a ThemeProvider.
  const textColor = theme?.text1 ?? '#ffffff'

  const seriesData = useMemo(
    () => points.map((point) => ({ time: point.time as UTCTimestamp, value: point.value })),
    [points],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host || seriesData.length === 0) return

    const chart = createChart(host, {
      width: host.clientWidth,
      height: host.clientHeight || CHART_HEIGHT,
      layout: { backgroundColor: 'transparent', textColor, fontSize: 10 },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      rightPriceScale: { visible: false, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { visible: false, fixLeftEdge: true, fixRightEdge: true },
      crosshair: { horzLine: { visible: false }, vertLine: { visible: false } },
      handleScroll: false,
      handleScale: false,
    })

    chart
      .addAreaSeries({
        lineColor: textColor,
        topColor: 'rgba(238, 174, 137, 0.32)',
        bottomColor: 'rgba(238, 174, 137, 0.32)',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      })
      .setData([...seriesData])

    chart.timeScale().fitContent()

    // The explorer's chart omits this and leaks a chart per remount. The rail
    // remounts on every chain and token change, so cleaning up is not optional.
    const resize = (): void =>
      chart.applyOptions({ width: host.clientWidth, height: host.clientHeight || CHART_HEIGHT })
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : undefined
    observer?.observe(host)
    window.addEventListener('resize', resize)

    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', resize)
      chart.remove()
    }
  }, [seriesData, textColor])

  return <styledEl.ChartHost ref={hostRef} />
}

function ChartStats({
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

function PairTitle({ sell: currency, buy: quoteCurrency }: { sell?: Currency | null; buy?: Currency }): ReactNode {
  return (
    <styledEl.Symbol id="ophis-price-chart-title">
      <styledEl.Logos>
        {currency && <TokenLogo token={currency} size={21} hideNetworkBadge />}
        {quoteCurrency && <TokenLogo token={quoteCurrency} size={21} hideNetworkBadge />}
      </styledEl.Logos>
      <span>{currency?.symbol}</span> / {quoteCurrency?.symbol || 'USD'}
    </styledEl.Symbol>
  )
}
