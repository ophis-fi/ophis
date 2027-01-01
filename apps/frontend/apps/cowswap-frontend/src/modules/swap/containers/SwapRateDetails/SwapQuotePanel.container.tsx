import { ReactNode, useState } from 'react'

import { HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'
import {
  ExplorerDataType,
  getCurrencyAddress,
  getExplorerLink,
  getWrappedToken,
  isSupportedChainId,
} from '@cowprotocol/common-utils'
import { QuoteAndPost, SupportedChainId } from '@cowprotocol/cow-sdk'
import { Currency, CurrencyAmount } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'

import { useLingui } from '@lingui/react'
import { Trans } from '@lingui/react/macro'
import { solverRegistryEnvironment } from 'cowSdk'
import { Cpu } from 'react-feather'

import { useSolversInfo } from 'common/hooks/useSolversInfo'
import { QuotePanel, type QuotePanelProps } from 'common/pure/SwapQuotePanel.container'
import { mergeSolverData } from 'common/utils/mergeSolverData.utils'
import { reportedSellCurrency } from 'common/utils/quoteSellCurrency.utils'

import { AuctionRoute } from './AuctionRoute.pure'
import { QuoteAmount } from './QuoteAmount.container'
import { readQuoteRoute } from './quoteRoute.utils'
import { SettledPair } from './settledPair.service'
import { useSettledPair } from './useSettledPair'

interface PairProps {
  sell: Currency
  buy: Currency
  chainId: SupportedChainId
}
type QuoteResponse = QuoteAndPost['quoteResults']['quoteResponse']

function AuctionPanels({ sell: selectedSell, buy, chainId, quote }: PairProps & { quote?: QuoteResponse }): ReactNode {
  const sell = reportedSellCurrency(selectedSell, quote?.quote.sellToken)
  const displaySell = chainId === HYPEREVM_CHAIN_ID ? selectedSell : sell
  const sellAddress = getCurrencyAddress(sell)
  const buyAddress = getCurrencyAddress(buy)
  const quoteId = quote?.id
  const graph = readQuoteRoute(quote, sellAddress, buyAddress)
  const settlementSell = getWrappedToken(selectedSell)
  const recent = useSettledPair(chainId, getCurrencyAddress(settlementSell), buyAddress)
  return (
    <>
      <section>
        <h2>
          <Trans>Quote route</Trans>
          <small>{quoteId != null && <Trans>Quote ID {quoteId}</Trans>}</small>
        </h2>
        {graph ? (
          <AuctionRoute sell={displaySell} buy={buy} graph={graph} />
        ) : (
          <>
            <div className="selected-pair">
              <span>
                <TokenLogo token={displaySell} size={24} />
                {displaySell.symbol}
              </span>
              <span aria-hidden="true">→</span>
              <span>
                <TokenLogo token={buy} size={24} />
                {buy.symbol}
              </span>
            </div>
            <p>
              {!quote ? (
                <Trans>Awaiting a quote for this order.</Trans>
              ) : chainId === HYPEREVM_CHAIN_ID ? (
                <Trans>Solvers compete for your order. The final route is chosen at settlement.</Trans>
              ) : (
                <Trans>The orderbook did not publish a venue path for this quote.</Trans>
              )}
            </p>
          </>
        )}
      </section>
      <section className="solver-results">
        <h2>
          <Trans>Solvers</Trans>
          <small>
            <Trans>Recent settlement</Trans>
          </small>
        </h2>
        {recent.data && !recent.failed ? (
          <SettlementBids sell={settlementSell} buy={buy} chainId={chainId} data={recent.data} />
        ) : (
          <p>
            {recent.failed ? (
              <Trans>Settlement data unavailable.</Trans>
            ) : recent.data === undefined ? (
              <Trans>Loading settlements…</Trans>
            ) : (
              <Trans>No confirmed fill for this pair in the last five batches.</Trans>
            )}
          </p>
        )}
      </section>
    </>
  )
}

function SettlementBids({ sell, buy, chainId, data }: PairProps & { data: SettledPair }): ReactNode {
  const { _ } = useLingui()
  const registry = useSolversInfo(chainId)
  const environment = solverRegistryEnvironment(chainId)
  const { auctionId } = data
  const sellAmount = CurrencyAmount.fromRawAmount(sell, data.order.sellAmount)
  const variesSell = data.bids.some((b) => b.sellAmount !== data.order.sellAmount)
  const receipt = getExplorerLink(chainId, data.txHash, ExplorerDataType.TRANSACTION)
  return (
    <>
      <div className="settlement-summary">
        <QuoteAmount value={sellAmount} /> → {buy.symbol} · <Trans>Batch #{auctionId}</Trans>
        {' · '}
        <a href={receipt} target="_blank" rel="noopener noreferrer">
          <Trans>Transaction</Trans>
        </a>
      </div>
      <p>
        <Trans>Winning fill and best competing bids. USD estimates use current prices.</Trans>
      </p>
      <ul>
        {data.bids.map((bid) => {
          const identity = mergeSolverData({ solver: bid.solver }, registry, chainId, _, environment ?? null)
          return (
            <li key={[bid.address, bid.solver, bid.sellAmount, bid.buyAmount].join(':')}>
              <span>
                {identity.image ? (
                  <img src={identity.image} alt="" width="24" height="24" />
                ) : (
                  <Cpu size={16} aria-hidden="true" />
                )}
              </span>
              <span title={bid.address}>
                {identity.displayName}
                {identity.route && <small> · {identity.route}</small>}
              </span>
              {bid.settled && (
                <em>
                  <Trans>Settled</Trans>
                </em>
              )}
              <div className="bid-amount">
                {variesSell && (
                  <>
                    <QuoteAmount value={CurrencyAmount.fromRawAmount(sell, bid.sellAmount)} /> →{' '}
                  </>
                )}
                <QuoteAmount value={CurrencyAmount.fromRawAmount(buy, bid.buyAmount)} />
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function SwapQuotePanel({
  quote,
  children,
  ...props
}: QuotePanelProps & {
  quote?: QuoteAndPost['quoteResults']['quoteResponse']
  children(feeAccordion: { open: boolean; toggle(): void }): ReactNode
}): ReactNode {
  const [open, setOpen] = useState(false)
  const { sell, buy } = props
  const auction =
    sell && buy && sell.chainId === buy.chainId && isSupportedChainId(sell.chainId) ? (
      <AuctionPanels sell={sell} buy={buy} chainId={sell.chainId} quote={quote} />
    ) : null
  return (
    <QuotePanel {...props} auction={auction}>
      {children({ open, toggle: () => setOpen((previous) => !previous) })}
    </QuotePanel>
  )
}
