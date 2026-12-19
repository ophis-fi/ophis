import { VAULT_CONTEXT, VAULT_KEY } from './bitcoinSwap.const'

import type { InMemorySwapStorage } from '@satora/swap'

// Recovery requires an uncached read under the Web Lock. Keep private records out of React state.
export function storedVault(): string | null {
  return localStorage.getItem(VAULT_KEY) ?? localStorage.getItem(VAULT_CONTEXT)
}

export function saveVault(previous: string | null, bytes: string): void {
  if (storedVault() !== previous) throw Error('Recovery data changed')
  localStorage.setItem(VAULT_KEY, bytes)
  // Retire the preview record only after the new encrypted snapshot is durable.
  if (previous !== null && localStorage.getItem(VAULT_CONTEXT) === previous) localStorage.removeItem(VAULT_CONTEXT)
}

// The SDK records the hash before waiting for a receipt. A timeout leaves both guards set.
export async function forgetFunding(memory: InMemorySwapStorage, id: string, hash: string): Promise<void> {
  const order = await memory.get(id)
  if (!order || (order.cctpBurnTxid && order.cctpBurnTxid !== hash)) throw Error('Funding changed')
  if (!order.evmFundTxid) return
  if (order.evmFundTxid.toLowerCase() !== hash.toLowerCase()) throw Error('Funding replaced')
  await memory.store({ ...order, evmFundTxid: undefined })
}
