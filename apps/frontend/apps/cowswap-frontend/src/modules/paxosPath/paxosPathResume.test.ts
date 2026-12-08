import { createPublicClient, type Hex } from 'viem'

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
import { paxosPathSourceStatus } from './paxosPathSource.service'
import { resumePaxosPathTransfer } from './paxosPathSubmission.service'

jest.mock('viem', () => ({ ...jest.requireActual('viem'), createPublicClient: jest.fn() }))

// Resuming from a pasted hash reads the chain alone, never the Paxos API.
const api = jest.fn()

beforeEach(() => {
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
  // Another transaction above the saved nonce proves nothing yet.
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
  const resumed = await resumePaxosPathTransfer(sent, burnHash)
  expect(resumed).toEqual({ ...savedTransfer, recovered: true })
  expect(await paxosPathSourceStatus(resumed)).toMatchObject({ abandonable: true })
  expect(await paxosPathSourceStatus(savedTransfer)).toMatchObject({ outcome: 'notBurned' })
})
