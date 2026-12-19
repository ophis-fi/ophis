import { Order, OrderStatus } from 'legacy/state/orders/actions'

import { getWaitStart } from './waitStart.utils'

const pending = { status: OrderStatus.PENDING, ophisWaitBatch: 300 } as Order

it('uses the fixed local batch until the order book assigns a start, including after reload', () => {
  const assigned = { ophisValidFrom: 600 }
  expect(getWaitStart(pending)).toBe(300)
  expect(getWaitStart({ ...pending, apiAdditionalInfo: { ...assigned, ophisValidFrom: null } } as Order)).toBe(300)
  expect(getWaitStart({ ...pending, apiAdditionalInfo: assigned } as Order)).toBe(600)
  expect(getWaitStart({ status: OrderStatus.PENDING, apiAdditionalInfo: assigned } as Order)).toBe(600)
  expect(getWaitStart({ ...pending, apiAdditionalInfo: { waitForCow: true, validFrom: 900 } } as Order)).toBe(900)
})

it('does not label generic scheduled orders, cancellations or settled orders as waiting', () => {
  expect(getWaitStart({ status: OrderStatus.SCHEDULED } as Order)).toBeUndefined()
  expect(getWaitStart({ ...pending, isCancelling: true })).toBeUndefined()
  expect(getWaitStart({ ...pending, isUnfillable: true })).toBeUndefined()
  expect(getWaitStart({ ...pending, status: OrderStatus.FULFILLED })).toBeUndefined()
  expect(getWaitStart({ status: OrderStatus.PENDING, apiAdditionalInfo: { validFrom: 300 } } as Order)).toBeUndefined()
})
