import { decodeFunctionData, maxUint256, zeroAddress, zeroHash } from 'viem'

import { assertOtcTransactionRequest } from './assertOtcTransactionRequest'
import { buildOtcTransaction } from './buildOtcTransaction'
import { assertOtcWritePolicy, getOtcCanaryRestriction } from './otcCanaryPolicy'
import { otcPaymentAmounts } from './otcOrderTerms'
import { OTC_APPROVE_ABI, OTC_FEE_FILL_ABI } from './otcWrite.abi'
import { getOtcActionReviewKey } from './otcWriteOrder.utils'
import { prepareOtcTransaction } from './prepareOtcTransaction'
import { mockOtcManifest, mockOtcOrder, mockOtcWriteClient, NOW } from './prepareOtcTransactionTest.utils'

import type { OtcManifest } from 'ophis/otc'

const legacy = mockOtcManifest()
const fees: OtcManifest = {
  ...legacy,
  version: 'ophis-fees-v2',
  contract: { ...legacy.contract, address: '0x1111111111111111111111111111111111111111' },
  enabledTransactionSelectors: ['0xfc05ca31', '0x121f30ef', '0x514fcac7'],
}
const account = '0x2222222222222222222222222222222222222222'
const order = mockOtcOrder({ orderId: 0n })
const fill = { kind: 'fill', account, order, deadline: NOW + 180n } as const
const approve = { kind: 'approve-fill', account, order } as const

it('permits legacy recovery and directs new public deposits to the fee escrow', () => {
  const draft = { tokenA: order.tokenA, amountA: order.amountA, tokenB: order.tokenB, amountB: order.amountB }
  for (const kind of ['create', 'approve-create'] as const) {
    expect(() => assertOtcWritePolicy({ kind, account, draft }, NOW, 'public', legacy)).toThrow('fee escrow')
    expect(() => assertOtcWritePolicy({ kind, account, draft }, NOW, 'public', fees)).not.toThrow()
  }
  for (const intent of [
    fill,
    approve,
    { kind: 'cancel', account, order },
    { kind: 'revoke-create', account, draft },
  ] as const) {
    expect(() => assertOtcWritePolicy(intent, NOW, 'public', legacy)).not.toThrow()
  }
})

it.each([approve, fill])('holds a legacy $kind before simulation until the reviewed terms finalize', async (intent) => {
  for (const finalized of [
    { maker: zeroAddress },
    { active: false },
    { maker: account },
    { tokenA: order.tokenB },
    { amountA: order.amountA - 1n },
    { tokenB: order.tokenA },
    { amountB: order.amountB + 1n },
  ]) {
    const client = mockOtcWriteClient({ current: order, finalized: { ...order, ...finalized } })
    const simulate = jest.spyOn(client, 'simulate')
    await expect(prepareOtcTransaction(client, intent, legacy)).rejects.toThrow('Waiting for Ethereum')
    expect(simulate).not.toHaveBeenCalled()
  }
})

it('fails closed on unavailable, stale, future or divergent finalized blocks and keeps recovery available', async () => {
  const client = mockOtcWriteClient({ current: order })
  const block = await client.getFinalizedBlock()
  const finalized = jest.spyOn(client, 'getFinalizedBlock')
  for (const changes of [
    { hash: null },
    { timestamp: NOW - 1801n },
    { timestamp: NOW + 1n },
    { number: 201n },
    { number: 200n, hash: zeroHash },
    { hash: zeroHash },
  ]) {
    finalized.mockResolvedValueOnce({ ...block, ...changes })
    await expect(prepareOtcTransaction(client, fill, legacy)).rejects.toThrow('finality is unavailable')
  }
  finalized.mockRejectedValue(new Error('unsupported block tag'))
  await expect(prepareOtcTransaction(client, fill, legacy)).rejects.toThrow('finality is unavailable')
  finalized.mockClear()
  await expect(prepareOtcTransaction(client, { ...approve, kind: 'revoke-fill' }, legacy)).resolves.toBeDefined()
  await expect(
    prepareOtcTransaction(client, { ...fill, kind: 'cancel', account: order.maker }, legacy),
  ).resolves.toBeDefined()
  expect(finalized).not.toHaveBeenCalled()
})

it('encodes the same reviewed order that settles in Solidity and checks the exact fee-inclusive allowance', async () => {
  const amounts = otcPaymentAmounts(order.amountB, fees)
  expect(amounts).toEqual({
    makerFee: 4_000_000n,
    takerFee: 8_000_000n,
    makerNet: 7_996_000_000n,
    takerTotal: 8_008_000_000n,
  })
  const client = mockOtcWriteClient({ current: order, allowance: amounts.takerTotal }, fees)
  const finalized = jest.spyOn(client, 'getFinalizedBlock')
  const { request } = await prepareOtcTransaction(client, fill, fees)
  expect(finalized).not.toHaveBeenCalled()
  expect(request.to).toBe(fees.contract.address)
  expect(decodeFunctionData({ abi: OTC_FEE_FILL_ABI, data: request.data }).args).toEqual([
    0n,
    NOW + 180n,
    '0x69608849c318ce07da038cad6cee656c20ada1e5534978b9905799c42529452f',
  ])
  expect(() => assertOtcTransactionRequest(request, fill, NOW, fees)).not.toThrow()
  expect(() => assertOtcTransactionRequest(request, { ...fill, order: { ...order, amountA: 1n } }, NOW, fees)).toThrow()
  expect(() => assertOtcTransactionRequest(request, fill, NOW, legacy)).toThrow()
  expect(() => assertOtcTransactionRequest(buildOtcTransaction(fill, NOW, legacy), fill, NOW, fees)).toThrow()
  const approval = buildOtcTransaction(approve, NOW, fees)
  expect(decodeFunctionData({ abi: OTC_APPROVE_ABI, data: approval.data }).args).toEqual([
    fees.contract.address,
    amounts.takerTotal,
  ])
  expect(() => assertOtcTransactionRequest(approval, approve, NOW, fees)).not.toThrow()
  await expect(
    prepareOtcTransaction(mockOtcWriteClient({ current: order, allowance: order.amountB }, fees), fill, fees),
  ).rejects.toThrow('exact allowance required')
})

it('rejects fee-inclusive totals at or above the permanent approval sentinel', () => {
  const boundary = maxUint256 - maxUint256 / 1001n
  for (const amountB of [boundary, boundary + 1n]) {
    expect(() => buildOtcTransaction({ ...approve, order: { ...order, amountB } }, NOW, fees)).toThrow('unlimited')
  }
  expect(() =>
    buildOtcTransaction({ ...approve, order: { ...order, amountB: boundary - 1n } }, NOW, fees),
  ).not.toThrow()
})

it('keeps recovery records separate and includes taker fees in canary caps', () => {
  const identity = [order.orderId, order.maker, order.tokenA, order.amountA, order.tokenB, order.amountB]
  expect(getOtcActionReviewKey(account, identity)).toBe(getOtcActionReviewKey(account, identity, legacy))
  expect(getOtcActionReviewKey(account, identity, fees)).not.toBe(getOtcActionReviewKey(account, identity, legacy))
  const policy = {
    accounts: [account],
    expiresAt: NOW + 100n,
    pairs: [{ ...order, maxAmountA: order.amountA, maxAmountB: order.amountB }],
  }
  expect(getOtcCanaryRestriction(fill, NOW, policy, legacy)).toBeNull()
  expect(getOtcCanaryRestriction(fill, NOW, policy, fees)).toMatch(/exceeds/)
})
