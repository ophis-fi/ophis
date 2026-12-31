const url = 'https://hyperevm.ophis.fi'
const originalEnv = process.env

afterEach(() => {
  process.env = originalEnv
  jest.restoreAllMocks()
  jest.resetModules()
})

it.each([false, true])('pins the HyperEVM orderbook and native currency when enabled=%s', async (enabled) => {
  process.env = {
    ...originalEnv,
    REACT_APP_ORDER_BOOK_URLS: JSON.stringify({ 999: 'https://stale.example.org' }),
    REACT_APP_HYPEREVM_ENABLED: String(enabled),
    REACT_APP_HYPEREVM_ORDERBOOK_URL: url,
    REACT_APP_HYPEREVM_SUPERVISED: 'false',
    REACT_APP_HYPEREVM_PREVIEW: 'false',
  }
  const { getOrder } = require('../api/operator/operatorApi')
  const { EXPLORER_SUPPORTED_CHAIN_IDS } = require('../const/supportedChains')
  const { WRAPPED_NATIVE_ADDRESS, NATIVE_TOKEN_PER_NETWORK } = require('../const')
  const request = jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    text: async () => '{}',
    json: async () => ({}),
  } as Response)
  expect(EXPLORER_SUPPORTED_CHAIN_IDS.includes(999)).toBe(enabled)
  if (!enabled) {
    expect(NATIVE_TOKEN_PER_NETWORK[999]).toBeUndefined()
    await expect(getOrder({ networkId: 999, orderId: 'order-id' })).rejects.toThrow('HyperEVM is disabled')
    expect(request).not.toHaveBeenCalled()
    return
  }
  expect(NATIVE_TOKEN_PER_NETWORK[999]).toMatchObject({ symbol: 'HYPE', decimals: 18 })
  expect(WRAPPED_NATIVE_ADDRESS[999]).toBe('0x5555555555555555555555555555555555555555')
  await getOrder({ networkId: 999, orderId: 'order-id' })
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls[0]?.[0]).toBe(`${url}/api/v1/orders/order-id`)
})
