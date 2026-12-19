/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://swap.ophis.fi/"}
 */
import { JsonRpcProvider } from '@ethersproject/providers'

jest.mock('@cowprotocol/common-utils', () => ({ getCurrentChainIdFromUrl: () => 1 }))

afterEach(() => jest.restoreAllMocks())

test('can browse configured networks while RPCs are unavailable, without hiding read failures', async () => {
  const gateway = 'https://swap.ophis.fi/rpc'
  jest.replaceProperty(process, 'env', { ...process.env, REACT_APP_NETWORK_URL_1: gateway })
  const { networkConnection } = require('./network') as typeof import('./network')
  const { getRpcProvider } = require('@cowprotocol/common-const') as typeof import('@cowprotocol/common-const')
  const send = jest
    .spyOn(JsonRpcProvider.prototype, 'send')
    .mockRejectedValue(Object.assign(new Error('RPC unavailable'), { code: 'TIMEOUT' }))
  const { connector } = networkConnection

  for (const chainId of [1, 5042, 1]) {
    await connector.activate(chainId)
    expect(await connector.customProvider?.getNetwork()).toMatchObject({ chainId })
    if (chainId === 1) {
      expect(connector.customProvider).toBe(getRpcProvider(1))
      expect(connector.customProvider?.connection.url).toBe(gateway)
    }
  }
  expect(send).not.toHaveBeenCalled()

  await expect(connector.customProvider?.getBlockNumber()).rejects.toThrow('RPC unavailable')
  expect(send).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenCalledWith('eth_blockNumber', [])
})
