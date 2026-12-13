import { TENET_NETWORKS } from 'entities/tenet'
import { decodeFunctionData, pad, zeroAddress, type WalletClient } from 'viem'

import { TENET_ABI } from './tenet.const'
import { quoteTenet } from './tenet.service'
import { assertWallet, bridgeCall, delivery } from './tenetClient.service'
import { type Job } from './tenetState'

jest.mock('./tenet.service', () => ({ ...jest.requireActual('./tenet.service'), quoteTenet: jest.fn() }))

const owner = '0x1111111111111111111111111111111111111111'
const job: Job = { source: 1, destination: 43114, asset: 'USAT', owner, amount: '1234567', drop: '123' }
const [, , ethereum, , , avalanche] = TENET_NETWORKS

it.each([0n, 123n])('quotes the pinned source and destination with %s native gas', async (drop) => {
  await delivery(job, drop === 0n ? 0n : undefined)
  expect(quoteTenet).toHaveBeenCalledWith(
    {
      input: { chainId: 1, address: ethereum.USAT.token, decimals: 6 },
      output: { chainId: 43114, address: avalanche.USAT.token, decimals: 6 },
      amount: 1234567n,
      recipient: owner,
      drop,
    },
    expect.objectContaining({ chain: expect.objectContaining({ id: 1 }) }),
    expect.objectContaining({ chain: expect.objectContaining({ id: 43114 }) }),
  )
})

it.each(['0', '123'])('encodes the reviewed send and refund with %s native gas', (drop) => {
  const { to, data, value } = bridgeCall({ ...job, drop }, 456n)
  expect(to).toBe(ethereum.USAT.oft)
  expect(value).toBe(456n)
  expect(decodeFunctionData({ abi: TENET_ABI, data })).toEqual({
    functionName: 'send',
    args: [
      {
        dstEid: 30106,
        to: pad(owner),
        amountLD: 1234567n,
        minAmountLD: 1234567n,
        extraOptions: drop === '0' ? '0x' : '0x000301003102' + '7b'.padStart(32, '0') + pad(owner).slice(2),
        composeMsg: '0x',
        oftCmd: '0x',
      },
      { nativeFee: 456n, lzTokenFee: 0n },
      owner,
    ],
  })
})

it.each([
  [1, zeroAddress],
  [43114, owner],
] as const)('rejects a changed wallet or network on chain %s', async (id, account) => {
  const wallet = { getChainId: async () => id, getAddresses: async () => [account] } as unknown as WalletClient
  await expect(assertWallet(wallet, job)).rejects.toThrow('Wallet or network changed')
})
