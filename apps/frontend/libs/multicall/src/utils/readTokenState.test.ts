import { ARC_CHAIN_ID } from '@cowprotocol/common-const'
import { JsonRpcProvider } from '@ethersproject/providers'

import { readTokenState } from './readTokenState.utils'

const wallet = new JsonRpcProvider(undefined, 1)

beforeEach(() => {
  jest.spyOn(JsonRpcProvider.prototype, 'getNetwork').mockResolvedValue({ chainId: 1, name: 'mainnet' })
})

afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

it('accepts zero without retrying', async () => {
  const read = jest.fn().mockResolvedValue(0)
  await expect(readTokenState(wallet, 1, read)).resolves.toBe(0)
  expect(read).toHaveBeenCalledTimes(1)
})

it('recovers a stalled wallet read through a different provider', async () => {
  jest.useFakeTimers()
  const read = jest
    .fn()
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce(7)
  const result = readTokenState(wallet, 1, read)
  await jest.advanceTimersByTimeAsync(4000)
  await expect(result).resolves.toBe(7)
  expect(read.mock.calls[0][0]).toBe(wallet)
  expect(read.mock.calls[1][0]).not.toBe(wallet)
})

it('reports failure if neither provider can read the balance', async () => {
  const read = jest.fn().mockRejectedValue(new Error('offline'))
  await expect(readTokenState(wallet, 1, read)).rejects.toThrow('offline')
  expect(read).toHaveBeenCalledTimes(2)
})

it('rejects a different chain before reading', async () => {
  const read = jest.fn()
  await expect(readTokenState(wallet, 10, read)).rejects.toThrow('network mismatch')
  expect(read).not.toHaveBeenCalled()
})

it.each([
  [1, false],
  [ARC_CHAIN_ID, true],
] as const)('does not replay the full list or Arc reads on chain %i', async (chainId, retry) => {
  jest.mocked(wallet.getNetwork).mockResolvedValue({ chainId, name: 'test' })
  const read = jest.fn().mockRejectedValue(new Error('offline'))
  await expect(readTokenState(wallet, chainId, read, retry)).rejects.toThrow('offline')
  expect(read).toHaveBeenCalledTimes(1)
})
