import { createStore } from 'jotai'

import { savedNativeSolanaOrdersAtom, type SavedNativeSolanaOrder } from './orders.atoms'

export const uid = '0x' + '12'.repeat(32)
export const signature = '1'.repeat(64)
export const savedOrder: SavedNativeSolanaOrder = {
  uid,
  owner: 'owner',
  createdBy: 'owner',
  program: 'program',
  genesis: 'genesis',
  orderPda: 'pda',
  intent: new Array<number>(213).fill(13),
  signature: null,
  reclaimed: false,
}
export function ordersAfterReload(): Record<string, SavedNativeSolanaOrder> {
  const store = createStore()
  const unsubscribe = store.sub(savedNativeSolanaOrdersAtom, () => {})
  const orders = store.get(savedNativeSolanaOrdersAtom)
  unsubscribe()
  return orders
}
