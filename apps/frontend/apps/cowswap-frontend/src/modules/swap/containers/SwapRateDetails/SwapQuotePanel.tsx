import { ReactNode, useContext } from 'react'

import { getChainInfo } from '@cowprotocol/common-const'
import { isSupportedChainId } from '@cowprotocol/common-utils'
import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'

import { Trans } from '@lingui/react/macro'
import { ArrowDown } from 'lucide-react'
import { SwapQuotePanelContext } from 'ophis/mobile/DesktopSwapLayout.pure'
import { createPortal } from 'react-dom'
import styled from 'styled-components/macro'

import { useSolversInfo } from 'common/hooks/useSolversInfo'

const Panel = styled.aside`
  padding: 8px;
  border-radius: 20px;
  background: ${({ theme }) => theme.paper};
  box-shadow: 0 14px 40px -20px rgba(23, 25, 28, 0.18);
  h2 {
    font-size: 14px;
    margin: 8px;
  }
  section {
    background: ${({ theme }) => theme.bg2};
    border-radius: 12px;
    padding: 12px;
  }
  ul {
    list-style: none;
    padding: 4px 12px;
    margin: 0;
    max-height: 155px;
    overflow-y: auto;
    background: ${({ theme }) => theme.bg2};
    border-radius: 12px;
  }
  li {
    padding: 8px 0;
  }
  li + li {
    border-top: 1px solid ${({ theme }) => theme.border};
  }
  section + h2,
  ul + h2 {
    margin-top: 20px;
  }
  p {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    min-height: 32px;
  }
  p small {
    margin-left: auto;
    color: ${({ theme }) => theme.text4};
  }
  section > svg {
    margin-left: 4px;
    color: ${({ theme }) => theme.text4};
  }
`

function Asset({ currency }: { currency?: Currency | null }): ReactNode {
  return (
    <p>
      {currency ? (
        <>
          <TokenLogo token={currency} size={24} hideNetworkBadge />
          <strong>{currency.symbol}</strong>
          <small>{getChainInfo(currency.chainId)?.label}</small>
        </>
      ) : (
        <Trans>Select a token</Trans>
      )}
    </p>
  )
}

function SolverList({ chainId }: { chainId: SupportedChainId }): ReactNode {
  const solvers = Object.values(useSolversInfo(chainId))
  if (!solvers.length) return null
  return (
    <>
      <h2>
        <Trans>Registered solvers</Trans>
      </h2>
      <ul>
        {solvers.map((solver) => (
          <li key={solver.solverId}>{solver.displayName || solver.solverId}</li>
        ))}
      </ul>
    </>
  )
}

export function SwapQuotePanel({
  sell,
  buy,
  children,
}: {
  sell?: Currency | null
  buy?: Currency | null
  children: ReactNode
}): ReactNode {
  const panel = useContext(SwapQuotePanelContext)
  if (!panel) return children
  return createPortal(
    <Panel aria-label="Swap route and quote">
      <h2>
        <Trans>Route</Trans>
      </h2>
      <section>
        <Asset currency={sell} />
        <ArrowDown size={16} aria-hidden="true" />
        <Asset currency={buy} />
      </section>
      {sell && sell.chainId === buy?.chainId && isSupportedChainId(sell.chainId) && (
        <SolverList chainId={sell.chainId} />
      )}
      <h2>
        <Trans>Quote details</Trans>
      </h2>
      {children || (
        <section>
          <Trans>No quote available.</Trans>
        </section>
      )}
    </Panel>,
    panel,
  )
}
