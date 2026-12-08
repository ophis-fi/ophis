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
import { getPaxosPathStatus } from './paxosPathStatus.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))

const api = jest.fn()
const paxosSays = (body: unknown, status = 200): unknown => api.mockResolvedValue(paxosApiResponse(body, status))
const authorizationKey = `paxosPathAuthorization:v0:${live.receipt}`

beforeEach(() => {
  localStorage.clear()
  resetPaxosPathChain()
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  api.mockReset()
  globalThis.fetch = api
  paxosSays(null, 404)
})

it('follows a live burn to delivery and needs both Paxos and the destination chain to call it complete', async () => {
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ sourceConfirmed: true, receipt: live.receipt })
  expect(api.mock.calls[0]?.[0]).toBe(`https://api.paxos.com/v2/cross-chain/attestations/${live.receipt}`)
  // Paxos: treat 404 and {} as "not visible yet".
  paxosSays({})
  expect((await getPaxosPathStatus(transfer)).text).toContain('Waiting for Paxos to record it')
  paxosSays(pendingAttestation)
  expect((await getPaxosPathStatus(transfer)).text).toContain('Waiting for its attestation')
  paxosSays(signedAttestation())
  const signed = await getPaxosPathStatus(transfer)
  expect(signed.outcome).toBeUndefined()
  expect(signed.claim).toEqual({
    payload: live.witnessPayload,
    witnessSignature: live.witnessSignature,
    attestorSignature: `0x${'11'.repeat(64)}1b`,
    mintAmount: 3_980_000n,
    expiresAt: 1_893_456_000,
    nonce: live.nonce,
  })
  chain.minted = true
  const delivered = await getPaxosPathStatus(transfer)
  expect(delivered).toMatchObject({ text: 'Tokens delivered. Waiting for final confirmation.' })
  expect(delivered.outcome).toBeUndefined()
  expect(delivered.claim).toBeUndefined()
  chain.minted = false
  paxosSays(completedAttestation)
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.minted = true
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ outcome: 'completed', mintHash: live.mintHash })
})

it('never acts on a Paxos answer that is not bound to this wallet burn', async () => {
  const signed = signedAttestation()
  const authorization = signed.authorization as Record<string, string>
  const cases: [unknown, string][] = [
    [{ ...signed, receipt: `0x${'99'.repeat(32)}` }, 'different burn'],
    [{ ...signed, source_tx_hash: claimHash }, 'different burn'],
    [{ ...signed, witness_payload: live.witnessPayload.replace(/00$/, '01') }, 'does not match'],
    [{ ...signed, witness_payload: `${live.witnessPayload}00` }, 'does not match'],
    [{ ...signed, witness_signature: '0x1234' }, 'does not match'],
    // Paxos deducts its fee only when it delivers: a self-claim for less than the burn is refused.
    [{ ...signed, authorization: { ...authorization, mint_amount: '3.96' } }, 'does not match'],
    [{ ...signed, authorization: { ...authorization, expires_at: 'soon' } }, 'does not match'],
    [{ ...signed, authorization: undefined }, 'incomplete'],
    [{ ...signed, witness_signature: 'not-hex' }, 'incomplete'],
    [{ ...signed, receipt: 'not-a-receipt' }, 'cannot read'],
    [{ status: 'SIGNED' }, 'cannot read'],
  ]
  for (const [body, message] of cases) {
    paxosSays(body)
    await expect(getPaxosPathStatus(transfer)).rejects.toThrow(message)
    expect(localStorage.getItem(authorizationKey)).toBeNull()
  }
  paxosSays({}, 503)
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('temporarily unavailable')
})

it('reports a burn that Paxos will not deliver as stopped, with the documented code or its fallback', async () => {
  paxosSays({ receipt: live.receipt, status: 'FAILED', status_details: { code: 'UNSUPPORTED_TRANSFER' } })
  const failed = await getPaxosPathStatus(transfer)
  expect(failed).toMatchObject({ outcome: 'stopped', receipt: live.receipt })
  expect(failed.text).toContain('UNSUPPORTED_TRANSFER')
  expect(failed.text).toContain('funds are not returned')
  paxosSays({ receipt: live.receipt, status: 'FAILED', status_details: { code: 'SOMETHING_NEW' } })
  expect((await getPaxosPathStatus(transfer)).text).toContain('UNABLE_TO_PROCESS')
  // A final status stays readable whatever Paxos leaves in, or strips from, the other fields.
  const stripped = { witness_signature: '', authorization: { expires_at: '2030-01-01T00:00:00Z' }, forwarding: {} }
  paxosSays({ receipt: live.receipt, status: 'EXPIRED', status_details: 'AUTHORIZATION_EXPIRED', ...stripped })
  expect(await getPaxosPathStatus(transfer)).toMatchObject({
    outcome: 'stopped',
    text: expect.stringContaining('expired before delivery'),
  })
})

