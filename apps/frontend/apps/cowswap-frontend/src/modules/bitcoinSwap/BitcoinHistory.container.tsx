import { type ReactNode, useState } from 'react'

import { isBitcoinAddress } from '@cowprotocol/common-utils'
import { useWalletInfo } from '@cowprotocol/wallet'
import { useWalletChainId } from '@cowprotocol/wallet-provider'

import { useToggleWalletModal } from 'legacy/state/application/hooks'

import { useBridgeWallet } from 'modules/cctp'

import { displayAmount, routeBridge } from './bitcoinRates.service'

import type { BitcoinAction } from './bitcoinOrders.service'
import type { RefundTransfer } from './bitcoinRefund.service'
import type { OrderView, Session } from './bitcoinSession.service'

const labels: Record<BitcoinAction, string> = {
  claim: 'Claim payout',
  fund: 'Approve and fund',
  refund_collaborative: 'Request early refund',
  refund_unilateral: 'Refund after timeout',
  recover_cctp_claim: 'Recover CCTP transfer',
}

interface Props {
  session: Session
  order: OrderView
  saved: boolean
  run(fn: () => Promise<void>): void
  close(): void
}

export function BitcoinHistory({ session, order, saved, run, close }: Props): ReactNode {
  const { route, terms, id, deposit, deadline } = order
  const { coin, rail, sellBtc } = route
  const bridge = routeBridge(route)
  const amount = displayAmount(order.debit, sellBtc, coin)
  const invoice = sellBtc && rail === 'Lightning'
  return (
    <article>
      <strong>
        Satora · {rail} · {coin.name} {bridge && '· ' + bridge}
      </strong>
      <small>Order {id}</small>
      <p>
        Send {amount}
        <br />
        Expected payout {displayAmount(order.credit, !sellBtc, coin)}
      </p>
      <small>Swap fee {order.fee} sats. Final payout may vary with conversion and claim costs.</small>
      <small>
        Recipient
        <br />
        <code>{terms.recipient}</code>
      </small>
      {terms.owner && (
        <small>
          Funding wallet
          <br />
          <code>{terms.owner}</code>
        </small>
      )}
      {order.claimBefore && <small>Claim before {new Date(order.claimBefore * 1000).toLocaleString()}</small>}
      {deadline && (
        <small>
          {invoice ? 'Invoice expires' : 'Refund lock ends'} {new Date(deadline * 1000).toLocaleString()}
        </small>
      )}
      <strong role="status">{order.status}</strong>
      {terms.submitted && (
        <small>Payment submitted. Do not send again. {terms.submitted !== 'sent' && terms.submitted}</small>
      )}
      {!terms.backupSaved && !session.restored && order.status !== 'expired' && (
        <>
          <small>Save a new backup for this order before paying. Check the amounts and recipient above.</small>
          <button type="button" disabled={!saved} onClick={() => run(() => session.mark(id, false))}>
            I saved the backup and reviewed the order
          </button>
        </>
      )}
      {deposit && (
        <>
          <p>
            Pay exactly {amount} once using your {rail} wallet.{' '}
            {invoice
              ? 'If payment fails, check your wallet for release of the hold.'
              : 'Allow time for confirmation. Never send after expiry.'}
          </p>
          <code>{deposit}</code>
          <button type="button" onClick={() => run(() => navigator.clipboard.writeText(deposit))}>
            Copy {invoice ? 'invoice' : 'deposit address'}
          </button>
          <button type="button" onClick={() => run(() => session.mark(id, true))}>
            I sent the payment
          </button>
        </>
      )}
      {terms.depositor && <BridgeRecovery session={session} order={order} run={run} />}
      <OrderActions session={session} order={order} close={close} run={run} />
    </article>
  )
}

