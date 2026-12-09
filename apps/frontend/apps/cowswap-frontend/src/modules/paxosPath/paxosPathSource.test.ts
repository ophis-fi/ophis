import { createPublicClient } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import { paxosPathBurnData } from './paxosPath.service'
import {
  burnHash,
  burnTransaction,
  chain,
  fakePaxosPathClient,
  minedReceipt,
  owner,
  resetPaxosPathChain,
  savedTransfer as transfer,
} from './paxosPath.test-utils'
import { paxosPathBurnStatus, paxosPathHeldNonce, paxosPathSourceStatus } from './paxosPathSource.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))

const burn = { receipt: live.receipt, nonce: live.nonce }
const waiting = { sourceConfirmed: false, text: expect.any(String) }
const unsent = { sourceConfirmed: false, text: expect.stringContaining('paste the burn') }
// The check a pasted hash goes through before it is saved.
const paste = (saved = transfer): Promise<unknown> =>
  paxosPathBurnStatus(saved, burnHash, chain.receipts.get(burnHash) as never)

beforeEach(() => {
  resetPaxosPathChain()
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
})

it('accepts only this burn as the source transaction', async () => {
  expect(await paxosPathSourceStatus(transfer)).toEqual(burn)
  const cases: [object, string][] = [
    [burnTransaction({ from: '0x0000000000000000000000000000000000000002' }), 'does not match the saved bridge'],
    [burnTransaction({ nonce: live.sourceNonce + 1, to: owner, input: '0x' }), 'does not match the saved bridge'],
  ]
  // Neither one burned: the messenger's event, not the call, says what a transaction did.
  chain.receipts.set(burnHash, minedReceipt())
  for (const [transaction, message] of cases) {
    chain.transactions.set(burnHash, transaction)
    await expect(paste()).rejects.toThrow(message)
    // Saved, as after a reorg, it is no burn of this transfer: it reads as no hash at all.
    expect(await paxosPathSourceStatus(transfer)).toEqual(unsent)
  }
  chain.receipts.set(burnHash, minedReceipt({ logs: [live.burnLog] }))
  // An identical burn sent before this one was saved: pasted, it is refused. The hash the wallet
  // returned is this request's own, whatever its nonce, as when a reorg dropped an earlier one.
  chain.transactions.set(burnHash, burnTransaction({ nonce: live.sourceNonce - 1 }))
  await expect(paste({ ...transfer, recovered: true })).rejects.toThrow('does not match the saved bridge')
  expect(await paxosPathSourceStatus(transfer)).toEqual(burn)
  // A wallet that assigned its own nonce, and builder attribution appended to the call.
  chain.transactions.set(burnHash, burnTransaction({ nonce: live.sourceNonce + 1, input: `${live.burnInput}8021` }))
  expect(await paxosPathSourceStatus(transfer)).toEqual(burn)

  chain.receipts.set(burnHash, minedReceipt())
  await expect(paxosPathSourceStatus(transfer)).rejects.toThrow('did not burn through Paxos PATH')
  chain.receipts.set(burnHash, minedReceipt({ logs: [{ ...live.burnLog, address: owner }] }))
  await expect(paxosPathSourceStatus(transfer)).rejects.toThrow('did not burn through Paxos PATH')
  // The same call, but the messenger reports a burn towards another network.
  const toEthereum = { ...transfer, destination: 1 }
  chain.receipts.set(burnHash, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(burnHash, burnTransaction({ input: paxosPathBurnData(toEthereum) }))
  await expect(paxosPathSourceStatus(toEthereum)).rejects.toThrow('does not match the saved bridge')
})

it('follows a burn the wallet wrapped or relayed, as when it upgrades the account (EIP-7702)', async () => {
  // The owner's call to its own account, which runs the burn. The upgrade took the next nonce.
  const wrapped = `0xe9ae5c53${'00'.repeat(32)}${live.burnInput.slice(2)}`
  const sponsor = '0x0000000000000000000000000000000000000002'
  const sponsored = burnTransaction({ from: sponsor, nonce: 1234, to: owner, input: wrapped })
  chain.mined = chain.pending = live.sourceNonce + 2
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: wrapped }))
  expect(await paxosPathSourceStatus(transfer)).toEqual(burn)
  // A self-call or a call to a bundler can carry a separately authorized request that survives the outer revert.
  chain.receipts.set(burnHash, minedReceipt({ status: 'reverted' }))
  for (const to of [owner, sponsor]) {
    chain.transactions.set(burnHash, burnTransaction({ to, input: wrapped }))
    expect(await paxosPathSourceStatus(transfer)).not.toHaveProperty('outcome')
  }
  // Another revert of the owner proves nothing.
  chain.transactions.set(burnHash, burnTransaction({ nonce: live.sourceNonce - 1, to: owner, input: '0x' }))
  expect(await paxosPathSourceStatus(transfer)).toEqual(unsent)
  // Nor does a sponsor's revert, which can leave the signed request valid, to be sent again. Its
  // nonce counts the sponsor's transactions, so it pins none of the owner's.
  chain.transactions.set(burnHash, sponsored)
  expect(await paxosPathSourceStatus(transfer)).toEqual(unsent)
  expect(await paxosPathHeldNonce(transfer)).toBeNull()
  // Pending, it still holds its place: no pasted transaction replaces it.
  chain.receipts.delete(burnHash)
  chain.transactions.set(burnHash, { ...sponsored, blockNumber: null })
  await expect(paxosPathHeldNonce(transfer)).rejects.toThrow('still pending')
  chain.transactions.set(burnHash, sponsored)
  // Sent by a sponsor, the transaction the wallet returned is followed when it shows the burn.
  chain.receipts.set(burnHash, minedReceipt({ logs: [live.burnLog] }))
  expect(await paxosPathSourceStatus(transfer)).toEqual(burn)
  // Pasted, it must come from the owner, at the saved nonce or later: an older burn is refused.
  const pasted = { ...transfer, recovered: true as const }
  await expect(paste(pasted)).rejects.toThrow('does not match the saved bridge')
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: wrapped }))
  expect(await paxosPathHeldNonce(transfer)).toBe(live.sourceNonce)
  expect(await paste(pasted)).toEqual(burn)
  chain.transactions.set(burnHash, burnTransaction({ nonce: live.sourceNonce - 1, to: owner, input: wrapped }))
  await expect(paste(pasted)).rejects.toThrow('does not match the saved bridge')
})

