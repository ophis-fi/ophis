import { ReactNode } from 'react'

import { PAXOS_PATH_DECIMALS, PAXOS_PATH_TERMS, paxosPathNetwork } from 'entities/paxosPath'
import { formatUnits } from 'viem'

import { BridgeHashRecovery } from 'modules/cctp'

import { type PaxosPathQuote, type PaxosPathTransfer } from './paxosPath.service'
import { type PaxosPathStatus } from './paxosPathStatus.service'

const PAXOS_SUPPORT = 'https://support.paxos.com'
const PAXOS_STATUS = 'https://status.paxos.com'

function amountText(amount: bigint, asset: string): string {
  return `${formatUnits(amount, PAXOS_PATH_DECIMALS)} ${asset}`
}

interface PaxosPathQuoteDetailsProps {
  quote: PaxosPathQuote
  busy: boolean
  correctChain: boolean
  onSwitch(): void
  onBridge(): void
}

export function PaxosPathQuoteDetails(props: PaxosPathQuoteDetailsProps): ReactNode {
  const { quote, busy, correctChain, onSwitch, onBridge } = props
  const source = paxosPathNetwork(quote.source).chain.name
  return (
    <>
      <dl>
        <dt>Paxos delivery fee</dt>
        <dd>{amountText(BigInt(quote.fee), quote.asset)}</dd>
        <dt>You receive about</dt>
        <dd>{amountText(BigInt(quote.amount) - BigInt(quote.fee), quote.asset)}</dd>
      </dl>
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
  claimNonce?: number
  onClaim(): void
  onResumeClaim(hash: string): void
}

function PaxosPathClaimDetails(props: PaxosPathClaimDetailsProps): ReactNode {
  const { status, busy, canClaim, claimPreparation, destinationName, claimNonce, onClaim, onResumeClaim } = props
  if (!status?.claim || status.outcome) return null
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
      <button
        type="button"
        // Near expiry an earlier attempt never blocks the claim: a mint is safe to retry.
        disabled={busy || (!canClaim && !claimPreparation) || (!!status.claimPending && !status.claimUrgent)}
        onClick={claimPreparation?.action ?? onClaim}
      >
        {claimPreparation?.label ?? `Claim on ${destinationName}`}
      </button>
      {!canClaim && !claimPreparation && <p>Connect the recipient wallet on {destinationName} to claim.</p>}
      {status.claimUrgent && status.claimPending && (
        <p>If an earlier claim is still pending in your wallet, speed it up there: a new claim would wait behind it.</p>
      )}
      <p>
        If you already claimed, sped up or cancelled a claim, paste the confirmed destination transaction hash to
        recover it.
      </p>
      {status.claimPending && claimNonce !== undefined && (
        <p>
          Saved claim nonce: {claimNonce}. If your wallet never sent the claim, paste the confirmed hash of the
          transaction it sent on {destinationName} with this nonce instead.
        </p>
      )}
      <BridgeHashRecovery label="Destination transaction hash" busy={busy} onResume={onResumeClaim} />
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
  sourceName: string
  busy: boolean
  onResume(hash: string): void
}

function PaxosPathSourceRecovery({ transfer, sourceName, busy, onResume }: PaxosPathSourceRecoveryProps): ReactNode {
  return (
    <>
      <p>
        If your wallet did not return a hash, or you sped up the transaction, paste the confirmed source transaction
        hash below. Do not submit another bridge.
      </p>
      {!transfer.burnHash && (
        <p>
          Saved source nonce: {transfer.sourceNonce}. If your wallet never sent the bridge, paste the confirmed hash of
          the transaction it sent on {sourceName} with this nonce instead, such as a cancellation.
        </p>
      )}
      <BridgeHashRecovery label="Source transaction hash" busy={busy} onResume={onResume} />
    </>
  )
}

interface PaxosPathTransferDetailsProps extends Omit<PaxosPathClaimDetailsProps, 'destinationName' | 'claimNonce'> {
  transfer: PaxosPathTransfer
  onResume(hash: string): void
  onFinish(): void
}

export function PaxosPathTransferDetails(props: PaxosPathTransferDetailsProps): ReactNode {
  const { transfer, status, busy, onResume, onFinish } = props
  const source = paxosPathNetwork(transfer.source).chain
  const destination = paxosPathNetwork(transfer.destination).chain
  return (
    <>
      <h2>Your {transfer.asset} transfer</h2>
      <p>
        {amountText(BigInt(transfer.amount), transfer.asset)} · {source.name} → {destination.name}
      </p>
      <p>Recipient: {transfer.owner}</p>
      <p role="status">{status?.text || 'Checking transfer status…'}</p>
      <PaxosPathTransactionLink explorer={source.blockExplorers?.default.url} hash={transfer.burnHash}>
        Source transaction
      </PaxosPathTransactionLink>
      {status?.receipt && <p>Paxos receipt: {status.receipt}</p>}
      {!status?.outcome && (
        <p>
          Taking more than 10 minutes? Check{' '}
          <a href={PAXOS_STATUS} target="_blank" rel="noopener noreferrer">
            Paxos status
          </a>
          . A second transfer will not speed this one up.
        </p>
      )}
      {!status?.sourceConfirmed && !status?.outcome && (
        <PaxosPathSourceRecovery transfer={transfer} sourceName={source.name} busy={busy} onResume={onResume} />
      )}
      <PaxosPathTransactionLink explorer={destination.blockExplorers?.default.url} hash={status?.mintHash}>
        Destination transaction
      </PaxosPathTransactionLink>
      <PaxosPathClaimDetails {...props} destinationName={destination.name} claimNonce={transfer.claimNonce} />
      {status?.outcome === 'stopped' && (
        <a href={PAXOS_SUPPORT} target="_blank" rel="noopener noreferrer">
          Paxos Support
        </a>
      )}
      {status?.outcome && (
        <button type="button" disabled={busy} onClick={onFinish}>
          {status.outcome === 'stopped' ? 'I saved the receipt. Dismiss this transfer' : 'Start another transfer'}
        </button>
      )}
    </>
  )
}