function OrderActions({ session, order, run, close }: Omit<Props, 'saved'>): ReactNode {
  const { account } = useWalletInfo()
  const chain = useWalletChainId()
  const wallet = useBridgeWallet()
  const connect = useToggleWalletModal()
  const [refund, setRefund] = useState('')
  const { route, terms, id } = order
  const { coin, rail, sellBtc } = route
  const bitcoinRefund = sellBtc && rail === 'Bitcoin' && order.actions.includes('refund_unilateral')
  const amount = displayAmount(order.debit, sellBtc, coin)
  return (
    <>
      {bitcoinRefund && (
        <label>
          Refund to your Bitcoin address
          <input
            placeholder="bc1…"
            value={refund}
            autoComplete="off"
            onChange={(e) => setRefund(e.target.value.trim())}
          />
        </label>
      )}
      {order.actions.map((action) => {
        const evm = !sellBtc && action !== 'claim' && (!terms.depositor || action === 'fund')
        const network = Number(coin.chain)
        if (evm && !account)
          return (
            <button
              type="button"
              key={action}
              onClick={() => {
                close()
                connect()
              }}
            >
              Connect funding wallet
            </button>
          )
        if (evm && account?.toLowerCase() !== terms.owner?.toLowerCase())
          return <small key={action}>Reconnect the funding wallet.</small>
        if (evm && chain !== network)
          return (
            <button
              type="button"
              key={action}
              disabled={!wallet}
              onClick={() => wallet && run(() => wallet.switchChain({ id: network }))}
            >
              Switch to {coin.name}
            </button>
          )
        return (
          <button
            type="button"
            key={action}
            data-primary
            disabled={
              (evm && !wallet) || (action === 'refund_unilateral' && bitcoinRefund && !isBitcoinAddress(refund))
            }
            onClick={() => run(() => session.act(id, action, wallet, refund))}
          >
            {action === 'fund' ? (order.resume ? 'Resume CCTP funding' : labels.fund + ' ' + amount) : labels[action]}
          </button>
        )
      })}
    </>
  )
}

function BridgeRecovery({ order, session, run }: Pick<Props, 'order' | 'session' | 'run'>): ReactNode {
  const [hash, setHash] = useState(order.burn ?? '')
  const [transfer, setTransfer] = useState<RefundTransfer>()
  return (
    <>
      <small>
        The CCTP deposit settles through this order’s Arbitrum account. Save an updated backup after sending. Timeout
        refunds may be in a BTC token. Transferring a refund requires ETH on Arbitrum.
      </small>
      <code>{order.terms.depositor}</code>
      {order.canRecover && (
        <details>
          <summary>Recover an unsettled USDC burn</summary>
          <p>This sends the USDC to the original funding address on Arbitrum and ends the bridge attempt.</p>
          {!order.burn && (
            <label>
              Source transaction hash
              <input value={hash} onChange={(e) => setHash(e.target.value.trim())} />
            </label>
          )}
          <button
            type="button"
            disabled={!/^0x[0-9a-f]{64}$/i.test(order.burn ?? hash)}
            onClick={() => run(() => session.act(order.id, 'recover_cctp_claim', undefined, order.burn ?? hash))}
          >
            Recover USDC on Arbitrum
          </button>
        </details>
      )}
      <details>
        <summary>Transfer a settled refund</summary>
        <button
          type="button"
          onClick={() =>
            run(async () => {
              setTransfer(undefined)
              setTransfer(await session.inspectRefund(order.id))
            })
          }
        >
          Check Arbitrum refund
        </button>
        {transfer && (
          <>
            <p>
              {transfer.label} · token <code>{transfer.token}</code>
            </p>
            <p>
              The swap account needs up to {transfer.fee} ETH for gas. Its recovery key will sign this transfer to{' '}
              <code>{transfer.to}</code>.
            </p>
            <button
              type="button"
              onClick={() =>
                run(async () => {
                  await session.sendRefund(transfer)
                  setTransfer(undefined)
                })
              }
            >
              Send refund to funding wallet
            </button>
          </>
        )}
      </details>
    </>
  )
}
