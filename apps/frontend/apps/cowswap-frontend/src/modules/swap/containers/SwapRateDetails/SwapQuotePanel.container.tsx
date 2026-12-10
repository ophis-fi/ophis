import { ReactNode, useContext, useState } from 'react'

import { getChainInfo } from '@cowprotocol/common-const'
import { isSupportedChainId } from '@cowprotocol/common-utils'
import { SupportedChainId } from '@cowprotocol/cow-sdk'
import { Currency } from '@cowprotocol/currency'
import { TokenLogo } from '@cowprotocol/tokens'

import { Trans } from '@lingui/react/macro'
import { ArrowDown } from 'lucide-react'
import { SwapQuotePanelContext } from 'ophis/mobile/swapQuotePanel.context'
import { createPortal } from 'react-dom'

import { useSolversInfo } from 'common/hooks/useSolversInfo'

import * as styledEl from './SwapQuotePanel.styled'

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
  children(feeAccordion: { open: boolean; toggle(): void }): ReactNode
}): ReactNode {
  const panel = useContext(SwapQuotePanelContext)
  const [open, setOpen] = useState(false)
  const details = children({ open, toggle: () => setOpen((previous) => !previous) })
  if (!panel) return details
  return createPortal(
    <styledEl.Panel aria-label="Swap route and quote">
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
      {details || (
        <section>
          <Trans>No quote available.</Trans>
        </section>
      )}
    </styledEl.Panel>,
    panel,
  )
}
