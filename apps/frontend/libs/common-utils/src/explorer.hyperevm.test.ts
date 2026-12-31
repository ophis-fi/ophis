/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:4319"}
 */
import { HYPEREVM_CHAIN_ID } from '@cowprotocol/common-const'

const originalEnv = process.env

function links(enabled: boolean, supervised = false): typeof import('./explorer') {
  jest.resetModules()
  process.env = {
    ...originalEnv,
    REACT_APP_HYPEREVM_ENABLED: String(enabled),
    REACT_APP_HYPEREVM_SUPERVISED: String(supervised),
    REACT_APP_HYPEREVM_ORDERBOOK_URL: 'https://hyperevm.ophis.fi',
    REACT_APP_HYPEREVM_PREVIEW: 'false',
    REACT_APP_EXPLORER_URL_DEV: 'https://explorer.ophis.fi',
  }
  return require('./explorer')
}

afterEach(() => {
  process.env = originalEnv
})

it.each([
  [false, 'https://explorer.ophis.fi'],
  [true, 'http://127.0.0.1:4319'],
] as const)('opens HyperEVM receipts on the matching Explorer with supervised=%s', (supervised, origin) => {
  const { getExplorerOrderLink, getExplorerAddressLink, getExplorerBaseUrl } = links(true, supervised)
  expect(getExplorerOrderLink(HYPEREVM_CHAIN_ID, 'uid')).toBe(origin + '/hyperevm/orders/uid')
  expect(getExplorerAddressLink(HYPEREVM_CHAIN_ID, 'owner')).toBe(origin + '/hyperevm/address/owner')
  expect(getExplorerBaseUrl(1)).toBe('https://explorer.ophis.fi')
})

it('keeps HyperEVM links disabled without the network', () => {
  const { getExplorerBaseUrl } = links(false)
  expect(() => getExplorerBaseUrl(HYPEREVM_CHAIN_ID)).toThrow('Unsupported Network')
})
