/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://swap.ophis.fi/"}
 */
import { JsonRpcProvider } from '@ethersproject/providers'

import { ETHEREUM_GATEWAY, ETHEREUM_READ_FALLBACK, EthereumReadProvider } from './EthereumReadProvider'

const archiveUrl = 'https://archive.example.org'
const call = [{ to: '0x1111111111111111111111111111111111111111', data: '0x' }, 'latest']

afterEach(() => {
  jest.restoreAllMocks()
})

it('uses the swap gateway for mainnet without handing it to wallets or other chains', () => {
  jest.replaceProperty(process, 'env', { ...process.env, REACT_APP_NETWORK_URL_1: ETHEREUM_GATEWAY })
  jest.isolateModules(() => {
    const { getRpcProvider, RPC_URLS, WALLET_RPC_URLS } = require('./networks')
    expect(RPC_URLS[1]).toBe(ETHEREUM_GATEWAY)
    expect(getRpcProvider(1).connection.url).toBe(ETHEREUM_GATEWAY)
    expect(getRpcProvider(10).connection.url).not.toBe(ETHEREUM_GATEWAY)
    expect(Object.values(WALLET_RPC_URLS)).not.toContain(ETHEREUM_GATEWAY)
  })
})

it.each([
  ['eth_call', call, ETHEREUM_GATEWAY],
  ['eth_getCode', ['0x1234', 'latest'], ETHEREUM_GATEWAY],
  ['eth_getBalance', ['0x1234', 'latest'], ETHEREUM_GATEWAY],
  ['eth_call', [call[0], '0x1000'], archiveUrl],
  ['eth_getStorageAt', ['0x1234', '0x0', { blockNumber: '0x1' }], archiveUrl],
  ['eth_getLogs', [{}], archiveUrl],
  ['eth_getTransactionByHash', ['0x1'], archiveUrl],
  ['eth_getTransactionReceipt', ['0x1'], archiveUrl],
] as const)('routes %s %j to the appropriate endpoint', async (method, params, endpoint) => {
  const send = jest.spyOn(JsonRpcProvider.prototype, 'send').mockResolvedValue('0x0')
  await expect(new EthereumReadProvider(archiveUrl).send(method, [...params])).resolves.toBe('0x0')
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.instances[0]).toMatchObject({ connection: { url: endpoint } })
  expect(send).toHaveBeenCalledWith(method, params)
})

it.each([
  { code: 'TIMEOUT' },
  { code: 'SERVER_ERROR', status: 408 },
  { code: 'SERVER_ERROR', status: 429 },
  { code: 'SERVER_ERROR', status: 503 },
  { code: 'SERVER_ERROR', reason: 'missing response' },
  {
    code: 'SERVER_ERROR',
    reason: 'processing response error',
    error: { code: -32005, message: 'RPC rate or quota limit reached' },
  },
  { code: 'SERVER_ERROR', reason: 'processing response error', error: { code: -32000, message: 'request timed out' } },
])('retries a failed latest read once on PublicNode for %j', async (failure) => {
  const send = jest.spyOn(JsonRpcProvider.prototype, 'send').mockRejectedValueOnce(failure).mockResolvedValue('0x1')
  await expect(new EthereumReadProvider(archiveUrl).send('eth_call', call)).resolves.toBe('0x1')
  expect(send.mock.instances).toMatchObject([
    { connection: { url: ETHEREUM_GATEWAY } },
    { connection: { url: ETHEREUM_READ_FALLBACK } },
  ])
  expect(send).toHaveBeenNthCalledWith(2, 'eth_call', call)
})

it.each([
  ['eth_call', { code: 'SERVER_ERROR', reason: 'processing response error', error: { code: 3 } }],
  ['eth_call', { code: 'SERVER_ERROR', error: { code: -32005, message: 'execution reverted', data: '0x1234' } }],
  ['eth_call', { code: 'SERVER_ERROR', error: { code: 3, message: 'RPC rate or quota limit reached' } }],
  ['eth_call', { code: 'SERVER_ERROR', error: { code: -32602, message: 'invalid RPC parameters' } }],
  [
    'eth_sendRawTransaction',
    { code: 'SERVER_ERROR', error: { code: -32005, message: 'RPC rate or quota limit reached' } },
  ],
  ['eth_getBalance', { code: 'SERVER_ERROR', status: 403 }],
  ['eth_sendRawTransaction', { code: 'TIMEOUT' }],
  ['personal_sign', { code: 'TIMEOUT' }],
  ['eth_getLogs', { code: 'TIMEOUT' }],
] as const)('never retries %s on %j', async (method, failure) => {
  const send = jest.spyOn(JsonRpcProvider.prototype, 'send').mockRejectedValue(failure)
  await expect(new EthereumReadProvider(archiveUrl).send(method, call)).rejects.toBe(failure)
  expect(send).toHaveBeenCalledTimes(1)
})
