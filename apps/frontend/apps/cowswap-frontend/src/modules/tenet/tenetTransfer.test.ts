import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { TENET_NETWORKS } from 'entities/tenet'
import { decodeFunctionData, pad, zeroAddress } from 'viem'

import { TENET_ABI } from './tenet.const'
import { bridgeCall } from './tenetClient.service'
import { readJob, saveJob, type Job } from './tenetState'
import { nextApproval, unchanged, type Review } from './tenetWallet.service'

jest.mock('cowSdk', () => ({ orderBookApi: {} }))
const [arb] = TENET_NETWORKS
const owner = '0x1111111111111111111111111111111111111111'
const amount = 1000000n
const job: Job = { source: 42161, destination: 137, asset: 'USDT0', owner, amount: amount.toString(), drop: '100' }
const transfer = { fee: '123', nonce: 12 }
const call = bridgeCall(job, 123n)
const quote: Review = { job, call, time: Date.now(), base: 45n, gas: 15n, fee: 123n }

it('binds exact amount, fee, recipient, native drop and refund to the review', () => {
  expect(areAddressesEqual(call.to, arb.USDT0.oft)).toBe(true)
  const decoded = decodeFunctionData({ abi: TENET_ABI, data: call.data })
  expect(decoded.functionName).toBe('send')
  expect(decoded.args).toEqual([
    {
      dstEid: 30109,
      to: pad(owner),
      amountLD: amount,
      minAmountLD: amount,
      extraOptions: '0x000301003102' + '0'.repeat(30) + '64' + pad(owner).slice(2),
      composeMsg: '0x',
      oftCmd: '0x',
    },
    { nativeFee: 123n, lzTokenFee: 0n },
    owner,
  ])
  for (const drop of [-1n, 2n ** 128n]) expect(() => bridgeCall({ ...job, drop: drop.toString() }, 123n)).toThrow()
})

it('only resets nonzero insufficient approvals and refuses stale consent', () => {
  expect(nextApproval(0n, amount, owner)).toEqual({ spender: owner, amount })
  expect(nextApproval(3n, amount, owner)?.amount).toBe(0n)
  expect(nextApproval(amount, amount, owner)).toBeUndefined()
  expect(() => unchanged(quote, { ...quote, delegate: owner })).toThrow('delegation changed')
  expect(() => unchanged(quote, { ...quote, fee: 400n })).toThrow()
  expect(() => unchanged({ ...quote, time: 0 }, quote)).toThrow()
  expect(() => unchanged(quote, { ...quote, call: undefined })).toThrow()
})

it('retains an ambiguous signature across reload and fails closed on tampering', () => {
  saveJob({ ...job, transfer })
  expect(readJob()).toEqual({ ...job, transfer })
  expect(() => saveJob({ ...job, owner: zeroAddress, transfer })).toThrow()
  expect(readJob()).toEqual({ ...job, transfer })
  saveJob(null)
  expect(readJob()).toBeNull()
})
