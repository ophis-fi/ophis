import { parseSolverBatch } from './useLatestSolverBatch'
jest.mock('cowSdk', () => ({ orderBookApi: { context: {} } }))
const address = '0x' + '12'.repeat(20)
const order = { id: '0x' + '34'.repeat(56), sellToken: address, buyToken: address, sellAmount: '20', buyAmount: '1000' }
const solution = { solverAddress: address, ranking: 2, isWinner: false, orders: [order] }
it('uses the published ranking and rejects malformed trades and solver identities', () => {
  const batch = parseSolverBatch({
    auctionId: 4,
    solutions: [
      solution,
      { ...solution, ranking: 1, isWinner: true, orders: [{ ...order, buyAmount: '9'.repeat(78) }] },
      { ...solution, solverAddress: [address] as unknown as string },
    ],
  })
  expect(batch?.solutions.map((s) => [s.ranking, s.isWinner, s.orders.length])).toEqual([
    [1, true, 0],
    [2, false, 1],
  ])
  expect(parseSolverBatch(null)).toBeNull()
})
