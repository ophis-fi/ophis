import { useAtomValue } from 'jotai'
import type { ReactNode } from 'react'

import { areAddressesEqual, getAddressKey } from '@cowprotocol/cow-sdk'

import { Trans, useLingui } from '@lingui/react/macro'
import { formatOphisSolanaAmount } from '@ophis/solana-sdk'
import { Cpu } from 'react-feather'

import * as styledEl from 'common/pure/SwapQuotePanel.styled'

import { AssetIcon } from '../pure/AssetPicker.pure'
import { isSolanaMainnet, shortMint, type SolanaAsset } from '../services/assets.service'
import { minimumSolanaBuyAmount } from '../services/trade.service'
import { nativeSolanaFormAtom, nativeSolanaQuoteErrorAtom, nativeSolanaReviewAtom } from '../state/trade.atoms'

const programs = new Map([
  [getAddressKey('LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo'), 'Meteora DLMM'],
  [getAddressKey('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'), 'Raydium CPMM'],
  [getAddressKey('MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms'), 'Manifest'],
  [getAddressKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA'), 'PumpSwap'],
  [getAddressKey('SSwapUtytfBdBn1b9NUGG6foMVPtcWgpRU32HToDUZr'), 'Saros'],
  [getAddressKey('Dooar9JkhdZ7J3LHN3A7YCuoGRUggXhQaG4kijfLGU2j'), 'DOOAR'],
  [getAddressKey('9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP'), 'Orca V2'],
  [getAddressKey('whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc'), 'Orca Whirlpool'],
  [getAddressKey('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'), 'Jupiter'],
])

function AccountLink({ address, name }: { address: string; name?: string }): ReactNode {
  if (!isSolanaMainnet) return <code title={address}>{shortMint(address)}</code>
  return (
    <a
      href={'https://explorer.solana.com/address/' + encodeURIComponent(address)}
      title={address}
      target="_blank"
      rel="noopener noreferrer"
    >
      {name ?? shortMint(address)}
    </a>
  )
}

function RouteToken({ asset }: { asset: SolanaAsset }): ReactNode {
  return (
    <span title={asset.mint}>
      <AssetIcon asset={asset} />
      <bdi>{asset.symbol}</bdi>
    </span>
  )
}

function sol(amount?: string | bigint): string {
  return amount === undefined ? '—' : formatOphisSolanaAmount(BigInt(amount), 9) + ' SOL'
}

export function SolanaQuotePanel({ sell, buy }: { sell: SolanaAsset; buy: SolanaAsset | null }): ReactNode {
  const { t } = useLingui()
  const review = useAtomValue(nativeSolanaReviewAtom)
  const error = useAtomValue(nativeSolanaQuoteErrorAtom)
  const quote = review?.quote
  const quoteId = quote?.id
  const program = quote?.routeProgram
  const solver = quote?.solver
  const isOphis =
    isSolanaMainnet && solver && areAddressesEqual(solver, process.env.REACT_APP_OPHIS_SOLANA_MARKET_SOLVER)
  return (
    <styledEl.Panel aria-label={t`Swap route and quote`} className="solana-quote">
      <section>
        <h2>
          <Trans>Quote route</Trans>
          <small>{quoteId != null && <Trans>Quote #{quoteId}</Trans>}</small>
        </h2>
        <div className="selected-pair">
          <RouteToken asset={sell} />
          <span aria-hidden="true">→</span>
          {buy ? <RouteToken asset={buy} /> : '—'}
        </div>
        {program && (
          <p>
            <Trans>Route program</Trans> · <AccountLink address={program} name={programs.get(getAddressKey(program))} />
          </p>
        )}
      </section>
      <section className="solver-results">
        <h2>
          <Trans>Solvers</Trans>
          <small>
            <Trans>Current quote</Trans>
          </small>
        </h2>
        {solver && quote && review && buy ? (
          <ul>
            <li>
              <span>{isOphis ? <img src="/ophis-icon.svg" alt="" /> : <Cpu size={16} aria-hidden="true" />}</span>
              <span>
                {isOphis && 'Ophis · '}
                <AccountLink address={solver} />
              </span>
              <div className="bid-amount">
                <bdi>
                  {formatOphisSolanaAmount(BigInt(quote.quote.buyAmount), review.buy.decimals)} {buy.symbol}
                </bdi>
              </div>
            </li>
          </ul>
        ) : (
          <p>
            {quote ? (
              <Trans>Solver unavailable</Trans>
            ) : error ? (
              <Trans>No quote available.</Trans>
            ) : (
              <Trans>Awaiting a quote for this order.</Trans>
            )}
          </p>
        )}
      </section>
      <SolanaQuoteMetrics buy={buy} />
    </styledEl.Panel>
  )
}

function SolanaQuoteMetrics({ buy }: { buy: SolanaAsset | null }): ReactNode {
  const { slippageBps } = useAtomValue(nativeSolanaFormAtom)
  const review = useAtomValue(nativeSolanaReviewAtom)
  const quote = review?.quote
  const minimum =
    review && buy
      ? formatOphisSolanaAmount(minimumSolanaBuyAmount(review), review.buy.decimals) + ' ' + buy.symbol
      : '—'
  return (
    <section>
      <dl className="quote-metrics">
        <div>
          <dt>
            <Trans>Min. received</Trans>
          </dt>
          <dd>
            <bdi>{minimum}</bdi>
          </dd>
        </div>
        <div>
          <dt>
            <Trans>Slippage</Trans>
          </dt>
          <dd>{slippageBps / 100}%</dd>
        </div>
        <div>
          <dt>
            <Trans>Estimated Ophis fee</Trans>
          </dt>
          <dd>{sol(quote?.quote.nativeProtocolFee?.estimatedLamports)}</dd>
        </div>
        <div>
          <dt>
            <Trans>Network cost</Trans>
          </dt>
          <dd>{sol(review?.atomic?.costs.networkFee)}</dd>
        </div>
        {quote?.jitoTip && (
          <div>
            <dt>
              <Trans>Jito tip</Trans>
            </dt>
            <dd>{sol(quote.jitoTip.lamports)}</dd>
          </div>
        )}
      </dl>
    </section>
  )
}
