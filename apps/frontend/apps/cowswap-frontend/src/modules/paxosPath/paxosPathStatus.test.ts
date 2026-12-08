import { createPublicClient } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { paxosPathBurnData } from './paxosPath.service'
import {
  burnHash,
  burnTransaction,
  chain,
  claimHash,
  completedAttestation,
  fakePaxosPathClient,
  minedReceipt,
  owner,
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
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ text: 'Tokens delivered. Waiting for Paxos to confirm.' })
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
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
    [{ ...signed, receipt: 'not-a-receipt' }, 'cannot read'],
    [{ status: 'SIGNED' }, 'cannot read'],
  ]
  for (const [body, message] of cases) {
    paxosSays(body)
    await expect(getPaxosPathStatus(transfer)).rejects.toThrow(message)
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
  paxosSays({ receipt: live.receipt, status: 'EXPIRED', status_details: { code: 'AUTHORIZATION_EXPIRED' } })
  expect(await getPaxosPathStatus(transfer)).toMatchObject({
    outcome: 'stopped',
    text: expect.stringContaining('expired before delivery'),
  })
  // A claim that landed just before expiry: the destination chain, not a lagging API, says what arrived.
  chain.minted = true
  const delivered = await getPaxosPathStatus(transfer)
  expect(delivered.outcome).toBeUndefined()
  expect(delivered.text).toContain('Tokens delivered')
})

it('keeps a signed authorization claimable while Paxos cannot be reached', async () => {
  paxosSays({}, 503)
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('temporarily unavailable')
  paxosSays(signedAttestation())
  const signed = await getPaxosPathStatus(transfer)
  paxosSays({}, 503)
  const offline = await getPaxosPathStatus(transfer)
  expect(offline.claim).toEqual(signed.claim)
  expect(offline.text).toContain('saved in this browser')
  api.mockRejectedValue(new TypeError('Failed to fetch'))
  expect((await getPaxosPathStatus(transfer)).claim).toEqual(signed.claim)
  // The chain still has the last word, and a saved authorization is checked again on every use.
  chain.minted = true
  expect((await getPaxosPathStatus(transfer)).claim).toBeUndefined()
  chain.minted = false
  const saved = JSON.parse(String(localStorage.getItem('paxosPathAuthorization:v0')))
  localStorage.setItem('paxosPathAuthorization:v0', JSON.stringify({ ...saved, witness_signature: '0x1234' }))
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('does not match')
  localStorage.setItem('paxosPathAuthorization:v0', JSON.stringify({ ...saved, receipt: `0x${'99'.repeat(32)}` }))
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('Failed to fetch')
})

it('accepts only this burn as the source transaction', async () => {
  const cases: [object, string][] = [
    [burnTransaction({ from: '0x0000000000000000000000000000000000000002' }), 'does not match the saved bridge'],
    // An identical burn sent before this one was saved.
    [burnTransaction({ nonce: live.sourceNonce - 1 }), 'does not match the saved bridge'],
    [burnTransaction({ nonce: live.sourceNonce + 1, to: owner, input: '0x' }), 'does not match the saved bridge'],
  ]
  for (const [transaction, message] of cases) {
    chain.transactions.set(burnHash, transaction)
    await expect(getPaxosPathStatus(transfer)).rejects.toThrow(message)
  }
  // A wallet that assigned its own nonce, and builder attribution appended to the call.
  chain.transactions.set(burnHash, burnTransaction({ nonce: live.sourceNonce + 1, input: `${live.burnInput}8021` }))
  expect((await getPaxosPathStatus(transfer)).sourceConfirmed).toBe(true)

  chain.receipts.set(burnHash, minedReceipt())
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('did not burn through Paxos PATH')
  chain.receipts.set(burnHash, minedReceipt({ logs: [{ ...live.burnLog, address: owner }] }))
  await expect(getPaxosPathStatus(transfer)).rejects.toThrow('did not burn through Paxos PATH')
  // The same call, but the messenger reports a burn towards another network.
  const toEthereum = { ...transfer, destination: 1 }
  chain.receipts.set(burnHash, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(burnHash, burnTransaction({ input: paxosPathBurnData(toEthereum) }))
  await expect(getPaxosPathStatus(toEthereum)).rejects.toThrow('does not match the saved bridge')
})

it('releases a burn that never happened only once the source chain is final', async () => {
  const unsigned = { ...transfer, burnHash: undefined }
  expect(await getPaxosPathStatus(unsigned)).toEqual({ sourceConfirmed: false, text: expect.stringContaining('paste') })
  chain.receipts.delete(burnHash)
  expect(await getPaxosPathStatus(transfer)).toEqual({ sourceConfirmed: false, text: expect.any(String) })

  // The wallet cancelled: a self-send took the saved nonce.
  chain.receipts.set(burnHash, minedReceipt())
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: '0x' }))
  chain.finalized = 99n
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.finalized = 100n
  chain.canonicalHash = '0xb2'
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.canonicalHash = '0xb1'
  expect(await getPaxosPathStatus(transfer)).toMatchObject({ outcome: 'notBurned', sourceConfirmed: false })
  // The wallet allocates the nonce. While the account shows a later transaction, mined or
  // pending, that one can be the burn: the transfer is not released.
  for (const count of ['mined', 'pending'] as const) {
    chain[count] = live.sourceNonce + 2
    const later = await getPaxosPathStatus(transfer)
    expect(later.outcome).toBeUndefined()
    expect(later).toMatchObject({ nextNonce: live.sourceNonce + 1, sourceConfirmed: false })
    chain[count] = live.sourceNonce + 1
  }

  chain.transactions.set(burnHash, burnTransaction())
  chain.receipts.set(burnHash, minedReceipt({ status: 'reverted' }))
  chain.finalized = 99n
  expect((await getPaxosPathStatus(transfer)).outcome).toBeUndefined()
  chain.finalized = 100n
  expect(await getPaxosPathStatus(transfer)).toMatchObject({
    outcome: 'notBurned',
    text: expect.stringContaining('reverted'),
  })
  expect(api).not.toHaveBeenCalled()
})

it('tracks a self-claim without ever offering a second one while the first is in flight', async () => {
  paxosSays(signedAttestation())
  const ready = await getPaxosPathStatus(transfer)
  expect(ready.claimPending).toBeUndefined()
  expect(ready.claimUrgent).toBe(false)
  const journaled = { ...transfer, claimNonce: 3 }
  expect((await getPaxosPathStatus(journaled)).claimPending).toBe(true)
  const sent = { ...journaled, mintHash: claimHash }
  expect(await getPaxosPathStatus(sent)).toMatchObject({ claimPending: true, mintHash: claimHash })
  chain.receipts.set(claimHash, minedReceipt({ status: 'reverted' }))
  const reverted = await getPaxosPathStatus(sent)
  expect(reverted.claimPending).toBeUndefined()
  expect(reverted.claim).toBeDefined()
  expect(reverted.text).toContain('claim again')
  chain.minted = true
  const delivered = await getPaxosPathStatus(sent)
  expect(delivered.claim).toBeUndefined()
  expect(delivered.mintHash).toBe(claimHash)

  // Paxos: with under 30 minutes left on the authorization, mint it yourself.
  chain.minted = false
  paxosSays(signedAttestation(new Date(Date.now() + 10 * 60_000).toISOString()))
  expect((await getPaxosPathStatus(transfer)).claimUrgent).toBe(true)
})
