import { createStore } from 'jotai'

import { TENET_NETWORKS } from 'entities/tenet'
import {
  encodeEventTopics,
  encodeAbiParameters,
  parseAbiParameters,
  zeroHash,
  zeroAddress,
  type Hex,
  type TransactionReceipt,
  pad,
  type WalletClient,
} from 'viem'

import { TENET_ABI } from './tenet.const'
import { bridgeCall, client, finalized } from './tenetClient.service'
import { readJob, saveJob, TENET_KEY, type Job } from './tenetState'
import { progress, sent, received } from './tenetStatus.service'
import { broadcast } from './tenetWallet.service'
import { journal } from './useTenetJournal'

jest.mock('./tenetClient.service', () => ({
  ...jest.requireActual('./tenetClient.service'),
  client: jest.fn(),
  finalized: jest.fn(),
}))
jest.mock('cowSdk', () => ({ orderBookApi: {} }))
const job: Job = {
  source: 42161,
  destination: 137,
  asset: 'USDT0',
  owner: '0x1111111111111111111111111111111111111111',
  amount: '1000',
  drop: '0',
}
const call = bridgeCall(job, 20n)
const transfer = { fee: '20', nonce: 7 }
const hash = pad('0x15')
afterEach(() => saveJob(null))

it.each([4001, -32000, -32603])('persists before the signature and keeps ambiguous outcome %i', async (code) => {
  const request = jest.fn(async () => {
    expect(readJob()).toEqual({ ...job, transfer })
    throw Object.assign(new Error('wallet error'), { code })
  })
  const wallet = { request } as unknown as WalletClient
  await expect(broadcast(wallet, job, call, 7, false, null)).rejects.toThrow('wallet error')
  expect(request).toHaveBeenCalledTimes(1)
  expect(readJob()).toEqual(code === 4001 ? null : { ...job, transfer })
})

it('synchronizes the pending nonce, hash and completion to every subscriber', async () => {
  const store = createStore()
  const updates: unknown[] = []
  const unsubscribe = store.sub(journal, () => updates.push(store.get(journal)))
  const wallet = { request: jest.fn().mockResolvedValue(hash) } as unknown as WalletClient
  await broadcast(wallet, job, call, 7, false, null)
  expect(updates).toContainEqual({ ...job, transfer })
  expect(store.get(journal)).toEqual({ ...job, transfer: { ...transfer, hash } })
  const before = store.get(journal)
  for (const key of ['other', TENET_KEY]) {
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }))
    expect(store.get(journal)).toBe(before)
  }
  localStorage.removeItem(TENET_KEY)
  window.dispatchEvent(new StorageEvent('storage', { key: TENET_KEY, storageArea: localStorage }))
  expect(store.get(journal)).toBeNull()
  unsubscribe()
})

const { owner } = job
const amount = BigInt(job.amount)
const guid = pad('0x42')
const [arb, polygon] = TENET_NETWORKS
function receipt(address: string, topics: unknown[], data: Hex): TransactionReceipt {
  return { status: 'success', logs: [{ address, topics, data }] } as unknown as TransactionReceipt
}

it('requires both pinned OFT events and rejects a different message, amount or recipient', () => {
  const source = receipt(
    arb.USDT0.oft,
    encodeEventTopics({ abi: TENET_ABI, eventName: 'OFTSent', args: { guid, fromAddress: owner } }),
    encodeAbiParameters(parseAbiParameters('uint32,uint256,uint256'), [30109, amount, amount]),
  )
  const target = receipt(
    polygon.USDT0.oft,
    encodeEventTopics({ abi: TENET_ABI, eventName: 'OFTReceived', args: { guid, toAddress: owner } }),
    encodeAbiParameters(parseAbiParameters('uint32,uint256'), [30110, amount]),
  )
  expect(sent(job, source)).toEqual(guid)
  expect(received(job, guid, target)).toBe(true)
  expect(received(job, zeroHash, target)).toBe(false)
  for (const patch of [{ owner: zeroAddress }, { amount: '1' }, { asset: 'XAUT0' as const }]) {
    expect(() => sent({ ...job, ...patch }, source)).toThrow()
    expect(received({ ...job, ...patch }, guid, target)).toBe(false)
  }
})

it('retains the verified source GUID on the first invalid delivery receipt and accepts a corrected one', async () => {
  const source = receipt(
    arb.USDT0.oft,
    encodeEventTopics({ abi: TENET_ABI, eventName: 'OFTSent', args: { guid, fromAddress: owner } }),
    encodeAbiParameters(parseAbiParameters('uint32,uint256,uint256'), [30109, amount, amount]),
  )
  const target = receipt(
    polygon.USDT0.oft,
    encodeEventTopics({ abi: TENET_ABI, eventName: 'OFTReceived', args: { guid, toAddress: owner } }),
    encodeAbiParameters(parseAbiParameters('uint32,uint256'), [30110, amount]),
  )
  const corrected = pad('0x37')
  const getTransaction = jest
    .fn()
    .mockResolvedValue({ from: owner, nonce: 7, to: call.to, input: call.data, value: call.value })
  const getTransactionReceipt = jest
    .fn()
    .mockResolvedValueOnce(source)
    .mockResolvedValueOnce(source)
    .mockResolvedValueOnce(source)
    .mockResolvedValueOnce(target)
  jest.mocked(client).mockReturnValue({ getTransaction, getTransactionReceipt } as unknown as ReturnType<typeof client>)
  jest.mocked(finalized).mockResolvedValue(true)
  const pending = { ...job, transfer: { ...transfer, hash } }
  const first = await progress(pending, undefined, zeroHash)
  expect(first.guid).toBe(guid)
  expect(first.done).toBeUndefined()
  await expect(progress(pending, undefined, corrected)).resolves.toMatchObject({ guid, done: true, hash: corrected })
  expect(getTransactionReceipt).toHaveBeenLastCalledWith({ hash: corrected })
})

it('verifies the replacement nonce and waits for canonical finality', async () => {
  const getTransaction = jest.fn().mockResolvedValue({ from: owner, nonce: 6 })
  const rpc = { getTransaction, getTransactionReceipt: jest.fn().mockResolvedValue({ status: 'success' }) }
  jest.mocked(client).mockReturnValue(rpc as unknown as ReturnType<typeof client>)
  const pending = { ...job, transfer }
  await expect(progress(pending, hash)).rejects.toThrow('nonce')
  getTransaction.mockResolvedValue({ from: owner, nonce: 7, to: owner, input: '0x', value: 0n })
  jest.mocked(finalized).mockResolvedValueOnce(false)
  await expect(progress(pending, hash)).resolves.toEqual({ text: 'Waiting for source finality.' })
  jest.mocked(finalized).mockResolvedValueOnce(true)
  await expect(progress(pending, hash)).resolves.toMatchObject({
    done: true,
    text: expect.stringMatching(/different transaction/),
  })
})
