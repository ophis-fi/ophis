import { useMemo, type ReactNode } from 'react'

import { NATIVE_CURRENCIES, USDC } from '@cowprotocol/common-const'
import { areAddressesEqual, type SupportedChainId } from '@cowprotocol/cow-sdk'
import { CurrencyAmount, Token } from '@cowprotocol/currency'

import { deployment, TENET_ASSETS, tenetNetwork } from 'entities/tenet'
import { formatEther, formatUnits, type Hex } from 'viem'

import { useUsdAmount } from 'modules/usdAmount'

import { TokenAmountDisplay } from 'common/pure/TokenAmountDisplay'

import { type Review } from './tenetWallet.service'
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

export function TenetTerms({ quote }: { quote: Review }): ReactNode {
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
      {quote.delegate && (
        <p>
          Your wallet on {target.name} delegates control to {quote.delegate}. Continue only if you trust this contract.
        </p>
      )}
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
