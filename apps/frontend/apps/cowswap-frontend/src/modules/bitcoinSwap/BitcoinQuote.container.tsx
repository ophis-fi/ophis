import { type ReactNode } from 'react'

import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { useBridgeWallet } from 'modules/cctp'

import { displayAmount, type BitcoinEstimate } from './bitcoinRates.service'

import type { Session } from './bitcoinSession.service'

export interface Review {
  estimate?: BitcoinEstimate
  destination: string
}

interface Props extends Review {
  close(): void
  session?: Session
  run(fn: () => Promise<void>): void
  created(): void
}

export function BitcoinQuote(props: Props): ReactNode {
  const { estimate, destination } = props
  if (!estimate) return <p role="status">Waiting for a fresh quote. If unavailable, close and check the route.</p>
  const {
    route: { coin, sellBtc, rail },
    quote,
  } = estimate
  return (
    <>
      <strong>
        {rail} · {coin.name} via Satora
      </strong>
      <section>
        <span>Pay {displayAmount(quote.net_source_amount, sellBtc, coin)}</span>
        <strong>Estimated payout {displayAmount(quote.net_target_amount, !sellBtc, coin)}</strong>
        <small>
          Protocol {quote.protocol_fee} sats · Network {quote.network_fee + quote.gasless_network_fee} sats
          {!!quote.bridge_fee && ' · Bridge ' + displayAmount(String(quote.bridge_fee), false, coin)}. Wallet gas and
          final claim costs may apply.
        </small>
        <small>Recipient</small>
        <code>{destination}</code>
      </section>
      <CreateOrder {...props} estimate={estimate} />
    </>
  )
}

function CreateOrder({
  session,
  run,
  created,
  close,
  estimate,
  destination,
}: Props & { estimate: BitcoinEstimate }): ReactNode {
  const { sellBtc, coin } = estimate.route
  const { account } = useWalletInfo()
  const chain = useWalletChainId()
  const wallet = useBridgeWallet()
  const connect = useToggleWalletModal()
  return !sellBtc && !account ? (
    <button
      type="button"
      onClick={() => {
        close()
        connect()
      }}
    >
      Connect wallet
    </button>
  ) : !sellBtc && Number(coin.chain) !== chain ? (
    <button
      type="button"
      disabled={!wallet}
      onClick={() => wallet && run(() => wallet.switchChain({ id: Number(coin.chain) }))}
    >
      Switch to {coin.name}
    </button>
  ) : session && !session.restored ? (
    <>
      <small>
        Creating an order shares your destination with Satora. Review the final amounts before funding. Stay here to
        claim or return to recovery before the deadline.
      </small>
      <button
        data-primary
        type="button"
        onClick={() =>
          run(async () => {
            await session.create(estimate, destination, account ?? undefined, wallet)
            created()
          })
        }
      >
        Create order for review
      </button>
    </>
  ) : (
    <small>
      {session ? 'Imported backups support recovery only.' : 'Unlock your swap keys below to create an order.'}
    </small>
  )
}
