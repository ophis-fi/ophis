import { createPublicClient, TransactionReceiptNotFoundError, type Hex } from 'viem'

import live from './fixtures/usdg-arbitrum-robinhood.json'
import {
  burnHash,
  burnTransaction,
  chain,
  claimHash,
  fakePaxosPathClient,
  minedReceipt,
  owner,
  resetPaxosPathChain,
  savedTransfer,
} from './paxosPath.test-utils'
import { keptPaxosPathBurn, resetPaxosPathKept } from './paxosPathAttestation.service'
import { paxosPathSourceStatus } from './paxosPathSource.service'
import { resumePaxosPathTransfer } from './paxosPathSubmission.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))

// Resuming from a pasted hash reads the chain alone, never the Paxos API.
const api = jest.fn()

beforeEach(() => {
  localStorage.clear()
  resetPaxosPathChain()
  jest.mocked(createPublicClient).mockImplementation((() => fakePaxosPathClient()) as never)
  api.mockReset()
  globalThis.fetch = api
})

it('resumes only with this burn or with a replacement at its nonce, reading the chain alone', async () => {
  const lost = { ...savedTransfer, burnHash: undefined }
  // A confirmed burn is never replaced by another hash, which could only hide it.
  await expect(resumePaxosPathTransfer(savedTransfer, claimHash)).rejects.toThrow('already confirmed')
  await expect(resumePaxosPathTransfer(lost, 'not-a-hash')).rejects.toThrow('Enter the source burn')
  await expect(resumePaxosPathTransfer(lost, claimHash)).rejects.toThrow('not confirmed yet')
  // Pasted, the hash is marked as such: see the source rules for what that changes.
  const recovered = { ...savedTransfer, recovered: true as const }
  expect(await resumePaxosPathTransfer(lost, burnHash)).toEqual(recovered)
  chain.transactions.set(burnHash, burnTransaction({ nonce: savedTransfer.sourceNonce - 1 }))
  await expect(resumePaxosPathTransfer(lost, burnHash)).rejects.toThrow('does not match the saved bridge')
  chain.transactions.set(burnHash, burnTransaction({ from: '0x0000000000000000000000000000000000000002' }))
  await expect(resumePaxosPathTransfer(lost, burnHash)).rejects.toThrow('does not match the saved bridge')
  // A cancellation at the saved nonce is accepted: once final, the user may abandon the transfer.
  // Another history for the same hash: nothing kept from the one above, as after a reload.
  localStorage.clear()
  resetPaxosPathKept()
  chain.receipts.set(burnHash, minedReceipt())
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: '0x' }))
  expect(await resumePaxosPathTransfer(lost, burnHash)).toEqual(recovered)
  // The wallet allocated a later nonce and that burn went through. The transaction at the saved
  // nonce only moves the search one nonce up: the burn itself still resumes the transfer.
  chain.mined = chain.pending = savedTransfer.sourceNonce + 2
  const later: Hex = `0x${'ef'.repeat(32)}`
  chain.receipts.set(later, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(later, burnTransaction({ nonce: savedTransfer.sourceNonce + 1 }))
  await expect(resumePaxosPathTransfer(lost, later)).resolves.toMatchObject({ burnHash: later })
  // The same from the journal that holds the pasted cancellation.
  expect(await resumePaxosPathTransfer(recovered, later)).toEqual({
    ...recovered,
    sourceNonce: savedTransfer.sourceNonce + 1,
    burnHash: later,
  })
  // Another transaction above the saved nonce, which burned nothing, proves nothing yet.
  chain.receipts.set(later, minedReceipt())
  chain.transactions.set(later, burnTransaction({ nonce: savedTransfer.sourceNonce + 2, to: owner, input: '0x' }))
  await expect(resumePaxosPathTransfer(recovered, later)).rejects.toThrow('does not match the saved bridge')
  // A saved transaction that cannot be read stops the paste: it may be the confirmed burn.
  jest.mocked(createPublicClient).mockImplementationOnce((() => ({
    ...fakePaxosPathClient(),
    getTransactionReceipt: async () => Promise.reject(new Error('RPC down')),
  })) as never)
  await expect(resumePaxosPathTransfer(savedTransfer, later)).rejects.toThrow('RPC down')
  expect(api).not.toHaveBeenCalled()
})

