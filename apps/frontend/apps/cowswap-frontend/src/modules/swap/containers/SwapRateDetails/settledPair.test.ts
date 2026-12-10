import { fetchSettledPair } from './settledPair.service'

const sell = '0x' + '1'.repeat(40)
const buy = '0x' + '2'.repeat(40)
const solver = '0x' + '3'.repeat(40)
const second = '0x' + '4'.repeat(40)
const txHash = '0x' + '5'.repeat(64)
const id = '0x' + '6'.repeat(112)
const order = { id, sellToken: sell, buyToken: buy, sellAmount: '1000000', buyAmount: '2000000' }
const trade = { ...order, orderUid: id, txHash }
const winner = { solverAddress: solver, txHash, isWinner: true, filteredOut: false, orders: [order] }
const runner = { solverAddress: second, txHash: null, isWinner: false, filteredOut: false, orders: [order] }
const read = (): ReturnType<typeof fetchSettledPair> =>
  fetchSettledPair('https://orderbook.test', sell, buy, new AbortController().signal)
const request = jest.fn()
const original = global.fetch
beforeEach(() => {
  request.mockReset()
  global.fetch = request
})
afterAll(() => {
  global.fetch = original
})
function serve(payload: unknown): void {
  request.mockResolvedValueOnce({ status: 200, ok: true, json: async () => payload })
}

it('keeps equally priced bids from distinct addresses separate when the status only names a lane', async () => {
  serve({ auctionId: 0, solutions: [runner, winner] })
  serve([trade])
  serve({
    type: 'traded',
    value: [{ solver: 'venue', executedAmounts: { sell: order.sellAmount, buy: order.buyAmount } }],
  })
  const result = await read()
  expect(result?.bids.map((b) => [b.solver, b.settled])).toEqual([
    [solver, true],
    [second, false],
  ])
  expect(result?.txHash).toBe(txHash)
})

it.each([
  { txHash: '0x' + '7'.repeat(64) },
  { orderUid: '0x' + '7'.repeat(112) },
  { sellToken: buy },
  { buyToken: sell },
  { sellAmount: '999999' },
  { buyAmount: '999999' },
])('rejects a fill that disagrees with the winning bid: %p', async (difference) => {
  serve({ auctionId: 0, solutions: [winner] })
  serve([{ ...trade, ...difference }])
  expect(await read()).toBeNull()
})

it('only checks the selected direction and bounds the history to five batches', async () => {
  for (let n = 10; n >= 6; n--)
    serve({ auctionId: n, solutions: [{ ...winner, orders: [{ ...order, sellToken: buy, buyToken: sell }] }] })
  expect(await read()).toBeNull()
  expect(request.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['latest', '9', '8', '7', '6'])
})

it('shows each solver’s lowest sell amount for the same exact output', async () => {
  serve({
    auctionId: 0,
    solutions: [
      winner,
      { ...runner, orders: [{ ...order, sellAmount: '1100000' }] },
      { ...runner, orders: [{ ...order, sellAmount: '1050000' }] },
    ],
  })
  serve([trade])
  serve({ type: 'traded', value: [] })
  const result = await read()
  expect(result?.bids.map((b) => b.sellAmount)).toEqual(['1000000', '1050000'])
})

it('excludes disqualified bids before selecting a solver’s best offer', async () => {
  const eligible = { ...runner, orders: [{ ...order, buyAmount: '1800000' }] }
  const rejected = { ...runner, filteredOut: true, orders: [{ ...order, buyAmount: '8000000' }] }
  serve({ auctionId: 0, solutions: [winner, rejected, eligible] })
  serve([trade])
  serve(null)
  const result = await read()
  expect(result?.bids.map((b) => b.buyAmount)).toEqual(['2000000', '1800000'])
})
