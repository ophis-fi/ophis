/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:4319"}
 */
const originalEnv = process.env
const orderbook = 'https://hyperevm.ophis.fi'
const release = { REACT_APP_HYPEREVM_ENABLED: 'true', REACT_APP_HYPEREVM_ORDERBOOK_URL: orderbook }

function load(values: Record<string, string>): typeof import('./hyperevm.const') {
  jest.resetModules()
  process.env = {
    ...originalEnv,
    NODE_ENV: 'production',
    REACT_APP_HYPEREVM_PREVIEW: '',
    REACT_APP_HYPEREVM_SUPERVISED: '',
    REACT_APP_HYPEREVM_ENABLED: '',
    REACT_APP_HYPEREVM_ORDERBOOK_URL: '',
    ...values,
  }
  return require('./hyperevm.const')
}

afterEach(() => {
  process.env = originalEnv
})

it.each([
  release,
  { ...release, REACT_APP_HYPEREVM_SUPERVISED: 'true' },
  {},
  { REACT_APP_HYPEREVM_PREVIEW: 'true' },
  { ...release, REACT_APP_HYPEREVM_PREVIEW: 'true' },
  { ...release, REACT_APP_HYPEREVM_PREVIEW: 'true', REACT_APP_HYPEREVM_SUPERVISED: 'true' },
  { REACT_APP_HYPEREVM_ENABLED: 'true' },
  { REACT_APP_HYPEREVM_SUPERVISED: 'true' },
  { ...release, REACT_APP_HYPEREVM_ORDERBOOK_URL: orderbook + '.example.org' },
  { ...release, REACT_APP_HYPEREVM_ORDERBOOK_URL: 'http://127.0.0.1:18099' },
])('keeps the order path off until the signing flow ships %#', (settings) => {
  expect(load(settings).HYPEREVM_ENABLED_CHAIN_IDS).toEqual([])
  expect(require('./networks').WALLET_RPC_URLS[999]).toBeUndefined()
  expect(require('@cowprotocol/cow-sdk').ETH_FLOW_ADDRESSES[999]).toBeUndefined()
  expect(require('./common').getEthFlowContractAddresses('staging', 999)).toBeUndefined()
  expect(require('./tokens').STABLECOINS[999]).toBeUndefined()
})
