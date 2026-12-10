import { ReactNode, useContext, useState } from 'react'

import { isBarnBackendEnv, isSupportedChainId } from '@cowprotocol/common-utils'
import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { useTokenByAddress } from '@cowprotocol/tokens'
import { JazzIcon } from '@cowprotocol/wallet'

import { Trans } from '@lingui/react/macro'
import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'
import { createPortal } from 'react-dom'

import { useSolversInfo } from 'common/hooks/useSolversInfo'

import { AuctionRoute } from './AuctionRoute.pure'
import * as styledEl from './SwapQuotePanel.styled'
import { useLatestSolverBatch } from './useLatestSolverBatch'

function AuctionPanels({
  sell,
  buy,
  chainId,
}: {
  sell: Currency
  buy: Currency
  chainId: SupportedChainId
}): ReactNode {
  const { rows, examples, auctionId, bidPair, loaded } = useAuctionRows(sell, buy, chainId)

  return (
    <>
      <section>
        <h2>
          <Trans>Route</Trans>
          <small>
            <Trans>Example paths</Trans>
          </small>
        </h2>
        <AuctionRoute sell={sell} buy={buy} solvers={examples} />
      </section>
      <section className="solver-results">
        <h2>
          <Trans>Solvers</Trans>
          <small>{auctionId !== undefined && <Trans>Last batch #{auctionId}</Trans>}</small>
        </h2>
        {rows.length ? (
          <>
            <p>{bidPair ? <Trans>Bids for {bidPair}</Trans> : <Trans>Orders in each submitted solution</Trans>}</p>
            <ul>
              {rows.map((row) => (
                <li key={row.key}>
                  <span>
                    {row.image ? <img src={row.image} alt="" /> : <JazzIcon account={row.address} size={24} />}
                  </span>
                  <span>{row.label}</span>
                  {row.winner && (
                    <em>
                      <Trans>Winner</Trans>
                    </em>
                  )}
                  <small>{row.value}</small>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>{!loaded ? <Trans>Loading batch results…</Trans> : <Trans>No recent solver results available.</Trans>}</p>
        )}
      </section>
    </>
  )
}

export function SwapQuotePanel({
  sell,
  buy,
  metrics,
  children,
}: {
  sell?: Currency | null
  buy?: Currency | null
  metrics?: ReactNode
  children(feeAccordion: { open: boolean; toggle(): void }): ReactNode
}): ReactNode {
  const panel = useContext(SwapQuotePanelContext)
  const [open, setOpen] = useState(false)
  const details = children({ open, toggle: () => setOpen((previous) => !previous) })
  if (!panel) return details
  return (
    <>
      {metrics ? details : null}
      {createPortal(
        <styledEl.Panel aria-label="Swap route and quote">
          {sell && buy && sell.chainId === buy.chainId && isSupportedChainId(sell.chainId) ? (
            <AuctionPanels sell={sell} buy={buy} chainId={sell.chainId} />
          ) : (
            <section>
              <h2>
                <Trans>Route</Trans>
              </h2>
              <p>
                {sell?.symbol ?? '—'} → {buy?.symbol ?? '—'}
              </p>
            </section>
          )}
          <section className="breakdown">
            {metrics || details || (
              <p>
                <Trans>No quote available.</Trans>
              </p>
            )}
          </section>
        </styledEl.Panel>,
        panel,
      )}
    </>
  )
}

interface AuctionRows {
  rows: { key: string; address: string; label: string; image?: string; winner: boolean; value: string }[]
  examples: { label: string; image?: string }[]
  auctionId?: number
  bidPair?: string
  loaded: boolean
}

function formatBidPair(
  order: { sellAmount: string } | undefined,
  sell?: Currency | null,
  buy?: Currency | null,
): string | undefined {
  if (!order || !sell || !buy) return undefined
  return CurrencyAmount.fromRawAmount(sell, order.sellAmount).toSignificant(6) + ' ' + sell.symbol + ' → ' + buy.symbol
}

function useAuctionRows(sell: Currency, buy: Currency, chainId: SupportedChainId): AuctionRows {
  const registry = Object.values(useSolversInfo(chainId))
  const batch = useLatestSolverBatch(chainId)
  const env = isBarnBackendEnv ? 'staging' : 'prod'
  const sellAddress = sell.wrapped.address.toLowerCase(),
    buyAddress = buy.wrapped.address.toLowerCase()
  const settled = batch?.solutions.filter((s) => s.isWinner).flatMap((s) => s.orders) || []
  const example =
    settled.find((o) => o.sellToken.toLowerCase() === sellAddress && o.buyToken.toLowerCase() === buyAddress) ??
    settled[0]
  const foundSell = useTokenByAddress(example?.sellToken)
  const foundBuy = useTokenByAddress(example?.buyToken)
  const batchSell = example?.sellToken.toLowerCase() === sellAddress ? sell : foundSell
  const batchBuy = example?.buyToken.toLowerCase() === buyAddress ? buy : foundBuy
  const matchingOrder = batchSell?.chainId === chainId && batchBuy?.chainId === chainId ? example : undefined
  const rows =
    batch?.solutions.map((s) => {
      const matches = registry.filter((info) =>
        info.solverNetworks.some(
          (network) =>
            network.chainId === chainId &&
            network.env === env &&
            network.address?.toLowerCase() === s.solverAddress.toLowerCase(),
        ),
      )
      const solver = matches.length === 1 ? matches[0] : undefined
      const fill =
        matchingOrder &&
        s.orders.find(
          (o) =>
            o.id === matchingOrder.id &&
            o.sellAmount === matchingOrder.sellAmount &&
            o.buyToken.toLowerCase() === matchingOrder.buyToken.toLowerCase() &&
            o.sellToken.toLowerCase() === matchingOrder.sellToken.toLowerCase(),
        )
      return {
        key: s.solverAddress + ':' + s.ranking,
        address: s.solverAddress,
        label: solver?.displayName || s.solverAddress.slice(0, 6) + '…' + s.solverAddress.slice(-4),
        image: solver?.image,
        winner: s.isWinner,
        value:
          fill && batchBuy
            ? CurrencyAmount.fromRawAmount(batchBuy, fill.buyAmount).toSignificant(6) + ' ' + batchBuy.symbol
            : matchingOrder
              ? '—'
              : s.orders.length.toLocaleString(),
      }
    }) ?? []
  const examples = registry.slice(0, 3).map((s) => ({ label: s.displayName || s.solverId, image: s.image }))
  const bidPair = formatBidPair(matchingOrder, batchSell, batchBuy)
  return { rows, examples, auctionId: batch?.auctionId, bidPair, loaded: batch !== undefined }
}
