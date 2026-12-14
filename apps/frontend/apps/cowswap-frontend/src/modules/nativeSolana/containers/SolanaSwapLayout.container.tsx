import { useAtomValue } from 'jotai'
import { lazy, type ReactNode, Suspense, useState } from 'react'

import { AdditionalTargetChainId, areAddressesEqual } from '@cowprotocol/cow-sdk'

import { Trans, useLingui } from '@lingui/react/macro'
import { WRAPPED_SOL_MINT } from '@ophis/solana-sdk'

import { SunriseStockDetails } from './SunriseStockDetails.container'

import { AssetIcon } from '../pure/AssetPicker.pure'
import * as styledEl from '../pure/SolanaSwapLayout.styled'
import { Swap } from '../pure/SwapForm.styled'
import { isSolanaMainnet, mainnetUsdc, nativeAsset, shortMint, type SolanaAsset } from '../services/assets.service'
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

function TokenDetails({ asset, side }: { asset: SolanaAsset; side: ReactNode }): ReactNode {
  const { mint, symbol, name, decimals } = asset
  return (
    <styledEl.Token>
      <div>
        <AssetIcon asset={asset} />
        <div>
          <strong>{symbol}</strong>
          <small>{name}</small>
        </div>
        <small>{side}</small>
      </div>
      <div>
        {mint === nativeAsset.mint ? (
          <Trans>Native currency</Trans>
        ) : (
          <span>
            <small>
              <Trans>Mint address</Trans>
            </small>
            {isSolanaMainnet ? (
              <a
                href={'https://explorer.solana.com/address/' + encodeURIComponent(mint)}
                title={mint}
                target="_blank"
                rel="noopener noreferrer"
              >
                {shortMint(mint)}
              </a>
            ) : (
              <code>{mint}</code>
            )}
          </span>
        )}
        {decimals !== undefined && (
          <span>
            <small>
              <Trans>Decimals</Trans>
            </small>
            {decimals}
          </span>
        )}
      </div>
    </styledEl.Token>
  )
}

export function SolanaSwapLayout({ picking, desktop, children }: SolanaSwapLayoutProps): ReactNode {
  const { t } = useLingui()
  const [view, setView] = useState<'chart' | 'swap' | 'details'>('swap')
  const { sell, buy } = useAtomValue(selectedSolanaAssetsAtom)
  const stocks = [sell, buy].filter((asset): asset is SolanaAsset => asset?.listedOn === 'Sunrise')
  const stock = stocks[0]
  const tabs = !picking && !desktop
  const title = stock ? t`Stock details` : t`Token details`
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
      {!picking && (desktop || view === 'details') && (
        <styledEl.Details aria-label={title}>
          <header>
            <h2>{title}</h2>
            {stock && <img src="/logos/sunrise-lockup-white.svg" alt="Sunrise" width="93" height="20" />}
          </header>
          {stock ? (
            stocks.map((asset) => <SunriseStockDetails key={asset.mint} stock={asset} />)
          ) : (
            <>
              <TokenDetails asset={sell} side={<Trans>You sell</Trans>} />
              {buy && <TokenDetails asset={buy} side={<Trans>You receive</Trans>} />}
            </>
          )}
        </styledEl.Details>
      )}
    </styledEl.Layout>
  )
}