it('lets a delivered transfer finish when Paxos stays on another status', async () => {
  // A claim that landed just before expiry: the destination chain, not the API, says what arrived.
  paxosSays({ receipt: live.receipt, status: 'EXPIRED' })
  chain.minted = true
  const delivered = await getPaxosPathStatus({ ...transfer, mintHash: claimHash })
  expect(delivered).toMatchObject({ text: 'Tokens delivered. Waiting for final confirmation.', mintHash: claimHash })
  expect(delivered.outcome).toBeUndefined()
  // Paxos will not move EXPIRED to COMPLETED: the finalized block confirms the mint instead.
  chain.mintedFinal = true
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ outcome: 'completed', sourceConfirmed: true })
  // An endpoint without state that far back: Paxos has stopped, so nothing is left to claim.
  chain.mintedFinal = 'unavailable'
  expect((await getPaxosPathStatus(transfer)).outcome).toBe('completed')
  // While Paxos is still delivering, the same endpoint leaves the last word to Paxos.
  paxosSays(signedAttestation())
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.mintedFinal = true
  expect((await getPaxosPathStatus(transfer)).outcome).toBe('completed')
})

it('keeps a signed authorization claimable whenever Paxos stops reporting it', async () => {
  paxosSays({}, 503)
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('temporarily unavailable')
  paxosSays(signedAttestation())
  const signed = await getPaxosPathStatus(transfer)
  // One entry per burn: a request still in flight for another transfer cannot overwrite it.
  expect([localStorage.length, localStorage.key(0)]).toEqual([1, authorizationKey])
  const unhelpful: [unknown, number][] = [
    [{}, 503],
    [null, 404],
    [{}, 200],
    [pendingAttestation, 200],
    [{ ...signedAttestation(), authorization: undefined }, 200],
  ]
  for (const [body, status] of unhelpful) {
    paxosSays(body, status)
    const kept = await getPaxosPathStatus(transfer)
    expect(kept.claim).toEqual(signed.claim)
    expect(kept.text).toContain('saved in this browser')
  }
  api.mockRejectedValue(new TypeError('Failed to fetch'))
  expect((await getPaxosPathStatus(transfer)).claim).toEqual(signed.claim)
  // The chain still has the last word, and so does a final status from Paxos.
  chain.minted = true
  expect((await getPaxosPathStatus(transfer)).claim).toBeUndefined()
  chain.minted = false
  paxosSays({ receipt: live.receipt, status: 'FAILED' })
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ outcome: 'stopped' })
  // The saved authorization is checked against the burn again on every read.
  api.mockRejectedValue(new TypeError('Failed to fetch'))
  const saved = JSON.parse(String(localStorage.getItem(authorizationKey)))
  localStorage.setItem(authorizationKey, JSON.stringify({ ...saved, witness_signature: '0x1234' }))
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('Failed to fetch')
})

it('saves a signed authorization before it reads the destination', async () => {
  const destinationDown = { ...fakePaxosPathClient(), getBlock: jest.fn().mockRejectedValue(new Error('RPC down')) }
  jest.mocked(createPublicClient).mockImplementation((() => destinationDown) as never)
  paxosSays(signedAttestation())
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('RPC down')
  expect(localStorage.getItem(authorizationKey)).not.toBeNull()
  // The destination recovers while Paxos is out of reach: the claim is still there.
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  paxosSays({}, 503)
  expect((await getPaxosPathStatus(transfer)).claim).toBeDefined()
})

it('stops offering a claim once the authorization has expired on the destination clock', async () => {
  // Paxos: with under 30 minutes left on the authorization, mint it yourself.
  paxosSays(signedAttestation(expiryIn(31 * 60)))
  expect((await getPaxosPathStatus(transfer)).claimUrgent).toBe(false)
  paxosSays(signedAttestation(expiryIn(10 * 60)))
  expect((await getPaxosPathStatus(transfer)).claimUrgent).toBe(true)
  // A block at the expiry itself may still mint.
  chain.timestamp += 600n
  expect((await getPaxosPathStatus(transfer)).claim).toBeDefined()
  chain.timestamp += 1n
  const expired = await getPaxosPathStatus(transfer)
  expect(expired).toMatchObject({ outcome: 'stopped', text: expect.stringContaining('expired before delivery') })
  expect(expired.claim).toBeUndefined()
  // The same from the saved copy, while Paxos is out of reach.
  paxosSays({}, 503)
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ outcome: 'stopped' })
  // A mint that made it in time is still a delivery.
  chain.minted = chain.mintedFinal = true
  expect((await getPaxosPathStatus(transfer)).outcome).toBe('completed')
})

it('tracks a self-claim and tells a reverted claim from one this RPC has not caught up with', async () => {
  paxosSays(signedAttestation())
  const ready = await getPaxosPathStatus(transfer)
  expect(ready.claimPending).toBeUndefined()
  const sent = { ...transfer, mintHash: claimHash }
  expect(await getPaxosPathStatus(sent)).toMatchObject({ claimPending: true, mintHash: claimHash, claim: ready.claim })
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
  chain.minted = true
  const delivered = await getPaxosPathStatus(sent)
  expect(delivered.claim).toBeUndefined()
  expect(delivered.mintHash).toBe(claimHash)
})
