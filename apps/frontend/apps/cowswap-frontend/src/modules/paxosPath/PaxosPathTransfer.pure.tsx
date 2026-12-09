import { ReactNode } from 'react'

import { PAXOS_PATH_TERMS, paxosPathNetwork } from 'entities/paxosPath'

import { BridgeHashRecovery } from 'modules/cctp'

import { PAXOS_PATH_OWNER_ONLY, type PaxosPathQuote, type PaxosPathTransfer } from './paxosPath.service'
import { type PaxosPathStatus } from './paxosPathStatus.service'

const PAXOS_SUPPORT = 'https://support.paxos.com'
const PAXOS_STATUS = 'https://status.paxos.com'

interface PaxosPathQuoteDetailsProps {
  quote: PaxosPathQuote
  /** The delivery fee and the net amount, with their USD values. */
  amounts: ReactNode
  busy: boolean
  correctChain: boolean
  onSwitch(): void
  onBridge(): void
}

export function PaxosPathQuoteDetails(props: PaxosPathQuoteDetailsProps): ReactNode {
  const { quote, amounts, busy, correctChain, onSwitch, onBridge } = props
  const source = paxosPathNetwork(quote.source).chain.name
  return (
    <>
      {amounts}
      <p>
        No token approval is needed. Paxos sets its final fee when it signs the transfer, and delivery usually takes a
        few minutes. Network gas on {source} is paid separately.
      </p>
      <p>
        A confirmed burn cannot be reversed. If Paxos declines a transfer under its{' '}
        <a href={PAXOS_PATH_TERMS} target="_blank" rel="noopener noreferrer">
          terms
        </a>
        , the funds are not returned.
      </p>
      {!correctChain && <p>Switch your wallet to {source} to continue.</p>}
      <button type="button" disabled={busy} onClick={correctChain ? onBridge : onSwitch}>
        {correctChain ? `Bridge ${quote.asset}` : `Switch to ${source}`}
      </button>
    </>
  )
}

interface PaxosPathClaimDetailsProps {
  status: PaxosPathStatus | null
  busy: boolean
  canClaim: boolean
  claimPreparation?: { label: string; action(): void }
  destinationName: string
  onClaim(): void
  onResumeClaim(hash: string): void
}

function PaxosPathClaimHashRecovery({
  busy,
  onResumeClaim,
}: Pick<PaxosPathClaimDetailsProps, 'busy' | 'onResumeClaim'>): ReactNode {
  return (
    <>
      <p>
        If you already claimed, in this app or elsewhere, paste the confirmed destination transaction hash to follow it
        here.
      </p>
      <BridgeHashRecovery label="Destination transaction hash" busy={busy} onResume={onResumeClaim} />
    </>
  )
}

function PaxosPathClaimDetails(props: PaxosPathClaimDetailsProps): ReactNode {
  const { status, busy, canClaim, claimPreparation, destinationName, onClaim, onResumeClaim } = props
  if (!status || status.outcome) return null
  // Minted, not final yet: a claim sent elsewhere, once attached, settles the transfer sooner.
  if (!status.claim)
    return status.mintUnconfirmed ? <PaxosPathClaimHashRecovery busy={busy} onResumeClaim={onResumeClaim} /> : null
  const expiry = new Date(status.claim.expiresAt * 1000).toLocaleString()
  return (
    // Closed by default: Paxos is delivering, and a claim racing its delivery only wastes gas.
    <details open={!!status.claimUrgent || !!status.claimPending}>
      <summary>Delivery stalled? Claim it yourself</summary>
      <p>
        {status.claimUrgent
          ? `Paxos has not delivered yet and its authorization expires on ${expiry}. Claim now on ${destinationName}.`
          : `Paxos normally delivers by itself and deducts its fee. You can also claim the full amount on ${destinationName} with your wallet and pay the gas there. The authorization expires on ${expiry}.`}
      </p>
      {/* Never locked by an earlier attempt: the messenger mints a transfer once, so a repeat only costs gas. */}
      <button
        type="button"
        disabled={busy || (!canClaim && !claimPreparation)}
        onClick={claimPreparation?.action ?? onClaim}
      >
        {claimPreparation?.label ?? `Claim on ${destinationName}`}
      </button>
      {!canClaim && !claimPreparation && <p>Connect the recipient wallet on {destinationName} to claim.</p>}
      {status.claimPending && (
        <p>
          If your earlier claim is still pending in your wallet, speed it up there: a new claim would wait behind it.
        </p>
      )}
      <PaxosPathClaimHashRecovery busy={busy} onResumeClaim={onResumeClaim} />
    </details>
  )
}

interface PaxosPathTransactionLinkProps {
  explorer: string | undefined
  hash: string | undefined
  children: ReactNode
}

