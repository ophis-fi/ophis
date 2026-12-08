import { paxosPathNetwork } from 'entities/paxosPath'
import { createPublicClient } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import {
  chain,
  claimHash,
  completedAttestation,
  expiryIn,
  fakePaxosPathClient,
  minedReceipt,
  paxosApiResponse,
  pendingAttestation,
  resetPaxosPathChain,
  savedTransfer as transfer,
  signedAttestation,
} from './paxosPath.test-utils'
import { forgetPaxosPathKept, resetPaxosPathKept } from './paxosPathAttestation.service'
import { getPaxosPathStatus } from './paxosPathStatus.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))

// When a transfer counts as delivered: the destination chain decides, at a block that will not change.
const api = jest.fn()
const paxosSays = (body: unknown, status = 200): unknown => api.mockResolvedValue(paxosApiResponse(body, status))
// A claim of this transfer, mined: it went to the destination messenger.
const claimed = (status = 'success'): object =>
  minedReceipt({ status, to: paxosPathNetwork(transfer.destination).messenger })

beforeEach(() => {
  localStorage.clear()
  resetPaxosPathChain()
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  api.mockReset()
  globalThis.fetch = api
  paxosSays(null, 404)
})

it('lets a delivered transfer finish when Paxos stays on another status', async () => {
  // A claim that landed just before expiry: the destination chain, not the API, says what arrived.
  paxosSays({ receipt: live.receipt, status: 'EXPIRED' })
  chain.minted = true
  chain.receipts.set(claimHash, claimed())
  const sent = { ...transfer, mintHash: claimHash }
  const delivered = await getPaxosPathStatus(sent)
  expect(delivered).toMatchObject({ text: 'Tokens delivered. Waiting for final confirmation.', mintHash: claimHash })
  expect(delivered.outcome).toBeUndefined()
  // Paxos will not move EXPIRED to COMPLETED: the finalized block confirms the mint instead.
  chain.mintedFinal = true
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ outcome: 'completed', sourceConfirmed: true })
  // An endpoint without state that far back confirms nothing by itself...
  chain.mintedFinal = 'unavailable'
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  // ...but this wallet's own claim, successful in a finalized block, does.
  expect((await getPaxosPathStatus(sent)).outcome).toBe('completed')
  chain.finalized = 99n
  expect((await getPaxosPathStatus(sent)).outcome).toBeUndefined()
  // A claim that lost the race reverted: neither the proof nor the link.
  chain.finalized = 200n
  chain.receipts.set(claimHash, claimed('reverted'))
  const lost = await getPaxosPathStatus(sent)
  expect([lost.outcome, lost.mintHash]).toEqual([undefined, undefined])
  // While Paxos is still delivering, the same endpoint leaves the last word to Paxos.
  paxosSays(signedAttestation())
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.mintedFinal = true
  expect((await getPaxosPathStatus(transfer)).outcome).toBe('completed')
})

it('completes a transfer delivered while this browser was away, whatever Paxos answers then', async () => {
  chain.minted = chain.mintedFinal = true
  const answers: [unknown, number][] = [
    [null, 404],
    [{}, 200],
    [pendingAttestation, 200],
    [{}, 503],
  ]
  for (const [body, status] of answers) {
    paxosSays(body, status)
    expect(await getPaxosPathStatus(transfer)).toMatchObject({ outcome: 'completed', receipt: live.receipt })
  }
  // Only once the destination's finalized block shows it.
  chain.mintedFinal = 'unavailable'
  expect(await getPaxosPathStatus(transfer)).toEqual({
    sourceConfirmed: true,
    receipt: live.receipt,
    paxosUnavailable: true,
    text: expect.stringContaining('no usable answer'),
  })
  paxosSays(pendingAttestation)
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
})

