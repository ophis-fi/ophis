import { ReactNode } from 'react'

import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { paxosPathNetwork } from 'entities/paxosPath'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { BridgeCard } from 'modules/cctp'

import { isPaxosPathOwner } from './paxosPath.service'
import { PaxosPathAmount, PaxosPathQuoteAmounts } from './PaxosPathAmounts.container'
import { PaxosPathQuoteDetails, PaxosPathTransferDetails } from './PaxosPathTransfer.pure'
import { type PaxosPathSwapRoute } from './usePaxosPathSwapRoute'
import { type PaxosPathFlow } from './usePaxosPathTransfer'

/** Keeps a transfer in flight visible, and recoverable, while the user looks at another pair. */
export function PaxosPathSwapRecovery({ route }: { route: PaxosPathSwapRoute }): ReactNode {
  if (route.active) return null
  if (route.flow.recoveryError) return <p role="alert">{route.flow.recoveryError}</p>
  if (route.flow.transfer)
    return <PaxosPathSwapDetails route={route} source={undefined} destination={undefined} amount={undefined} />
  return route.asset && route.blocked ? <p role="status">{route.blocked}</p> : null
}

interface PaxosPathSwapDetailsProps {
  route: PaxosPathSwapRoute
  source: number | undefined
  destination: number | undefined
  /** Sell amount in the token's smallest units. */
  amount: bigint | undefined
}

export function PaxosPathSwapDetails({ route, source, destination, amount }: PaxosPathSwapDetailsProps): ReactNode {
  const { account } = useWalletInfo()
  // The wallet's own network: the app can show a fallback network while the wallet is somewhere else.
  const chainId = useWalletChainId()
  const connect = useToggleWalletModal()
  const { flow, asset } = route
  if (flow.recoveryError)
    return (
      <BridgeCard aria-label="Bridge details">
        <p role="alert">{flow.recoveryError}</p>
        <PaxosPathDecline route={route} />
      </BridgeCard>
    )
  const ready = !!amount && !!source && !!destination && !!asset
  return (
    <BridgeCard aria-label="Bridge details">
      {flow.transfer ? (
        <PaxosPathPendingTransfer flow={flow} />
      ) : (
        <>
          <p>
            Via Paxos PATH · {asset} is burned on the source network and issued natively to your wallet on the
            destination network.
          </p>
          {!account ? (
            <button type="button" onClick={connect}>
              Connect wallet
            </button>
          ) : (
            <>
              {flow.quote && source && (
                <PaxosPathQuoteDetails
                  quote={flow.quote}
                  amounts={<PaxosPathQuoteAmounts quote={flow.quote} />}
                  busy={!!flow.busy}
                  correctChain={chainId === source}
                  onSwitch={() => flow.switchNetwork(source)}
                  onBridge={flow.bridge}
                />
              )}
              <button
                type="button"
                disabled={!!flow.busy || !ready}
                onClick={() => ready && flow.loadQuote(source, destination, amount, asset)}
              >
                {flow.quote ? 'Refresh delivery fee' : 'Review delivery fee'}
              </button>
            </>
          )}
        </>
      )}
      <PaxosPathDecline route={route} />
      {flow.busy && (
        <p role="status" aria-live="polite">
          {flow.busy}
        </p>
      )}
      {flow.error && <p role="alert">{flow.error}</p>}
    </BridgeCard>
  )
}

// Other providers may serve this pair too: while Paxos pauses the route, a transfer is pending or
// the saved one cannot be read.
function PaxosPathDecline({ route }: { route: PaxosPathSwapRoute }): ReactNode {
  return (
    route.active && (
      <button type="button" disabled={!!route.flow.busy} onClick={route.decline}>
        Use another route
      </button>
    )
  )
}

function PaxosPathPendingTransfer({ flow }: { flow: PaxosPathFlow }): ReactNode {
  const { account } = useWalletInfo()
  const chainId = useWalletChainId()
  const connect = useToggleWalletModal()
  const { transfer } = flow
  if (!transfer) return null
  const owner = isPaxosPathOwner(transfer.owner, account)
  return (
    <PaxosPathTransferDetails
      transfer={transfer}
      amount={<PaxosPathAmount units={BigInt(transfer.amount)} asset={transfer.asset} chainId={transfer.source} />}
      status={flow.status}
      busy={!!flow.busy}
      owner={owner}
      canClaim={owner && chainId === transfer.destination}
      onClaim={flow.claim}
      claimPreparation={
        !account
          ? { label: 'Connect wallet', action: connect }
          : owner && chainId !== transfer.destination
            ? {
                label: `Switch to ${paxosPathNetwork(transfer.destination).chain.name}`,
                action: () => flow.switchNetwork(transfer.destination),
              }
            : undefined
      }
      onResume={flow.resume}
      onResumeClaim={flow.resumeClaim}
      onFinish={flow.finish}
    />
  )
}
