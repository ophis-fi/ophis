import { useAtomValue } from 'jotai'
import { lazy, type ReactNode, Suspense, useState } from 'react'

import { AdditionalTargetChainId, areAddressesEqual } from '@cowprotocol/cow-sdk'

import { Trans, useLingui } from '@lingui/react/macro'
import { WRAPPED_SOL_MINT } from '@ophis/solana-sdk'

import { SolanaQuotePanel } from './SolanaQuotePanel.container'
import { SunriseStockDetails } from './SunriseStockDetails.container'

import { AssetIcon } from '../pure/AssetPicker.pure'
import * as styledEl from '../pure/SolanaSwapLayout.styled'
import { Swap } from '../pure/SwapForm.styled'
import { isSolanaMainnet, mainnetUsdc, nativeAsset, type SolanaAsset } from '../services/assets.service'
import { privateSettlementEnabled } from '../services/privateSettlement.service'
import { selectedSolanaAssetsAtom } from '../state/assets.atoms'

const MarketChart = lazy(() =>
  import('ophis/components/PriceChart').then(({ MarketChart }) => ({ default: MarketChart })),
)

interface SolanaSwapLayoutProps {
  picking: boolean
  desktop: boolean
  children: ReactNode
}

function chartMint(asset: SolanaAsset): string {
  return asset.mint === nativeAsset.mint ? WRAPPED_SOL_MINT : asset.mint
}

function SolanaChart({ base, quote }: { base: SolanaAsset; quote: SolanaAsset | null }): ReactNode {
  const market = isSolanaMainnet && !privateSettlementEnabled
  const tokenAddress = chartMint(base)
  const pair = quote && !areAddressesEqual(tokenAddress, chartMint(quote)) ? quote : mainnetUsdc
  const counter = market && !areAddressesEqual(tokenAddress, pair.mint) ? pair : undefined
  return (
    <Suspense
      fallback={
        <p role="status">
          <Trans>Loading price history…</Trans>
        </p>
      }
    >
      <MarketChart
        chainId={market ? AdditionalTargetChainId.SOLANA : undefined}
        tokenAddress={tokenAddress}
        quoteAddress={counter && chartMint(counter)}
      >
        <styledEl.PairIcons>
          <AssetIcon asset={base} />
          {counter && <AssetIcon asset={counter} />}
        </styledEl.PairIcons>
        {base.symbol} / {counter?.symbol ?? 'USD'}
      </MarketChart>
    </Suspense>
  )
}

export function SolanaSwapLayout({ picking, desktop, children }: SolanaSwapLayoutProps): ReactNode {
  const { t } = useLingui()
  const [view, setView] = useState<'chart' | 'swap' | 'details'>('swap')
  const { sell, buy } = useAtomValue(selectedSolanaAssetsAtom)
  const stocks = [sell, buy].filter((asset): asset is SolanaAsset => asset?.listedOn === 'Sunrise')
  const stock = stocks[0]
  const tabs = !picking && !desktop
  return (
    <styledEl.Layout data-solana-layout={picking ? undefined : desktop ? 'wide' : 'tabs'}>
      {tabs && (
        <styledEl.Views role="group" aria-label={t`Swap views`}>
          <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>
            <Trans>Chart</Trans>
          </button>
          <button
            type="button"
            aria-label={t`Swap form`}
            aria-pressed={view === 'swap'}
            onClick={() => setView('swap')}
          >
            <Trans>Swap</Trans>
          </button>
          <button type="button" aria-pressed={view === 'details'} onClick={() => setView('details')}>
            <Trans>Details</Trans>
          </button>
        </styledEl.Views>
      )}
      {!picking && (desktop || view === 'chart') && (
        <SolanaChart base={stock ?? sell} quote={stock ? mainnetUsdc : buy} />
      )}
      <Swap as="section" hidden={tabs && view !== 'swap'}>
        {children}
      </Swap>
      {!picking &&
        (desktop || view === 'details') &&
        (stock ? (
          <styledEl.Details aria-label={t`Stock details`}>
            <header>
              <h2>
                <Trans>Stock details</Trans>
              </h2>
              <img src="/logos/sunrise-lockup-white.svg" alt="Sunrise" width="93" height="20" />
            </header>
            {stocks.map((asset) => (
              <SunriseStockDetails key={asset.mint} stock={asset} />
            ))}
          </styledEl.Details>
        ) : (
          <SolanaQuotePanel sell={sell} buy={buy} />
        ))}
    </styledEl.Layout>
  )
}