it('tracks a self-claim and tells a reverted claim from one this RPC has not caught up with', async () => {
  paxosSays(signedAttestation())
  const ready = await getPaxosPathStatus(transfer)
  expect(ready.claimPending).toBeUndefined()
  const sent = { ...transfer, mintHash: claimHash }
  expect(await getPaxosPathStatus(sent)).toMatchObject({ claimPending: true, mintHash: claimHash, claim: ready.claim })
  // Unreadable right now, the earlier claim is unknown, not failed. The burn is final and kept,
  // so only the claim lookup fails here.
  const lookupDown = {
    ...fakePaxosPathClient(),
    getTransactionReceipt: jest.fn().mockRejectedValue(new Error('RPC down')),
  }
  jest.mocked(createPublicClient).mockImplementation((() => lookupDown) as never)
  expect(await getPaxosPathStatus(sent)).toMatchObject({ claimPending: true, claim: ready.claim })
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  // Mined on a backend ahead of the one that just read the nonce.
  chain.receipts.set(claimHash, minedReceipt())
  expect(await getPaxosPathStatus(sent)).toMatchObject({
    claimPending: true,
    text: 'Waiting for destination confirmation',
  })
  chain.receipts.set(claimHash, minedReceipt({ status: 'reverted' }))
  const reverted = await getPaxosPathStatus(sent)
  expect(reverted.claimPending).toBeUndefined()
  expect(reverted.claim).toBeDefined()
  expect(reverted.text).toContain('claim again')
  // Paxos delivered while the claim reverted: the failed claim is not shown as the delivery.
  chain.minted = true
  const delivered = await getPaxosPathStatus(sent)
  expect(delivered.claim).toBeUndefined()
  expect(delivered.mintHash).toBeUndefined()
})

it("settles the user's own claim on finality alone, whatever Paxos reported before", async () => {
  // Paxos reported a delivery the chain did not show, and the user claimed near the expiry.
  paxosSays(signedAttestation(expiryIn(10 * 60)))
  await getPaxosPathStatus(transfer)
  paxosSays(completedAttestation)
  const sent = { ...transfer, mintHash: claimHash }
  chain.receipts.set(claimHash, claimed())
  chain.minted = true
  expect(await getPaxosPathStatus(sent)).toMatchObject({ mintUnconfirmed: true, mintHash: claimHash })
  chain.mintedFinal = true
  expect(await getPaxosPathStatus(sent)).toMatchObject({ outcome: 'completed', mintHash: claimHash })
})

it("waits for finality when the user's own claim may be the mint, whatever Paxos reports", async () => {
  paxosSays(signedAttestation())
  await getPaxosPathStatus(transfer)
  // The claim was sped up in the wallet: the saved hash gets no receipt, and the replacement may
  // be what spent the nonce. Paxos then reporting its own delivery is no evidence.
  paxosSays(completedAttestation)
  const sped = { ...transfer, mintHash: claimHash }
  chain.minted = true
  expect(await getPaxosPathStatus(sped)).toMatchObject({ mintUnconfirmed: true })
  chain.mintedFinal = true
  expect((await getPaxosPathStatus(sped)).outcome).toBe('completed')
  // So is a claim requested from the wallet whose hash never came back.
  chain.mintedFinal = false
  const requested = { ...transfer, claimRequested: true as const }
  expect(await getPaxosPathStatus(requested)).toMatchObject({ mintUnconfirmed: true })
  // A claim known to have reverted lost the race to Paxos: its report then stands.
  chain.receipts.set(claimHash, claimed('reverted'))
  expect((await getPaxosPathStatus(sped)).outcome).toBe('completed')
})

it('settles a mint the endpoint cannot show as final once a finalized block is past the expiry', async () => {
  paxosSays(signedAttestation(expiryIn(60)))
  await getPaxosPathStatus(transfer)
  paxosSays({ receipt: live.receipt, status: 'EXPIRED' })
  chain.minted = true
  chain.mintedFinal = 'unavailable'
  // The claim was sped up in the wallet: the saved hash never gets a receipt, and proves nothing.
  const sped = { ...transfer, mintHash: claimHash }
  expect((await getPaxosPathStatus(sped)).outcome).toBeUndefined()
  // Nothing mints after the expiry: a finalized block past it holds any mint the latest one shows.
  chain.finalizedTimestamp = chain.timestamp + 61n
  expect((await getPaxosPathStatus(sped)).outcome).toBe('completed')
})

it('keeps the authorization for this page when browser storage refuses it or drops it', async () => {
  // Full, storage throws. Revoked, it drops the write without a word.
  const failures = [
    (): void => {
      throw new Error('QuotaExceededError')
    },
    (): void => undefined,
  ]
  for (const failure of failures) {
    localStorage.clear()
    resetPaxosPathKept()
    const refuse = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(failure)
    paxosSays(signedAttestation())
    expect((await getPaxosPathStatus(transfer)).claim).toBeDefined()
    expect(localStorage.length).toBe(0)
    // Paxos out of reach: the copy kept for this page still makes the claim, until a reload.
    paxosSays({}, 503)
    expect((await getPaxosPathStatus(transfer)).claim).toBeDefined()
    refuse.mockRestore()
    forgetPaxosPathKept(transfer)
    expect((await getPaxosPathStatus(transfer)).claim).toBeUndefined()
  }
})
