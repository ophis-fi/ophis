import { type ReactNode, useState } from 'react'

import type { HistoryProps } from './BitcoinHistory.container'
import type { RefundTransfer } from './bitcoinRefund.service'

export function BridgeRecovery({ order, session, run }: Pick<HistoryProps, 'order' | 'session' | 'run'>): ReactNode {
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
      {order.terms.refundHash ? (
        <>
          <small role="status">
            {order.terms.refundConfirmed
              ? 'Refund transfer confirmed'
              : 'Refund awaiting confirmation. Do not send another transfer.'}
          </small>
          <code>{order.terms.refundHash}</code>
          {order.canRebroadcast && (
            <details>
              <summary>Transfer missing from the network?</summary>
              <p>This broadcasts the same signed transaction with the same hash and fee.</p>
              <button type="button" onClick={() => run(() => session.rebroadcastRefund(order.id))}>
                Rebroadcast signed refund
              </button>
            </details>
          )}
          {!order.terms.refundConfirmed && (
            <button type="button" onClick={() => run(() => session.checkRefund(order.id))}>
              Check refund transaction
            </button>
          )}
        </>
      ) : (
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
                    setTransfer(undefined)
                    await session.sendRefund(transfer)
                  })
                }
              >
                Send refund to funding wallet
              </button>
            </>
          )}
        </details>
      )}
    </>
  )
}
