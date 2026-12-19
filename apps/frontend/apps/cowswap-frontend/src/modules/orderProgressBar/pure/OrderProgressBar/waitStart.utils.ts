import { Order, OrderStatus } from 'legacy/state/orders/actions'

export function getWaitStart(order?: Order): number | undefined {
  if (
    !order ||
    order.isCancelling ||
    order.isUnfillable ||
    ![OrderStatus.PENDING, OrderStatus.SCHEDULED].includes(order.status)
  )
    return
  const api = order.apiAdditionalInfo as
    | { ophisValidFrom?: number | null; waitForCow?: boolean; validFrom?: number }
    | undefined
  const assigned = api?.waitForCow === true ? api.validFrom : api?.ophisValidFrom
  return typeof assigned === 'number' && Number.isSafeInteger(assigned) ? assigned : order.ophisWaitBatch
}
