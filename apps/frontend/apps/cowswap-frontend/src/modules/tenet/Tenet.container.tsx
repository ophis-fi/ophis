import { useEffect, useMemo, useRef, type ReactNode } from 'react'

import { NATIVE_CURRENCIES, USDC } from '@cowprotocol/common-const'
import { areAddressesEqual, type SupportedChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { deployment, TENET_ASSETS, tenetNetwork } from 'entities/tenet'
import { formatEther, formatUnits, type Hex } from 'viem'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { BridgeCard, BridgeHashRecovery } from 'modules/cctp'
import { useUsdAmount } from 'modules/usdAmount'

import { TokenAmountDisplay } from 'common/pure/TokenAmountDisplay'

import { type Review } from './tenetWallet.service'
import { type TenetRoute } from './useTenetRoute'

type TenetRouteProps = { route: TenetRoute }

interface TenetAmountProps {
  chainId: number
  address: Hex
  units: string
}

function TenetAmount({ chainId, address, units }: TenetAmountProps): ReactNode {
  const amount = useMemo(() => {
    const network = tenetNetwork(chainId)
    const asset = TENET_ASSETS.find((name) => areAddressesEqual(network[name]?.token, address))
    const usdc = USDC[chainId as SupportedChainId]
    const symbol = asset
      ? chainId === 1 && asset !== 'USAT'
        ? asset.slice(0, -1)
        : asset
      : usdc && areAddressesEqual(usdc.address, address)
        ? usdc.symbol
        : undefined
    return CurrencyAmount.fromRawAmount(new Token(chainId, address, 6, symbol), units)
  }, [chainId, address, units])
  const usdValue = useUsdAmount(amount).value
  return (
    <>
      <TokenAmountDisplay currencyAmount={amount} usdValue={usdValue} displaySymbol hideTokenIcon />
      <small>
        Exact amount {amount.toExact()} {amount.currency.symbol} · {address}
      </small>
    </>
  )
}

function Terms({ quote }: { quote: Review }): ReactNode {
  const { job, swap, approval, fee, base, gas } = quote
  const { chain } = tenetNetwork(job.source)
  const destination = tenetNetwork(job.destination)
  const target = destination.chain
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
      <dl>
        {swap && (
          <>
            <dt>Sell on {chain.name}</dt>
            <dd>
              <TenetAmount chainId={job.source} address={swap.sell} units={swap.amount.toString()} />
            </dd>
          </>
        )}
        <dt>
          {swap ? 'Minimum after swap and bridge' : 'You receive'} on {target.name}
        </dt>
        <dd>
          <TenetAmount
            chainId={job.destination}
            address={deployment(destination, job.asset).token}
            units={job.amount}
          />
        </dd>
      </dl>
      {swap && (
        <p>
          After settlement, review a fresh bridge fee and sign separately. Your tokens remain in your wallet until then.
        </p>
      )}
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
export function TenetRecovery({ route }: TenetRouteProps): ReactNode {
  return route.active ? null : <TenetDetails route={route} />
}
