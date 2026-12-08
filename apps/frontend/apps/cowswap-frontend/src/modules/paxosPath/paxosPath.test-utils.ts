import { paxosPathNetwork } from 'entities/paxosPath'
import { TransactionNotFoundError, TransactionReceiptNotFoundError, type Address, type Hex } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { type PaxosPathTransfer } from './paxosPath.service'
import { resetPaxosPathKept, type PaxosPathClaim } from './paxosPathAttestation.service'

// A public Paxos PATH transfer, read from chain and from api.paxos.com: 3.98 USDG, Arbitrum One to Robinhood Chain.
export const owner = live.owner as Address
export const burnHash = live.burnHash as Hex
export const claimHash: Hex = `0x${'cd'.repeat(32)}`
export const savedTransfer: PaxosPathTransfer = {
  asset: 'USDG',
  source: live.source,
  destination: live.destination,
  owner,
  amount: live.amount,
  fee: '20000',
  quotedAt: 1000,
  sourceNonce: live.sourceNonce,
  burnHash,
}

const recorded = { receipt: live.receipt, source_tx_hash: live.burnHash, witness_payload: live.witnessPayload }
export const pendingAttestation = { ...recorded, status: 'PENDING' }
export const completedAttestation = {
  ...recorded,
  status: 'COMPLETED',
  witness_signature: live.witnessSignature,
  destination_tx_hash: live.mintHash,
  minted_amount: live.mintedAmount,
}
// The live transfer was delivered by Paxos, so its authorization is no longer served.
// The authorizer signature here only has the right shape: no contract would accept it.
export function signedAttestation(expiresAt = '2030-01-01T00:00:00Z'): Record<string, unknown> {
  return {
    ...recorded,
    status: 'SIGNED',
    witness_signature: live.witnessSignature,
    authorization: {
      mint_amount: '3.98',
      expires_at: expiresAt,
      authorizer_signature: `0x${'11'.repeat(64)}1b`,
    },
  }
}

/** What a claim of that transfer is built from. */
export const savedClaim: PaxosPathClaim = {
  payload: live.witnessPayload as Hex,
  witnessSignature: live.witnessSignature as Hex,
  attestorSignature: `0x${'11'.repeat(64)}1b`,
  mintAmount: 3_980_000n,
  expiresAt: 1_800_003_600,
  nonce: live.nonce as Hex,
}

export const chain = {
  receipts: new Map<string, object>(),
  transactions: new Map<string, object>(),
  finalized: 200n,
  canonicalHash: '0xb1',
  minted: false,
  /** The same read at the finalized block. 'unavailable': the endpoint keeps no state that far back. */
  mintedFinal: false as boolean | 'unavailable',
  mintsPaused: false,
  timestamp: 1_800_000_000n,
  /** The finalized block's clock: ten minutes behind the latest. */
  finalizedTimestamp: 1_799_999_400n,
  // The owner's transaction counts, on either network: one transaction since the bridge was requested.
  mined: live.sourceNonce + 1,
  pending: live.sourceNonce + 1,
}

export function minedReceipt(overrides: object = {}): object {
  return { status: 'success', blockNumber: 100n, blockHash: '0xb1', logs: [], ...overrides }
}

export function burnTransaction(overrides: object = {}): object {
  return {
    from: owner,
    to: paxosPathNetwork(live.source).messenger,
    nonce: live.sourceNonce,
    value: 0n,
    input: live.burnInput,
    ...overrides,
  }
}

/** Puts the live burn on the fake source chain, confirmed and final. */
export function resetPaxosPathChain(): void {
  resetPaxosPathKept()
  chain.receipts.clear()
  chain.transactions.clear()
  Object.assign(chain, { finalized: 200n, canonicalHash: '0xb1', minted: false, mintedFinal: false })
  Object.assign(chain, { mintsPaused: false, timestamp: 1_800_000_000n, finalizedTimestamp: 1_799_999_400n })
  chain.mined = chain.pending = live.sourceNonce + 1
  chain.receipts.set(burnHash, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(burnHash, burnTransaction())
}

/** Stands in for viem's public client on every network. */
export function fakePaxosPathClient(): object {
  return {
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const receipt = chain.receipts.get(hash)
      if (!receipt) throw new TransactionReceiptNotFoundError({ hash })
      return receipt
    },
    getTransaction: async ({ hash }: { hash: Hex }) => {
      const transaction = chain.transactions.get(hash)
      if (!transaction) throw new TransactionNotFoundError({ hash })
      return transaction
    },
    getTransactionCount: async ({ blockTag }: { blockTag: string }) =>
      blockTag === 'pending' ? chain.pending : chain.mined,
    getBlock: async (args: { blockTag?: string } = {}) =>
      args.blockTag === 'finalized'
        ? { number: chain.finalized, timestamp: chain.finalizedTimestamp }
        : { number: chain.finalized + 50n, hash: chain.canonicalHash, timestamp: chain.timestamp },
    readContract: async ({ functionName, blockTag }: { functionName: string; blockTag?: string }) => {
      if (functionName === 'mintsPaused') return chain.mintsPaused
      if (blockTag !== 'finalized') return chain.minted
      if (chain.mintedFinal === 'unavailable') throw new Error('historical state is not available')
      return chain.mintedFinal
    },
  }
}

/** An authorization expiry, that many seconds after the fake chain's clock. */
export function expiryIn(seconds: number): string {
  return new Date((Number(chain.timestamp) + seconds) * 1000).toISOString()
}

export function paxosApiResponse(body: unknown, status = 200): object {
  return { ok: status === 200, status, json: async () => body }
}
