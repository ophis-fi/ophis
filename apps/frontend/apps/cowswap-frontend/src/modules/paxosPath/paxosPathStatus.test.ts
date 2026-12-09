import { createPublicClient } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import {
  burnHash,
  chain,
  claimHash,
  completedAttestation,
  expiryIn,
  fakePaxosPathClient,
  paxosApiResponse,
  pendingAttestation,
  resetPaxosPathChain,
  savedTransfer as transfer,
  signedAttestation,
} from './paxosPath.test-utils'
import { resetPaxosPathKept } from './paxosPathAttestation.service'
import { getPaxosPathStatus } from './paxosPathStatus.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))

const api = jest.fn()
const paxosSays = (body: unknown, status = 200): unknown => api.mockResolvedValue(paxosApiResponse(body, status))
const authorizationKey = `paxosPathAuthorization:v0:${transfer.quotedAt}:${burnHash.toLowerCase()}`
const burnKey = `paxosPathBurn:v0:${transfer.quotedAt}:${burnHash.toLowerCase()}`
// Paxos out of reach or unreadable: the confirmed burn still shows with its receipt.
const unavailable = {
  sourceConfirmed: true,
  receipt: live.receipt,
  paxosUnavailable: true,
  text: expect.stringContaining('no usable answer'),
}
const keys = (): (string | null)[] => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort()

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
  // The second column says why each answer is refused. None is acted on: no claim, nothing saved,
  // and the confirmed burn still shows with its receipt.
  for (const [body] of cases) {
    paxosSays(body)
    expect(await getPaxosPathStatus(transfer)).toEqual(unavailable)
    expect(localStorage.getItem(authorizationKey)).toBeNull()
  }
  paxosSays({}, 503)
  expect(await getPaxosPathStatus(transfer)).toEqual(unavailable)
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

it('keeps a signed authorization claimable whenever Paxos stops reporting it', async () => {
  paxosSays({}, 503)
  expect(await getPaxosPathStatus(transfer)).toEqual(unavailable)
  paxosSays(signedAttestation())
  const signed = await getPaxosPathStatus(transfer)
  // Entries per burn, for the final burn and its authorization: a request still in flight for
  // another transfer cannot overwrite them.
  expect(keys()).toEqual([authorizationKey, burnKey])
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
  // The chain still has the last word. Paxos giving up ends nothing on chain: the saved
  // authorization stays claimable until it expires.
  chain.minted = true
  expect((await getPaxosPathStatus(transfer)).claim).toBeUndefined()
  chain.minted = false
  paxosSays({ receipt: live.receipt, status: 'FAILED' })
  expect(await getPaxosPathStatus(transfer)).toMatchObject({
    claim: signed.claim,
    claimUrgent: true,
    text: expect.stringContaining('will not deliver this transfer'),
  })
  // The saved authorization is checked against the burn again on every read.
  api.mockRejectedValue(new TypeError('Failed to fetch'))
  const saved = JSON.parse(String(localStorage.getItem(authorizationKey)))
  localStorage.setItem(authorizationKey, JSON.stringify({ ...saved, witness_signature: '0x1234' }))
  // After a reload, only storage is left: a copy changed there is never used.
  resetPaxosPathKept()
  expect(await getPaxosPathStatus(transfer)).toEqual(unavailable)
})

it('keeps a burn once it is final on the source network, so an outage there costs nothing', async () => {
  // Confirmed, not final yet: read again on every check.
  chain.finalized = 99n
  await getPaxosPathStatus(transfer)
  expect(keys()).toEqual([])
  chain.finalized = 200n
  await getPaxosPathStatus(transfer)
  expect(keys()).toEqual([burnKey])
  const sourceDown = {
    ...fakePaxosPathClient(),
    getTransactionReceipt: jest.fn().mockRejectedValue(new Error('RPC down')),
  }
  jest.mocked(createPublicClient).mockImplementation((() => sourceDown) as never)
  paxosSays(signedAttestation())
  expect((await getPaxosPathStatus(transfer)).claim).toBeDefined()
  expect(sourceDown.getTransactionReceipt).not.toHaveBeenCalled()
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
  // At the expiry itself a claim sent now lands in a later block, which the wallet refuses: none
  // is offered. Expired in the latest block only, a reorg may still bring back a claim mined in time.
  chain.timestamp += 600n
  expect(await getPaxosPathStatus(transfer)).toEqual({
    sourceConfirmed: true,
    receipt: live.receipt,
    text: expect.stringContaining('no claim landed in time'),
  })
  // A finalized block at the expiry itself may still hold a mint: only one strictly past it settles.
  chain.finalizedTimestamp = chain.timestamp
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.timestamp += 1n
  chain.finalizedTimestamp = chain.timestamp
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

it('offers the saved claim when Paxos reports a delivery the chain does not show, near expiry only', async () => {
  paxosSays(signedAttestation(expiryIn(31 * 60)))
  await getPaxosPathStatus(transfer)
  paxosSays(completedAttestation)
  expect(await getPaxosPathStatus(transfer)).toMatchObject({
    text: expect.stringContaining('Waiting for the destination'),
  })
  chain.timestamp += 120n
  expect(await getPaxosPathStatus(transfer)).toMatchObject({
    claimUrgent: true,
    text: expect.stringContaining('Claim it'),
  })
  // Past the expiry nothing can mint any more, whatever Paxos reports: the transfer has stopped.
  chain.timestamp += 30n * 60n
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.finalizedTimestamp = chain.timestamp
  const expired = await getPaxosPathStatus(transfer)
  expect(expired).toMatchObject({ outcome: 'stopped', text: expect.stringContaining('expired before delivery') })
  expect(expired.claim).toBeUndefined()
})