it('checks a pasted hash against the receipt it read, whatever a lagging endpoint answers next', async () => {
  const lost = { ...savedTransfer, burnHash: undefined }
  const older: Hex = `0x${'12'.repeat(32)}`
  chain.receipts.set(older, minedReceipt())
  chain.transactions.set(older, burnTransaction({ nonce: savedTransfer.sourceNonce - 1, to: owner, input: '0x' }))
  // Seen once, then missed by a backend behind the first.
  const seen = new Set<string>()
  jest.mocked(createPublicClient).mockImplementation((() => ({
    ...fakePaxosPathClient(),
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const receipt = chain.receipts.get(hash)
      if (!receipt || (hash === older && seen.has(hash))) throw new TransactionReceiptNotFoundError({ hash })
      seen.add(hash)
      return receipt
    },
  })) as never)
  await expect(resumePaxosPathTransfer(lost, older)).rejects.toThrow('does not match the saved bridge')
})

it.each([99n, 100n])('protects a newly confirmed sponsor burn with finalized block %s', async (finalized) => {
  chain.finalized = finalized
  const pasted = claimHash
  chain.transactions.set(burnHash, burnTransaction({ from: '0x0000000000000000000000000000000000000002' }))
  chain.receipts.set(pasted, minedReceipt())
  chain.transactions.set(pasted, burnTransaction({ to: owner, input: '0x' }))
  jest.mocked(createPublicClient).mockImplementationOnce((() => ({
    ...fakePaxosPathClient(),
    getTransactionReceipt: async () => {
      throw new TransactionReceiptNotFoundError({ hash: burnHash })
    },
  })) as never)
  await expect(resumePaxosPathTransfer(savedTransfer, pasted)).rejects.toThrow('already confirmed')
  expect(keptPaxosPathBurn(savedTransfer)).toEqual(
    finalized === 100n ? { receipt: live.receipt, nonce: live.nonce } : null,
  )
})

it('lets a pasted hash replace a saved one that a reorg turned into a mismatch', async () => {
  const lost = { ...savedTransfer, burnHash: undefined }
  const later: Hex = `0x${'ef'.repeat(32)}`
  chain.mined = chain.pending = savedTransfer.sourceNonce + 2
  chain.receipts.set(later, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(later, burnTransaction({ nonce: savedTransfer.sourceNonce + 1 }))
  chain.finalized = 99n
  const pasted = await resumePaxosPathTransfer(lost, later)
  // Re-executed as reverted before it was final. Pasted, it stands for its own nonce only, so it
  // is no burn of this transfer: the card asks for a hash instead of stopping on the mismatch.
  chain.receipts.set(later, minedReceipt({ status: 'reverted' }))
  expect(await paxosPathSourceStatus(pasted)).toMatchObject({ text: expect.stringContaining('paste the burn') })
  chain.receipts.set(burnHash, minedReceipt())
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: '0x' }))
  chain.finalized = 200n
  expect(await resumePaxosPathTransfer(pasted, burnHash)).toMatchObject({ burnHash, recovered: true })
})

it('keeps the standing of the hash the wallet returned when it is pasted again', async () => {
  chain.receipts.set(burnHash, minedReceipt({ status: 'reverted' }))
  const again = await resumePaxosPathTransfer(savedTransfer, burnHash)
  expect(again).toEqual(savedTransfer)
  // Its own reverted burn still ends the transfer.
  expect(await paxosPathSourceStatus(again)).toMatchObject({ outcome: 'notBurned' })
})

