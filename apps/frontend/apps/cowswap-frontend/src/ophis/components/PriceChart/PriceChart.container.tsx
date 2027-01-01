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
import { ReactNode, useState } from 'react'

import { HYPEREVM_CHAIN_ID, isHyperEvmCurrency, NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { getWrappedToken } from '@cowprotocol/common-utils'
import { AdditionalTargetChainId, areAddressesEqual } from '@cowprotocol/cow-sdk'
import type { Currency } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'

import { Trans } from '@lingui/react/macro'

import type { PriceChartChain, PriceChartRange, PricePoint } from 'modules/usdAmount'

import { isNativeBitcoin } from 'common/state/bitcoinNetwork'

import { AreaChart } from './AreaChart.container'
import { ChartStats } from './ChartStats.pure'
import * as styledEl from './PriceChart.styled'
import { usePriceChartData } from './usePriceChartData'

const RANGES: readonly PriceChartRange[] = ['1H', '1D', '7D', '1M']

export function PriceChart({ sell, buy }: { sell: Currency | null; buy: Currency | null }): ReactNode {
  // On-chain and Lightning share the native BTC/USD market, regardless of funding currency.
  if (isNativeBitcoin(sell) || isNativeBitcoin(buy)) {
    const bitcoin = NATIVE_CURRENCIES[AdditionalTargetChainId.BITCOIN]
    return (
      <MarketChart chainId={AdditionalTargetChainId.BITCOIN} tokenAddress={bitcoin.address}>
        <PairTitle sell={bitcoin} />
      </MarketChart>
    )
  }
  const currency = sell ?? buy
  const tokenAddress = marketAddress(currency)
  // Take the chain from the CURRENCY, not from useWalletInfo(). The wallet chain
  // lags a URL-driven chain switch (useSetupTradeState.ts:41-44), and a token
  // paired with the wrong chain silently charts a different asset or nothing.
  if (!currency || !tokenAddress) return null
  const buyAddress = buy?.chainId === currency.chainId ? marketAddress(buy) : undefined
  const quoteAddress = buyAddress && !areAddressesEqual(tokenAddress, buyAddress) ? buyAddress : undefined
  return (
    <MarketChart chainId={currency.chainId} tokenAddress={tokenAddress} quoteAddress={quoteAddress}>
      <PairTitle sell={currency} buy={quoteAddress && buy ? buy : undefined} />
    </MarketChart>
  )
}

export function MarketChart({
  chainId,
  tokenAddress,
  quoteAddress,
  children,
}: {
  chainId: PriceChartChain | undefined
  tokenAddress: string
  quoteAddress?: string
  children: ReactNode
}): ReactNode {
  const [range, setRange] = useState<PriceChartRange>('1D')
  const { points: data, isLoading, poolVolume, poolUrl } = usePriceChartData(chainId, tokenAddress, range, quoteAddress)
  const sparse = chainId === HYPEREVM_CHAIN_ID && data.length < 2
  const points = sparse ? [] : data
  const emptyMessage = sparse ? (
    <Trans>Not enough history. Try another range.</Trans>
  ) : (
    <Trans>No price history for this period.</Trans>
  )

  const latest = points[points.length - 1]?.value
  const price = new Intl.NumberFormat(undefined, {
    style: quoteAddress ? 'decimal' : 'currency',
    currency: 'USD',
    ...(latest !== undefined && latest < 1
      ? { maximumSignificantDigits: 6 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  })

  return (
    <styledEl.Panel aria-labelledby="ophis-price-chart-title">
      <styledEl.ChartCard>
        <styledEl.Head>
          <styledEl.Symbol id="ophis-price-chart-title">{children}</styledEl.Symbol>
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
            {isLoading ? <Trans>Loading price history…</Trans> : emptyMessage}
          </styledEl.Placeholder>
        ) : (
          <AreaChart points={points} />
        )}
      </styledEl.ChartCard>
      {points.length > 0 && <ChartStats points={points} range={range} price={price} poolVolume={poolVolume} />}
    </styledEl.Panel>
  )
}

function marketAddress(currency?: Currency | null): string | undefined {
  // Native HYPE is represented by a token whose .wrapped still has the native placeholder.
  return currency && isHyperEvmCurrency(currency) ? getWrappedToken(currency)?.address : currency?.wrapped?.address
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

function PairTitle({ sell: currency, buy: quoteCurrency }: { sell?: Currency | null; buy?: Currency }): ReactNode {
  return (
    <>
      <styledEl.Logos>
        {currency && <TokenLogo token={currency} size={21} hideNetworkBadge />}
        {quoteCurrency && <TokenLogo token={quoteCurrency} size={21} hideNetworkBadge />}
      </styledEl.Logos>
      <span>{currency?.symbol}</span> / {quoteCurrency?.symbol || 'USD'}
    </>
  )
}
