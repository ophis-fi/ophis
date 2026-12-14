import { lazy, type ReactNode, Suspense, useState } from 'react'

import { AdditionalTargetChainId, areAddressesEqual } from '@cowprotocol/cow-sdk'

import { Trans } from '@lingui/react/macro'

import { SunriseStockDetails } from './SunriseStockDetails.container'

import { AssetIcon } from '../pure/AssetPicker.pure'
import * as styledEl from '../pure/SolanaSwapLayout.styled'
import { Swap } from '../pure/SwapForm.styled'
import { mainnetUsdc, type SolanaAsset } from '../services/assets.service'

const MarketChart = lazy(() =>
  import('ophis/components/PriceChart').then(({ MarketChart }) => ({ default: MarketChart })),
)

export type SolanaSwapLayoutMode = 'wide' | 'tabs' | undefined

interface SolanaSwapLayoutProps {
  sell?: SolanaAsset
  buy?: SolanaAsset
  assets: SolanaAsset[]
  picking: boolean
  layout: SolanaSwapLayoutMode
  children: ReactNode
}

function StockChart({ stock }: { stock: SolanaAsset }): ReactNode {
  return (
    <Suspense
      fallback={
        <p role="status">
          <Trans>Loading price history…</Trans>
        </p>
      }
    >
      <MarketChart chainId={AdditionalTargetChainId.SOLANA} tokenAddress={stock.mint} quoteAddress={mainnetUsdc.mint}>
        <styledEl.PairIcons>
          <AssetIcon asset={stock} />
          <AssetIcon asset={mainnetUsdc} />
        </styledEl.PairIcons>
        {stock.symbol} / {mainnetUsdc.symbol}
      </MarketChart>
    </Suspense>
  )
}

export function SolanaSwapLayout({ sell, buy, assets, picking, layout, children }: SolanaSwapLayoutProps): ReactNode {
  const [view, setView] = useState<'chart' | 'swap' | 'details'>('swap')
  const stock = picking ? undefined : (sell ?? buy)
  const wide = layout === 'wide'
  const tabs = !picking && layout === 'tabs'
  const primary = stock && (assets.find((asset) => areAddressesEqual(asset.mint, stock.mint)) ?? stock)
  return (
    <styledEl.Layout data-stock-layout={picking ? undefined : layout}>
      {tabs && (
        <styledEl.Views role="group" aria-label="Stock view">
          <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>
            <Trans>Chart</Trans>
          </button>
          <button type="button" aria-pressed={view === 'swap'} onClick={() => setView('swap')}>
            <Trans>Swap</Trans>
          </button>
          <button type="button" aria-pressed={view === 'details'} onClick={() => setView('details')}>
            <Trans>Details</Trans>
          </button>
        </styledEl.Views>
      )}
      {primary && (wide || view === 'chart') && <StockChart stock={primary} />}
      <Swap as="section" hidden={tabs && view !== 'swap'}>
        {children}
      </Swap>
      {primary && (wide || view === 'details') && (
        <styledEl.Details aria-label="Stock details">
          <header>
            <h2>
              <Trans>Stock details</Trans>
            </h2>
            <img src="/logos/sunrise-lockup-white.svg" alt="Sunrise" width="93" height="20" />
          </header>
          <SunriseStockDetails key={primary.mint} stock={primary} />
          {sell && buy && (
            <SunriseStockDetails
              key={buy.mint}
              stock={assets.find((asset) => areAddressesEqual(asset.mint, buy.mint)) ?? buy}
            />
          )}
        </styledEl.Details>
      )}
    </styledEl.Layout>
  )
}
