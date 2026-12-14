import { useEffect, useRef, type ReactNode } from 'react'

import { OrderKind } from '@cowprotocol/cow-sdk'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { SolanaUsdtBridge, tenetNetwork } from 'entities/tenet'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { BridgeCard, BridgeHashRecovery, type BridgeSelection } from 'modules/cctp'

import { TenetTerms } from './TenetTerms.container'
import { type TenetRoute } from './useTenetRoute'

type TenetRouteProps = { route: TenetRoute }

function Actions({ route }: TenetRouteProps): ReactNode {
  const { quote, busy, source } = route
  const chainId = useWalletChainId()
  const connect = useToggleWalletModal()
  if (!route.account)
    return (
      <button type="button" onClick={connect}>
        Connect wallet
      </button>
    )
  if (!source) return null
  if (chainId !== source)
    return (
      <button type="button" disabled={!!busy} onClick={route.switchChain}>
        Switch to {tenetNetwork(source).chain.name}
      </button>
    )
  return (
    <>
      {quote && (
        <>
          <TenetTerms quote={quote} />
          <button type="button" disabled={!!busy} onClick={route.sign}>
            {quote.approval
              ? quote.approval.amount === 0n
                ? 'Reset allowance'
                : 'Approve exact amount'
              : quote.swap
                ? 'Sign swap order'
                : 'Confirm TENET transfer'}
          </button>
        </>
      )}
      <button type="button" disabled={!!busy || (!route.ready && !route.saved)} onClick={route.load}>
        {quote ? 'Refresh quote' : 'Review route and fees'}
      </button>
    </>
  )
}

function Recovery({ route }: TenetRouteProps): ReactNode {
  const { saved, tracking } = route
  const { status } = tracking
  if (!saved) return null
  return (
    <>
      <p>
        Tracking {saved.asset} from {tenetNetwork(saved.source).chain.name} to{' '}
        {tenetNetwork(saved.destination).chain.name} for {saved.owner}
      </p>
      {saved.swap && <p>Swap order {saved.swap.uid}</p>}
      {saved.transfer && (
        <p>
          Source nonce {saved.transfer.nonce} · {saved.transfer.hash ?? 'Awaiting wallet hash'}
        </p>
      )}
      {status?.guid && (
        <a href={'https://layerzeroscan.com/tx/' + status.guid} target="_blank" rel="noopener noreferrer">
          Check message on LayerZero Scan
        </a>
      )}
      <p role="status">
        {status?.text ?? 'Checking transfer…'} {status?.hash}
      </p>
      <Resume route={route} />
    </>
  )
}

export function TenetDetails({ route }: TenetRouteProps): ReactNode {
  const { pair, saved, storageError, busy } = route
  if (!storageError && !saved && !route.active)
    return pair && route.blocked ? <p role="status">{route.blocked}</p> : null
  return (
    <BridgeCard aria-label="TENET transfer">
      {storageError ? (
        <p role="alert">Cannot read transfer history. Check wallet activity before continuing.</p>
      ) : saved ? (
        <Recovery route={route} />
      ) : (
        pair && (
          <>
            <p>
              {pair.swap ? 'Swap and bridge' : 'Bridge'} {pair.asset} via TENET · Delivery to your connected wallet
            </p>
            <label>
              Destination gas in {tenetNetwork(pair.destination).chain.nativeCurrency.symbol} (optional)
              <input
                inputMode="decimal"
                placeholder="0"
                value={route.drop}
                disabled={!!busy}
                onChange={(event) => route.setDrop(event.target.value)}
              />
            </label>
            <Actions route={route} />
          </>
        )
      )}
      {route.active && (
        <button type="button" disabled={!!busy} onClick={route.decline}>
          Use another route
        </button>
      )}
      {busy && <p role="status">{busy}</p>}
      {route.error && <p role="alert">{route.error}</p>}
    </BridgeCard>
  )
}
function RecoveryHash({ route }: TenetRouteProps): ReactNode {
  const { saved, tracking, busy } = route
  const { status } = tracking
  if (!saved) return null
  return (
    <>
      <BridgeHashRecovery
        key={status?.guid ? status.guid + String(!!tracking.manualDestination) : 'source'}
        busy={!!busy}
        label={
          status?.guid
            ? 'Destination transaction hash'
            : saved.transfer
              ? 'Source or replacement transaction hash'
              : 'Swap settlement transaction hash'
        }
        onResume={status?.guid ? tracking.setDestination : tracking.setManual}
      />
      {tracking.manualDestination && (
        <button type="button" disabled={!!busy} onClick={() => tracking.setDestination('')}>
          Clear destination hash and retry automatic tracking
        </button>
      )}
    </>
  )
}

function Resume({ route }: TenetRouteProps): ReactNode {
  const { saved, tracking, busy, canResume } = route
  const { status } = tracking
  const { load, quote } = route
  const reviewed = useRef<string | undefined>(undefined)
  const uid = saved?.swap?.uid
  useEffect(() => {
    if (!uid || !canResume || !tracking.status?.amount || busy || quote || reviewed.current === uid) return
    reviewed.current = uid
    void load()
  }, [uid, canResume, tracking.status, load, busy, quote])
  if (!saved) return null
  return (
    <>
      {status?.amount && canResume ? <Actions route={route} /> : null}
      {status?.amount && !canResume ? (
        <p>
          Connect the original personal wallet and enable bridging to continue. You can also keep the tokens on the
          source network.
        </p>
      ) : null}
      {status?.done || status?.amount ? (
        <button type="button" disabled={!!busy} onClick={route.finish}>
          {status.amount ? 'Keep tokens here and stop tracking' : 'Finish'}
        </button>
      ) : (
        <RecoveryHash route={route} />
      )}
    </>
  )
}
export function TenetRecovery({ route, selection }: TenetRouteProps & { selection?: BridgeSelection }): ReactNode {
  if (route.active) return null
  if (route.pair || route.saved || route.storageError) return <TenetDetails route={route} />
  if (!selection?.enabled || selection.orderKind !== OrderKind.SELL) return null
  return <SolanaUsdtBridge input={selection.input} output={selection.output} />
}
