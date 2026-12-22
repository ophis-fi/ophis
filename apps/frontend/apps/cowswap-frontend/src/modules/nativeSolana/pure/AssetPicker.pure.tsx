import { ReactNode, useEffect, useId, useRef, useState } from 'react'

import { USDT0_LOGO_URL } from '@cowprotocol/common-const'

import { Trans, useLingui } from '@lingui/react/macro'
import { formatOphisSolanaAmount, SOLANA_NATIVE_ASSET, solanaAddress, type OphisWalletHolding } from '@ophis/solana-sdk'
import { SunriseListingBadge, VerifiedAssetBadge, type Verification } from 'entities/verifiedAsset'
import { ArrowLeft } from 'react-feather'

import * as styledEl from './SwapForm.styled'

import { nativeAsset, shortMint, solanaAssetIdentity, unknownAsset, type SolanaAsset } from '../services/assets.service'

export function AssetIcon({ asset }: { asset: SolanaAsset }): ReactNode {
  const [failedIcon, setFailedIcon] = useState<string>()
  return asset.icon && asset.icon !== failedIcon ? (
    <styledEl.Coin
      src={asset.icon}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedIcon(asset.icon)}
    />
  ) : (
    <styledEl.CoinLetter aria-hidden="true">{asset.symbol.slice(0, 1).toUpperCase()}</styledEl.CoinLetter>
  )
}

export function AssetTicker({ asset, verified }: { asset: SolanaAsset; verified?: Verification }): ReactNode {
  return (
    <>
      <bdi>{asset.symbol}</bdi>
      {asset.listedOn === 'Sunrise' && !verified ? (
        <SunriseListingBadge mint={asset.mint} symbol={asset.symbol} />
      ) : (
        <VerifiedAssetBadge verified={verified} token={solanaAssetIdentity(asset)} />
      )}
    </>
  )
}

const pageSize = 50

interface AssetPickerProps {
  selectBridge?(chain: 1 | 42161): void
  verifyAsset(asset: SolanaAsset): Verification | undefined
  catalogLoading: boolean
  catalogUnavailable: boolean
  side: 'sell' | 'buy'
  assets: SolanaAsset[]
  holdings: Map<string, OphisWalletHolding>
  other: string
  select(asset: SolanaAsset): void
  close(): void
}

function matchingAssets(assets: SolanaAsset[], other: string, term: string): SolanaAsset[] {
  if (term.length >= 32 && term.length <= 44) {
    try {
      const mint = solanaAddress(term)
      if (mint === other || mint === SOLANA_NATIVE_ASSET) return []
      return [assets.find((asset) => asset.mint === mint) ?? unknownAsset(mint)]
    } catch {
      // Long names or partial mints can still match the catalog.
    }
  }
  const text = term.toLowerCase()
  const matches = assets.filter(
    (asset) =>
      asset.mint !== other &&
      (!term ||
        [asset.symbol, asset.name, asset.listedOn].some((label) => label?.toLowerCase().includes(text)) ||
        asset.mint.includes(term)),
  )
  if (term) {
    const exact = (asset: SolanaAsset): number =>
      Number(asset.symbol.toLowerCase() === text || asset.name.toLowerCase() === text)
    matches.sort((a, b) => exact(b) - exact(a))
  }
  return matches
}

function TokenGroup({
  label,
  rows,
  holdings,
  verifyAsset,
  select,
}: Pick<AssetPickerProps, 'holdings' | 'verifyAsset' | 'select'> & {
  label: ReactNode
  rows: SolanaAsset[]
}): ReactNode {
  const [visible, setVisible] = useState(pageSize)
  if (!rows.length) return null
  return (
    <section>
      <styledEl.Caption>{label}</styledEl.Caption>
      {rows.slice(0, visible).map((asset) => {
        const holding = holdings.get(asset.mint)
        return (
          <styledEl.Option key={asset.mint} type="button" title={asset.mint} onClick={() => select(asset)}>
            <AssetIcon asset={asset} />
            <span>
              <strong>
                <AssetTicker asset={asset} verified={verifyAsset(asset)} />
              </strong>
              <small>
                {asset.name}
                {asset.mint !== nativeAsset.mint && ' · ' + shortMint(asset.mint)}
              </small>
            </span>
            {holding && <b>{formatOphisSolanaAmount(holding.atoms, holding.decimals)}</b>}
          </styledEl.Option>
        )
      })}
      {rows.length > visible && (
        <styledEl.SmallButton type="button" onClick={() => setVisible((count) => count + pageSize)}>
          <Trans>Show more tokens</Trans>
        </styledEl.SmallButton>
      )}
    </section>
  )
}

export function AssetPicker(props: AssetPickerProps): ReactNode {
  const { t } = useLingui()
  const { side, assets, holdings, other, select, close, verifyAsset } = props
  const search = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const [query, setQuery] = useState('')
  useEffect(() => {
    search.current?.focus({ preventScroll: true })
  }, [])
  const filtered = matchingAssets(assets, other, query.trim())
  const bridges = props.selectBridge
    ? ([1, 42161] as const).filter((id) =>
        (id === 1 ? 'usdt ethereum' : 'usdt0 arbitrum').includes(query.trim().toLowerCase()),
      )
    : []
  const held: SolanaAsset[] = []
  const others: SolanaAsset[] = []
  for (const asset of filtered) {
    const rows = (holdings.get(asset.mint)?.atoms ?? 0n) > 0n ? held : others
    rows.push(asset)
  }
  return (
    <section
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      <styledEl.PickerHeading>
        <styledEl.Back type="button" onClick={close} aria-label={t`Close token picker`}>
          <ArrowLeft size={20} aria-hidden="true" />
        </styledEl.Back>
        <h2 id={titleId}>{side === 'sell' ? <Trans>You sell</Trans> : <Trans>You buy</Trans>}</h2>
      </styledEl.PickerHeading>
      <styledEl.Search
        ref={search}
        aria-label={t`Search tokens`}
        placeholder={t`Search symbol, name or mint address`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <styledEl.TokenList>
        {bridges.length > 0 && (
          <section>
            <styledEl.Caption>
              <Trans>Other networks</Trans>
            </styledEl.Caption>
            {bridges.map((id) => (
              <styledEl.Option type="button" key={id} onClick={() => props.selectBridge?.(id)}>
                <styledEl.Coin alt="" src={id === 1 ? '/logos/token-usdt.png' : USDT0_LOGO_URL} />
                <span>
                  <strong>{id === 1 ? 'USDT' : 'USDT0'}</strong>
                  <small>{id === 1 ? 'Ethereum' : 'Arbitrum'}</small>
                </span>
              </styledEl.Option>
            ))}
          </section>
        )}
        <TokenGroup
          key={'held-' + query}
          label={<Trans>In your wallet</Trans>}
          rows={held}
          holdings={holdings}
          select={select}
          verifyAsset={verifyAsset}
        />
        <TokenGroup
          key={'network-' + query}
          label={<Trans>Tokens on this network</Trans>}
          rows={others}
          holdings={holdings}
          select={select}
          verifyAsset={verifyAsset}
        />
        {props.catalogLoading && (
          <p role="status">
            <Trans>Loading more Solana tokens…</Trans>
          </p>
        )}
        {props.catalogUnavailable && (
          <p role="status">
            <Trans>The full token list is unavailable. You can still paste a mint address.</Trans>
          </p>
        )}
        {!props.catalogLoading && !bridges.length && !filtered.length && (
          <p role="status">
            <Trans>No matching token. Try its full mint address.</Trans>
          </p>
        )}
      </styledEl.TokenList>
    </section>
  )
}
