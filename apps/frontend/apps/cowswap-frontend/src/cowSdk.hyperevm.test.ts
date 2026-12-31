/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://127.0.0.1:4319"}
 */
const originalEnv = process.env

afterEach(() => {
  process.env = originalEnv
  jest.resetModules()
})

it.each([
  [true, false],
  [true, true],
  [false, false],
])('uses Ophis solver labels only when HyperEVM is enabled=%s, supervised=%s', (enabled, supervised) => {
  process.env = {
    ...originalEnv,
    REACT_APP_ORDER_BOOK_URLS: JSON.stringify({ 999: 'https://stale.example.org' }),
    REACT_APP_HYPEREVM_ENABLED: String(enabled),
    REACT_APP_HYPEREVM_ORDERBOOK_URL: 'https://hyperevm.ophis.fi',
    REACT_APP_HYPEREVM_SUPERVISED: String(supervised),
    REACT_APP_HYPEREVM_PREVIEW: 'false',
  }
  const { solverRegistryEnvironment } = require('./cowSdk')
  expect(solverRegistryEnvironment(999)).toBe(enabled ? 'prod' : undefined)
  expect(solverRegistryEnvironment(10)).toBe('prod')
})
