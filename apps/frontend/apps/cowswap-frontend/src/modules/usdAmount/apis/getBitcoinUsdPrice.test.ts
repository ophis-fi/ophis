import { getBitcoinUsdPrice } from './getDefillamaUsdPrice'

const mockFetch = jest.fn()
jest.mock('common/utils/fetch', () => ({ fetchWithRateLimit: () => (url: string) => mockFetch(url) }))

function respond(coin: unknown): void {
  mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ coins: { 'coingecko:bitcoin': coin } }) })
}

it('prices the quoted number of sats using the native BTC market price', async () => {
  respond({ symbol: 'BTC', price: 45000, timestamp: Math.floor(Date.now() / 1000) })
  const price = await getBitcoinUsdPrice()
  expect(mockFetch).toHaveBeenCalledWith('https://coins.llama.fi/prices/current/coingecko:bitcoin')
  expect(price?.multiply('109335').divide(100_000_000).toFixed(2)).toBe('49.20')
})

it('rejects stale, mismatched and unavailable BTC prices', async () => {
  const timestamp = Math.floor(Date.now() / 1000)
  for (const override of [
    { symbol: 'WBTC' },
    { price: 0 },
    { price: '45000' },
    { timestamp: timestamp - 901 },
    { timestamp: timestamp + 90 },
  ]) {
    respond({ symbol: 'BTC', price: 45000, timestamp, ...override })
    expect(await getBitcoinUsdPrice()).toBeNull()
  }
  respond(undefined)
  expect(await getBitcoinUsdPrice()).toBeNull()
  mockFetch.mockRejectedValueOnce(new Error('offline'))
  expect(await getBitcoinUsdPrice()).toBeNull()
})
