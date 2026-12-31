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
  {},
  { REACT_APP_HYPEREVM_PREVIEW: 'true' },
  { ...release, REACT_APP_HYPEREVM_PREVIEW: 'true' },
  { ...release, REACT_APP_HYPEREVM_PREVIEW: 'true', REACT_APP_HYPEREVM_SUPERVISED: 'true' },
  { REACT_APP_HYPEREVM_ENABLED: 'true' },
  { REACT_APP_HYPEREVM_SUPERVISED: 'true' },
  { ...release, REACT_APP_HYPEREVM_ORDERBOOK_URL: orderbook + '.example.org' },
  { ...release, REACT_APP_HYPEREVM_ORDERBOOK_URL: 'http://127.0.0.1:18099' },
])('keeps the order path off for incomplete or untrusted configuration %#', (settings) => {
  expect(load(settings).HYPEREVM_ENABLED_CHAIN_IDS).toEqual([])
  expect(require('./networks').WALLET_RPC_URLS[999]).toBeUndefined()
  expect(require('@cowprotocol/cow-sdk').ETH_FLOW_ADDRESSES[999]).toBeUndefined()
  expect(require('./common').getEthFlowContractAddresses('staging', 999)).toBeUndefined()
  expect(require('./tokens').STABLECOINS[999]).toBeUndefined()
})

it('keeps the local quote adapter out of WalletConnect', () => {
  load({ NODE_ENV: 'development', REACT_APP_HYPEREVM_PREVIEW: 'true' })
  const { RPC_URLS, WALLET_RPC_URLS } = require('./networks')
  expect(RPC_URLS[999]).toBe('http://127.0.0.1:4319/api/hyperevm/rpc')
  expect(WALLET_RPC_URLS[999]).toBeUndefined()
})

it('configures the SDK to wrap native HYPE on the release chain', () => {
  const config = load(release)
  expect(require('./networks').WALLET_RPC_URLS[999]).toBe('https://rpc.hyperliquid.xyz/evm')
  expect(config.HYPEREVM_ORDERBOOK_URL).toBe(orderbook)
  const sdk = require('@cowprotocol/cow-sdk')
  expect(config.HYPEREVM_ENABLED_CHAIN_IDS).toEqual([999])
  expect(config.HYPEREVM_LOCAL).toBe(false)
  expect(config.HYPEREVM_TRADING).toBe(true)
  expect(sdk.ETH_FLOW_ADDRESSES[999]).toBe(config.HYPEREVM_FLOW)
  const { getEthFlowContractAddresses } = require('./common')
  expect(getEthFlowContractAddresses('prod', 999)).toBe(config.HYPEREVM_FLOW)
  expect(getEthFlowContractAddresses('staging', 999)).toBe(config.HYPEREVM_FLOW)
  expect(sdk.WRAPPED_NATIVE_CURRENCIES[999].address).toBe('0x5555555555555555555555555555555555555555')
})

it('keeps the supervised build on the fixed local origin with the regular trading path', () => {
  const config = load({ ...release, REACT_APP_HYPEREVM_SUPERVISED: 'true' })
  expect(config.HYPEREVM_ORDERBOOK_URL).toBe('http://127.0.0.1:4319')
  expect(require('./networks').WALLET_RPC_URLS[999]).toBe('https://rpc.hyperliquid.xyz/evm')
  expect(config.HYPEREVM_LOCAL).toBe(false)
  expect(config.HYPEREVM_TRADING).toBe(true)
})

it('uses HyperEVM USDC for dollar prices and recognizes both reference stables', () => {
  const { HYPEREVM_USDT0, HYPEREVM_USDC } = load(release)
  const { STABLECOINS, USDC } = require('./tokens')
  const { getAddressKey } = require('@cowprotocol/cow-sdk')
  expect(USDC[999]).toBe(HYPEREVM_USDC)
  expect(STABLECOINS[999]).toEqual(new Set([HYPEREVM_USDT0.address, HYPEREVM_USDC.address].map(getAddressKey)))
})
