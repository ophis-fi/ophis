import { TENET_NETWORKS } from 'entities/tenet'
import { createPublicClient, custom, maxUint64, pad, zeroAddress, type PublicClient } from 'viem'

import { quoteTenet } from './tenet.service'

const [arb, polygon] = TENET_NETWORKS
const recipient = '0x1111111111111111111111111111111111111111'
const amount = 1000000000n
const input = { chainId: 42161, address: arb.USDT0.token, decimals: 6 }
const output = { chainId: 137, address: polygon.USDT0.token, decimals: 6 }
const request = { input, output, recipient, amount } as const

type TestClient = PublicClient & { getChainId: jest.Mock; getBlockNumber: jest.Mock; readContract: jest.Mock }

function client(
  local: typeof arb | typeof polygon,
  asset: 'USDT0' | 'XAUT0',
  overrides: Record<string, unknown> = {},
): TestClient {
  const remote = local === arb ? polygon : arb
  const responses: Record<string, unknown> = {
    token: local[asset].token,
    peers: pad(remote[asset].oft),
    approvalRequired: false,
    sharedDecimals: 6,
    decimals: 6,
    quoteOFT: [[1n, maxUint64], [], [amount, amount]],
    quoteSend: [17n, 0n],
    ...overrides,
  }

  return {
    ...createPublicClient({ transport: custom({ request: jest.fn() }) }),
    getChainId: jest.fn().mockResolvedValue(local.chainId),
    getBlockNumber: jest.fn().mockResolvedValue(BigInt(local.chainId)),
    readContract: jest
      .fn()
      .mockImplementation(async ({ functionName }: { functionName: string }) => responses[functionName]),
  }
}

it.each(['USDT0', 'XAUT0'] as const)('quotes %s in both directions with the full amount as minimum', async (asset) => {
  for (const [from, to] of [
    [arb, polygon],
    [polygon, arb],
  ]) {
    const source = client(from, asset)
    const destination = client(to, asset)
    const pair = {
      input: { chainId: from.chainId, address: from[asset].token, decimals: 6 },
      output: { chainId: to.chainId, address: to[asset].token, decimals: 6 },
    }
    const result = await quoteTenet({ ...request, ...pair }, source, destination)
    expect(result).toEqual({
      ...request,
      ...pair,
      nativeFee: 17n,
      received: amount,
      sourceBlock: BigInt(from.chainId),
      destinationBlock: BigInt(to.chainId),
    })
    const params = {
      dstEid: to.chainId === 137 ? 30109 : 30110,
      to: pad(recipient),
      amountLD: amount,
      minAmountLD: amount,
      extraOptions: '0x',
      composeMsg: '0x',
      oftCmd: '0x',
    }
    const contract = { address: from[asset].oft, blockNumber: BigInt(from.chainId) }
    expect(source.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ ...contract, functionName: 'quoteOFT', args: [params] }),
    )
    expect(source.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ ...contract, functionName: 'quoteSend', args: [params, false] }),
    )
    expect(destination.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: to[asset].oft, functionName: 'peers', args: [from.eid] }),
    )
  }
})

it.each([
  { input: { ...input, chainId: 1 } },
  { output: input },
  { output: { ...output, decimals: 18 } },
  { input: { ...input, address: arb.XAUT0.token } },
  { output: { ...output, address: polygon.USDT0.oft } },
  { recipient: zeroAddress },
  { recipient: '0x1234' as const },
  { amount: 0n },
  { amount: -1n },
  { amount: maxUint64 + 1n },
])('rejects invalid input %o before RPC', async (patch) => {
  const source = client(arb, 'USDT0')
  await expect(quoteTenet({ ...request, ...patch }, source, client(polygon, 'USDT0'))).rejects.toThrow()
  expect(source.getChainId).not.toHaveBeenCalled()
})

it.each([
  { token: polygon.XAUT0.token },
  { decimals: 18 },
  { approvalRequired: true },
  { sharedDecimals: 5 },
  { peers: pad(arb.XAUT0.oft) },
  { peers: '0x01' + pad(arb.USDT0.oft).slice(4) },
])('refuses destination drift %o', async (patch) => {
  await expect(quoteTenet(request, client(arb, 'USDT0'), client(polygon, 'USDT0', patch))).rejects.toThrow('deployment')
})

it.each([
  { quoteOFT: [[amount + 1n, maxUint64], [], [amount, amount]] },
  { quoteOFT: [[0n, amount - 1n], [], [amount, amount]] },
  { quoteOFT: [[0n, amount], [[1n, 'fee']], [amount, amount]] },
  { quoteOFT: [[0n, amount], [], [amount - 1n, amount]] },
  { quoteOFT: [[0n, amount], [], [amount, amount - 1n]] },
  { quoteSend: [1n, 1n] },
  { quoteSend: [0n, 0n] },
])('refuses inconsistent quotes %o', async (patch) => {
  await expect(quoteTenet(request, client(arb, 'USDT0', patch), client(polygon, 'USDT0'))).rejects.toThrow('TENET')
})

it('rejects a wrong RPC network and propagates outages', async () => {
  const source = client(arb, 'USDT0')
  await expect(quoteTenet(request, source, source)).rejects.toThrow('chain')
  source.getBlockNumber.mockRejectedValueOnce(new Error('offline'))
  await expect(quoteTenet(request, source, client(polygon, 'USDT0'))).rejects.toThrow('offline')
})

it('keeps the original selection across RPC reads at the uint64 boundary', async () => {
  const selection = { ...request, input: { ...input }, amount: maxUint64 }
  const source = client(arb, 'USDT0', { quoteOFT: [[1n, maxUint64], [], [maxUint64, maxUint64]] })
  const pending = quoteTenet(selection, source, client(polygon, 'USDT0'))
  selection.input.chainId = 1
  selection.amount = 0n
  await expect(pending).resolves.toMatchObject({ input, amount: maxUint64, received: maxUint64 })
})

it('rejects a mismatched source peer before requesting a fee', async () => {
  const source = client(arb, 'USDT0', { peers: pad(polygon.XAUT0.oft) })
  await expect(quoteTenet(request, source, client(polygon, 'USDT0'))).rejects.toThrow('deployment')
  expect(source.readContract).not.toHaveBeenCalledWith(expect.objectContaining({ functionName: 'quoteSend' }))
})

it.each([0n, 123n, 2n ** 128n - 1n])('binds destination gas %s to the same recipient in both quotes', async (drop) => {
  const source = client(arb, 'USDT0')
  await quoteTenet({ ...request, drop }, source, client(polygon, 'USDT0'))
  const extraOptions = drop ? '0x000301003102' + drop.toString(16).padStart(32, '0') + pad(recipient).slice(2) : '0x'
  for (const functionName of ['quoteOFT', 'quoteSend']) {
    const call = source.readContract.mock.calls.find(([read]) => read.functionName === functionName)
    expect(call?.[0].args[0]).toMatchObject({ to: pad(recipient), extraOptions })
  }
})

it.each([-1n, 2n ** 128n])('refuses invalid native drops before quoting fees', async (drop) => {
  const source = client(arb, 'USDT0')
  await expect(quoteTenet({ ...request, drop }, source, client(polygon, 'USDT0'))).rejects.toThrow('destination gas')
  expect(source.readContract).not.toHaveBeenCalledWith(expect.objectContaining({ functionName: 'quoteSend' }))
})
