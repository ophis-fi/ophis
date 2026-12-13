import { useEffect, useMemo, useRef, type ReactNode } from 'react'

import { NATIVE_CURRENCIES } from '@cowprotocol/common-const'
import { type SupportedChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount } from '@cowprotocol/currency'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { tenetNetwork } from 'entities/tenet'
import { formatEther, formatUnits } from 'viem'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { BridgeCard, BridgeHashRecovery } from 'modules/cctp'
import { useUsdAmount } from 'modules/usdAmount'

import { type Review } from './tenetWallet.service'
import { type TenetRoute } from './useTenetRoute'

type Props = { route: TenetRoute }

function Terms({ quote }: { quote: Review }): ReactNode {
  const { job, swap, approval, fee, base, gas } = quote
  const { chain } = tenetNetwork(job.source)
  const target = tenetNetwork(job.destination).chain
  const symbol = chain.nativeCurrency.symbol
  const total = useMemo(
    () => CurrencyAmount.fromRawAmount(NATIVE_CURRENCIES[job.source as SupportedChainId], (gas + fee).toString()),
    [job.source, gas, fee],
  )
  const usd = useUsdAmount(total).value
  return (
    <>
      <p>
        {chain.name} to {target.name} · Deliver to {job.owner}
      </p>
      {swap && (
        <p>
          Sell {formatUnits(swap.amount, 6)} of {swap.sell} on {chain.name}. After settlement, review a fresh bridge fee
          and sign separately. Your tokens remain in your wallet until then.
        </p>
      )}
      <p>
        {swap ? 'Minimum after swap' : 'You receive'} {formatUnits(BigInt(job.amount), 6)} {job.asset}
      </p>
      <p>
        Delivery fee {formatEther(base)} {symbol}.{' '}
        {job.drop !== '0' && (
          <>
            Requested destination gas {formatEther(BigInt(job.drop))} {target.nativeCurrency.symbol} adds{' '}
            {formatEther(fee - base)} {symbol}. Check your native balance separately after token delivery.
          </>
        )}
      </p>
      {approval && (
        <p>
          {approval.amount === 0n ? 'Reset allowance to zero' : 'Approve ' + formatUnits(approval.amount, 6)} for{' '}
          {approval.spender}. Review again after confirmation.
        </p>
      )}
      <p>
        {gas > 0n && (
          <>
            Estimated {approval ? 'approval' : 'source'} gas {formatEther(gas)} {symbol}.{' '}
          </>
        )}
        Estimated cost {formatEther(gas + fee)} {symbol}{' '}
        {usd ? '(about $' + usd.toSignificant(4) + ')' : '(USD unavailable)'}.{' '}
        {(approval || swap) && 'Later transaction gas is excluded.'} Arrival time unavailable.
      </p>
    </>
  )
}

function Actions({ route }: { route: TenetRoute }): ReactNode {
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
          <Terms quote={quote} />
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

function Recovery({ route }: Props): ReactNode {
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

export function TenetDetails({ route }: Props): ReactNode {
  const { pair, saved, storageError, busy } = route
  if (!saved && !route.active) return pair && route.blocked ? <p role="status">{route.blocked}</p> : null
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
function Resume({ route }: Props): ReactNode {
  const { saved, tracking, busy, canResume } = route
  const { status } = tracking
  useSettledQuote(route)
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
        <BridgeHashRecovery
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
      )}
    </>
  )
}
function useSettledQuote({ saved, canResume, tracking, load, busy, quote }: TenetRoute): void {
  const reviewed = useRef<string | undefined>(undefined)
  const uid = saved?.swap?.uid
  useEffect(() => {
    if (!uid || !canResume || !tracking.status?.amount || busy || quote || reviewed.current === uid) return
    reviewed.current = uid
    void load()
  }, [uid, canResume, tracking.status, load, busy, quote])
}

export function TenetRecovery({ route }: Props): ReactNode {
  return route.active ? null : <TenetDetails route={route} />
}
