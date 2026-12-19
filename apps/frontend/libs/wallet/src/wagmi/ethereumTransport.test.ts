import { createPublicClient, encodeErrorResult, parseAbi } from 'viem'
import { mainnet } from 'viem/chains'

import { ethereumTransport } from './ethereumTransport'

it('preserves the decoded revert from the ethers RPC wrapper', async () => {
  const abi = parseAbi(['function price() view returns (uint256)', 'error Unavailable(uint256)'])
  const data = encodeErrorResult({ abi, errorName: 'Unavailable', args: [7n] })
  const error = Object.assign(new Error('execution reverted'), { code: 3, data })
  const send = jest
    .fn()
    .mockRejectedValue(Object.assign(new Error('processing response error'), { code: 'SERVER_ERROR', error }))
  const client = createPublicClient({ chain: mainnet, transport: ethereumTransport({ send }) })
  await expect(
    client.readContract({ address: '0x1111111111111111111111111111111111111111', abi, functionName: 'price' }),
  ).rejects.toMatchObject({
    cause: { name: 'ContractFunctionRevertedError', data: { errorName: 'Unavailable', args: [7n] } },
  })
  expect(send).toHaveBeenCalledTimes(1)
})

it('does not multiply provider retries for a throttled gas price request', async () => {
  const send = jest
    .fn()
    .mockRejectedValue(Object.assign(new Error('rate limit'), { code: 'SERVER_ERROR', status: 429 }))
  const client = createPublicClient({ chain: mainnet, transport: ethereumTransport({ send }) })
  await expect(client.getGasPrice()).rejects.toThrow('rate limit')
  expect(send).toHaveBeenCalledTimes(1)
})
