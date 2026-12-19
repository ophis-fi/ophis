import { MAX_VALID_TO_EPOCH } from '@cowprotocol/common-utils'

import { isOphisOrderbook, parseSchedule, waitTiming } from './schedule.service'

const schedule = { hosted: false, intervalSeconds: 300, nextBatch: 1797550500, nextBatchValidTo: 1797550860 }

it('uses the hosted deadline only on CoW schedules and rejects a substituted network', () => {
  const hosted = parseSchedule(schedule, 1)
  expect(hosted?.hosted).toBe(true)
  expect(hosted && waitTiming(hosted, 1797550272)).toEqual({
    batch: schedule.nextBatch,
    validTo: schedule.nextBatchValidTo + 30 + (1797550272 % 30),
  })
  expect(parseSchedule({ ...schedule, chainId: 10 }, 1)).toBeNull()
})

it('accepts only an Ophis endpoint for the requested network', () => {
  expect(isOphisOrderbook('https://optimism-mainnet.ophis.fi', 10)).toBe(true)
  expect(isOphisOrderbook('https://robinhood-mainnet.ophis.fi/', 4663)).toBe(true)
  expect(isOphisOrderbook('https://arc-mainnet.ophis.fi', 5042)).toBe(true)
  expect(isOphisOrderbook('https://api.cow.fi/mainnet', 1)).toBe(false)
  expect(isOphisOrderbook('https://api.cow.fi/mainnet', 10)).toBe(false)
  expect(isOphisOrderbook('https://arc-mainnet.ophis.fi', 10)).toBe(false)
  expect(isOphisOrderbook('https://optimism-mainnet.ophis.fi.invalid', 10)).toBe(false)
  expect(parseSchedule({ ...schedule, chainId: 1 }, 10)).toBeNull()
  expect(parseSchedule(schedule, 10)).toBeNull()
})

it('binds the signed expiry to the next Ophis batch', () => {
  expect(parseSchedule({ ...schedule, chainId: 10 }, 10)).toEqual(schedule)
  expect(waitTiming(schedule, 1797550272)).toEqual({ batch: 1797550500, validTo: 1797550860 })
})

it('rolls both timestamps at the boundary, rejects stale clocks and rejects overflow', () => {
  const batch = schedule.nextBatch
  expect(waitTiming(schedule, batch - 1)?.batch).toBe(batch)
  expect(waitTiming(schedule, batch)).toEqual({ batch: batch + 300, validTo: batch + 660 })
  expect(waitTiming(schedule, batch + 301)).toBeNull()
  expect(waitTiming(schedule, batch - 500)).toBeNull()
  expect(waitTiming({ ...schedule, nextBatchValidTo: MAX_VALID_TO_EPOCH }, batch)).toBeNull()
})

it.each([
  null,
  {},
  ...[0, 0.3, -300, '300', Infinity].map((intervalSeconds) => ({ ...schedule, intervalSeconds })),
  { ...schedule, nextBatchValidTo: schedule.nextBatch },
  { ...schedule, nextBatchValidTo: MAX_VALID_TO_EPOCH + 1 },
])('rejects invalid scheduler data %j', (value) => {
  expect(parseSchedule(value && { ...value, chainId: 10 }, 10)).toBeNull()
})
