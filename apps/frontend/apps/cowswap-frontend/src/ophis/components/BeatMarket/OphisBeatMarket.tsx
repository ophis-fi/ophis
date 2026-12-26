import { ReactNode, useMemo } from 'react'

import { FiatAmount, TokenAmount } from '@cowprotocol/ui'

import styled from 'styled-components/macro'

import { useGetReceiveAmountInfo } from 'modules/trade'
import { isQuoteExpired, useTradeQuote } from 'modules/tradeQuote'
import { useUsdAmount } from 'modules/usdAmount'

import { useBeatMarket } from '../../hooks/useBeatMarket'
import { ophisSolverRouteLabel } from '../../solvers'

const Wrapper = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 6px 10px 0;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--cow-color-success-bg, rgba(0, 168, 107, 0.08));
  font-size: 12px;
  line-height: 1.35;
`

const Headline = styled.span`
  font-weight: 600;
  color: var(--cow-color-success-text, var(--cow-color-success, #0b9d58));
`

const Sub = styled.span`
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  opacity: 0.7;
`

export function OphisBeatMarket(): ReactNode {
  const info = useGetReceiveAmountInfo()
  const quote = useTradeQuote()
  const canCompare = !quote.error && !quote.hasParamsChanged && isQuoteExpired(quote) === false
  const { status, source, savingBps, ophisAmount, marketAmount } = useBeatMarket(
    canCompare ? info : null,
    quote.fetchParams?.fetchStartTimestamp ?? quote.localQuoteTimestamp,
  )
  const provider = source && ophisSolverRouteLabel(source)

  // The extra buy-token Ophis returns over the reference, in the buy currency.
  // Computed before any early return so the USD hook is always called (rules of hooks).
  const savedAmount = useMemo(
    () =>
      ophisAmount && marketAmount && ophisAmount.greaterThan(marketAmount) ? ophisAmount.subtract(marketAmount) : null,
    [ophisAmount, marketAmount],
  )
  const savedUsd = useUsdAmount(savedAmount).value

  // Hide a sub-1-bps edge: integer bps truncates to 0, and a near-zero saving
  // reads as no saving. Only show a number that rounds to at least 1 bp.
  if (!provider || status !== 'ok' || savingBps == null || savingBps < 1 || !ophisAmount || !marketAmount) return null

  const percent = `${(savingBps / 100).toFixed(2)}%`

  return (
    <Wrapper>
      <Headline title="Ophis shows the estimated amount after fees. The reference uses the same sell amount and excludes network costs. Low liquidity or rapid price changes can make the estimate less reliable.">
        {/* FiatAmount already prefixes "≈", so no extra "~" in the dollar branch;
            the percent-only fallback adds its own "~". */}
        Estimated savings{' '}
        {savedUsd ? (
          <>
            <FiatAmount amount={savedUsd} /> ({percent})
          </>
        ) : (
          <>~{percent}</>
        )}{' '}
        vs. {provider} at quote time
      </Headline>
      <Sub>
        Ophis <TokenAmount amount={ophisAmount} tokenSymbol={ophisAmount.currency} /> · {provider}{' '}
        <TokenAmount amount={marketAmount} tokenSymbol={marketAmount.currency} />
      </Sub>
    </Wrapper>
  )
}