it("attaches a resent burn once the wallet's own burn has reverted for good", async () => {
  chain.receipts.set(burnHash, minedReceipt({ status: 'reverted' }))
  expect(await paxosPathSourceStatus(savedTransfer)).toMatchObject({ outcome: 'notBurned' })
  // The same burn, sent again: it took a later nonce.
  const resent: Hex = `0x${'ef'.repeat(32)}`
  chain.receipts.set(resent, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(resent, burnTransaction({ nonce: savedTransfer.sourceNonce + 1 }))
  expect(await resumePaxosPathTransfer(savedTransfer, resent)).toEqual({
    ...savedTransfer,
    burnHash: resent,
    recovered: true,
  })
})

it('attaches a later matching burn only after the owner wrapper revert is canonical and final', async () => {
  const held = savedTransfer.sourceNonce + 1
  chain.transactions.set(burnHash, burnTransaction({ to: owner, input: '0x', nonce: held }))
  chain.receipts.set(burnHash, minedReceipt({ status: 'reverted' }))
  chain.transactions.set(claimHash, burnTransaction({ nonce: held + 1 }))
  chain.receipts.set(claimHash, minedReceipt({ logs: [live.burnLog] }))
  chain.finalized = 99n
  await expect(resumePaxosPathTransfer(savedTransfer, claimHash)).rejects.toThrow('your wallet returned')
  chain.finalized = 100n
  chain.canonicalHash = '0xb2'
  await expect(resumePaxosPathTransfer(savedTransfer, claimHash)).rejects.toThrow('your wallet returned')
  chain.canonicalHash = '0xb1'
  await expect(resumePaxosPathTransfer(savedTransfer, claimHash)).resolves.toMatchObject({
    burnHash: claimHash,
    sourceNonce: held,
    recovered: true,
  })
  resetPaxosPathKept()
  localStorage.clear()
  chain.transactions.set(claimHash, burnTransaction({ nonce: held - 1 }))
  await expect(resumePaxosPathTransfer(savedTransfer, claimHash)).rejects.toThrow('your wallet returned')
  chain.transactions.set(claimHash, burnTransaction({ to: owner, input: '0x', nonce: held + 1 }))
  chain.receipts.set(claimHash, minedReceipt())
  await expect(resumePaxosPathTransfer(savedTransfer, claimHash)).rejects.toThrow('does not match the saved bridge')
})

it('never lets a pasted hash hide a transaction the wallet returned that is still pending', async () => {
  // The wallet returned a burn with the nonce after the saved one, still pending, while the saved
  // nonce went to an older identical burn that reverted.
  const held: Hex = `0x${'ab'.repeat(32)}`
  const sent = { ...savedTransfer, burnHash: held }
  chain.transactions.set(held, burnTransaction({ nonce: savedTransfer.sourceNonce + 1 }))
  chain.receipts.set(burnHash, minedReceipt({ status: 'reverted' }))
  await expect(resumePaxosPathTransfer(sent, burnHash)).rejects.toThrow('your wallet returned, with nonce 6')
  // Its speed-up, which took its nonce, replaces it.
  const speedUp: Hex = `0x${'ef'.repeat(32)}`
  chain.receipts.set(speedUp, minedReceipt({ logs: [live.burnLog] }))
  chain.transactions.set(speedUp, burnTransaction({ nonce: savedTransfer.sourceNonce + 1 }))
  const replaced = { ...sent, sourceNonce: savedTransfer.sourceNonce + 1, burnHash: speedUp, recovered: true }
  expect(await resumePaxosPathTransfer(sent, speedUp)).toEqual(replaced)
  // Unknown to the network, it pins no nonce. The pasted reverted burn is then no proof that
  // nothing was bridged: the user, who sees the wallet, decides.
  chain.transactions.delete(held)
  // Unseen in its first minutes, as a transaction sent privately is, it still holds its place.
  await expect(resumePaxosPathTransfer({ ...sent, sentAt: Date.now() }, burnHash)).rejects.toThrow('does not show yet')
  const resumed = await resumePaxosPathTransfer(sent, burnHash)
  expect(resumed).toEqual({ ...savedTransfer, recovered: true })
  expect(await paxosPathSourceStatus(resumed)).toMatchObject({ abandonable: true })
  expect(await paxosPathSourceStatus(savedTransfer)).toMatchObject({ outcome: 'notBurned' })
})
