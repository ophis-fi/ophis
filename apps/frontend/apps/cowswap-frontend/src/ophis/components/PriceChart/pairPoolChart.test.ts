import { readCandles } from './pairPoolChart'
it('displays ordered candles from the selected period, with real highs and lows', () => {
  const valid = [120, 10, 12, 9, 11, 50]
  expect(
    readCandles([[5, 10, 12, 9, 10, 100], valid, valid, [115, 10, 7, 9, 11, 0], [200, 9, 12, 8, 10, 100]], 100, 130),
  ).toEqual([{ time: 120, value: 11, high: 12, low: 9 }])
})