it('calls a burn not burned only when the burn itself reverted, and only once that is final', async () => {
  const lost = { ...transfer, burnHash: undefined }
  expect(await paxosPathSourceStatus(lost)).toEqual({ sourceConfirmed: false, text: expect.stringContaining('paste') })
  // No hash, and nothing from the account has used the saved nonce, mined or pending: as after a
  // wallet error before broadcast. Never an outcome: the user, who sees the wallet, decides.
  chain.mined = chain.pending = live.sourceNonce
  expect(await paxosPathSourceStatus(lost)).toMatchObject({
    abandonable: true,
    text: expect.stringContaining('privately'),
  })
  chain.pending = live.sourceNonce + 1
  expect(await paxosPathSourceStatus(lost)).not.toHaveProperty('abandonable')
  chain.mined = live.sourceNonce + 1
  chain.receipts.delete(burnHash)
  expect(await paxosPathSourceStatus(transfer)).toEqual(waiting)

  chain.receipts.set(burnHash, minedReceipt({ status: 'reverted' }))
  chain.finalized = 99n
  expect(await paxosPathSourceStatus(transfer)).toEqual(waiting)
  chain.finalized = 100n
  // Final at that height, on another fork.
  chain.canonicalHash = '0xb2'
  expect(await paxosPathSourceStatus(transfer)).toEqual(waiting)
  chain.canonicalHash = '0xb1'
  expect(await paxosPathSourceStatus(transfer)).toEqual({
    sourceConfirmed: false,
    outcome: 'notBurned',
    text: expect.stringContaining('reverted'),
  })
  // Pasted, the same reverted burn may be an older identical one: it stands for its own nonce only.
  const pasted = { ...transfer, recovered: true as const }
  expect(await paxosPathSourceStatus(pasted)).toMatchObject({ abandonable: true })
  chain.transactions.set(burnHash, burnTransaction({ nonce: live.sourceNonce + 1 }))
  await expect(paste(pasted)).rejects.toThrow('does not match the saved bridge')
  expect(await paxosPathSourceStatus(pasted)).toEqual(unsent)
})

it('reads a burn hash the network no longer knows as no hash, so a dropped burn can be dismissed', async () => {
  chain.receipts.delete(burnHash)
  // Pending, the network knows it: nothing to decide yet.
  expect(await paxosPathSourceStatus(transfer)).toEqual(waiting)
  // Dropped, with nothing else sent from the account: the user, who sees the wallet, decides.
  chain.transactions.delete(burnHash)
  chain.mined = chain.pending = live.sourceNonce
  // Unseen for the first minutes, as a transaction sent privately is, it is still in flight.
  expect(await paxosPathSourceStatus({ ...transfer, sentAt: Date.now() - 60_000 })).toEqual(waiting)
  expect(await paxosPathSourceStatus(transfer)).toMatchObject({
    abandonable: true,
    text: expect.stringContaining('privately'),
  })
  // The account sent something else since: its hash is the one to paste.
  chain.pending = live.sourceNonce + 1
  expect(await paxosPathSourceStatus(transfer)).toEqual(unsent)
})

it('never takes another transaction at the saved nonce as proof that nothing was burned', async () => {
  // The wallet cancelled: a self-send took the saved nonce.
  chain.receipts.set(burnHash, minedReceipt())
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: '0x' }))
  chain.finalized = 99n
  expect(await paxosPathSourceStatus(transfer)).toEqual(waiting)
  chain.finalized = 100n
  // The wallet allocates the nonce. A request still open in the wallet, or a burn in a private
  // mempool, shows nowhere: with nothing else visible the user may abandon, the app concludes nothing.
  expect(await paxosPathSourceStatus(transfer)).toEqual({
    sourceConfirmed: false,
    abandonable: true,
    text: expect.stringContaining('request still open in your wallet'),
  })
  // While the account shows a later transaction, mined or pending, that one can be the burn.
  for (const count of ['mined', 'pending'] as const) {
    chain[count] = live.sourceNonce + 2
    expect(await paxosPathSourceStatus(transfer)).toEqual({
      sourceConfirmed: false,
      nextNonce: live.sourceNonce + 1,
      text: expect.stringContaining(`nonce ${live.sourceNonce + 1}`),
    })
    chain[count] = live.sourceNonce + 1
  }
})