function PaxosPathTransactionLink({ explorer, hash, children }: PaxosPathTransactionLinkProps): ReactNode {
  if (!hash) return null
  return (
    <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}

interface PaxosPathSourceRecoveryProps {
  transfer: PaxosPathTransfer
  status: PaxosPathStatus | null
  sourceName: string
  busy: boolean
  onResume(hash: string): void
}

function PaxosPathSourceRecovery(props: PaxosPathSourceRecoveryProps): ReactNode {
  const { transfer, status, sourceName, busy, onResume } = props
  return (
    <>
      <p>
        {status?.outcome || status?.abandonable
          ? 'If your wallet shows a bridge transaction after all, paste its hash below instead of starting again.'
          : 'If your wallet did not return a hash, or you sped up the transaction, paste the confirmed source transaction hash below. Do not submit another bridge.'}
      </p>
      {!transfer.burnHash && (
        <p>
          Saved source nonce: {transfer.sourceNonce}. If your wallet never sent the bridge, paste the confirmed hash of
          the transaction it sent on {sourceName} with this nonce instead, such as a cancellation.
        </p>
      )}
      <BridgeHashRecovery label="Source transaction hash" busy={busy} onResume={onResume} />
      {status?.abandonable && !busy && (
        <p>
          Before you dismiss this transfer, open your wallet: reject any bridge request still waiting there, and check
          that its activity shows no pending bridge transaction. A bridge sent after you dismiss it is not followed
          here.
          {status.abandonable === 'stale' &&
            ' After 24 hours you can close this card. Save the source transaction link for Paxos Support. If the hash is missing, check the source wallet activity for it or keep the network, wallet address and saved nonce. A pending transfer can still go through.'}
        </p>
      )}
    </>
  )
}

function finishLabel(status: PaxosPathStatus): string {
  if (status.abandonable === 'stale') return 'I saved the recovery details. Dismiss this transfer'
  if (status.outcome === 'stopped') return 'I saved the receipt. Dismiss this transfer'
  return status.outcome ? 'Start another transfer' : 'My wallet shows no bridge request. Dismiss this transfer'
}

interface PaxosPathFinishProps {
  status: PaxosPathStatus | null
  busy: boolean
  owner: boolean
  onFinish(): void
}

// Without an outcome, only the wallet that started the transfer can show that nothing of it is left.
function PaxosPathFinish({ status, busy, owner, onFinish }: PaxosPathFinishProps): ReactNode {
  if (!status || !(status.outcome || (status.abandonable && !busy))) return null
  if (!status.outcome && !owner) return <p>{PAXOS_PATH_OWNER_ONLY}</p>
  return (
    <button type="button" disabled={busy} onClick={onFinish}>
      {finishLabel(status)}
    </button>
  )
}

interface PaxosPathTransferDetailsProps extends Omit<PaxosPathClaimDetailsProps, 'destinationName'> {
  transfer: PaxosPathTransfer
  /** The burned amount, with its USD value. */
  amount: ReactNode
  owner: boolean
  onResume(hash: string): void
  onFinish(): void
}

export function PaxosPathTransferDetails(props: PaxosPathTransferDetailsProps): ReactNode {
  const { transfer, amount, status, busy, owner, onResume, onFinish } = props
  const source = paxosPathNetwork(transfer.source).chain
  const destination = paxosPathNetwork(transfer.destination).chain
  const sourceExplorer = source.blockExplorers?.default.url
  const stale = status?.abandonable === 'stale'
  return (
    <>
      <h2>Your {transfer.asset} transfer</h2>
      <p>
        {source.name} → {destination.name}
      </p>
      <dl>
        <dt>Amount</dt>
        <dd>{amount}</dd>
      </dl>
      <p>Recipient: {transfer.owner}</p>
      <p role="status">{status?.text || 'Checking transfer status…'}</p>
      <PaxosPathTransactionLink explorer={sourceExplorer} hash={transfer.burnHash}>
        Source transaction
      </PaxosPathTransactionLink>
      {stale && !transfer.burnHash && sourceExplorer && (
        <a href={`${sourceExplorer}/address/${transfer.owner}`} target="_blank" rel="noopener noreferrer">
          Source wallet activity
        </a>
      )}
      {status?.receipt && <p>Paxos receipt: {status.receipt}</p>}
      {status?.sourceConfirmed && !status.outcome && (
        <p>
          Taking more than 10 minutes? Check{' '}
          <a href={PAXOS_STATUS} target="_blank" rel="noopener noreferrer">
            Paxos status
          </a>
          . A second transfer will not speed this one up.
        </p>
      )}
      {!status?.sourceConfirmed && (
        <PaxosPathSourceRecovery
          transfer={transfer}
          status={status}
          sourceName={source.name}
          busy={busy}
          onResume={onResume}
        />
      )}
      <PaxosPathTransactionLink explorer={destination.blockExplorers?.default.url} hash={status?.mintHash}>
        Destination transaction
      </PaxosPathTransactionLink>
      <PaxosPathClaimDetails {...props} destinationName={destination.name} />
      {(status?.outcome === 'stopped' || stale) && (
        <a href={PAXOS_SUPPORT} target="_blank" rel="noopener noreferrer">
          Paxos Support
        </a>
      )}
      <PaxosPathFinish status={status} busy={busy} owner={owner} onFinish={onFinish} />
    </>
  )
}
