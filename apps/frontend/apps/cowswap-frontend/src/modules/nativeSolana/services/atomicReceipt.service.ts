import { fetchOphisSolanaOrder, fetchOphisWalletActionReceipt } from '@ophis/solana-sdk'
import { OPHIS_SOLANA_CONFIG } from 'entities/solana'

import { balanceEndpoint } from './assets.service'

import type { SavedNativeSolanaOrder, SolanaOrderResult } from '../state/orders.atoms'

export function validAtomicOrder(order: Partial<SavedNativeSolanaOrder>): boolean {
  if (order.executionMode === undefined) return order.walletCosts === undefined
  if (
    order.executionMode !== 'walletAtomic' ||
    !order.creationLifetime ||
    !/^\d{1,20}$/.test(order.creationLifetime.height) ||
    (order.creationLifetime.blockhash !== undefined &&
      !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(order.creationLifetime.blockhash))
  )
    return false
  return validWalletCosts(order.walletCosts)
}

function validWalletCosts(costs: SavedNativeSolanaOrder['walletCosts']): boolean {
  if (!costs) return true
  const amounts = [
    costs.networkFee,
    costs.jitoTipLamports ?? '0',
    costs.orderRent,
    costs.nativeWrapRent ?? '0',
    costs.solverInputRent ?? '0',
    costs.maxProtocolFeeLamports ?? '0',
  ]
  return amounts.every(
    (value) => typeof value === 'string' && /^\d{1,20}$/.test(value) && BigInt(value) <= 0xffff_ffff_ffff_ffffn,
  )
}

async function lookupAtomicFill(order: SavedNativeSolanaOrder): Promise<SolanaOrderResult | undefined> {
  if (!OPHIS_SOLANA_CONFIG) return undefined
  const indexed = await fetchOphisSolanaOrder(OPHIS_SOLANA_CONFIG.api, order.uid).catch(() => undefined)
  if (indexed?.owner === order.owner && indexed.orderPda === order.orderPda && indexed.status === 'fulfilled')
    return indexed
  return undefined
}

async function readAtomicReceipt(order: SavedNativeSolanaOrder): Promise<SolanaOrderResult> {
  const rpc = balanceEndpoint(OPHIS_SOLANA_CONFIG)
  const lifetime = order.creationLifetime
  if (!rpc || !lifetime) throw Error('Wallet receipt service unavailable.')
  if (!order.signature) {
    const indexed = await lookupAtomicFill(order)
    if (indexed) return indexed
    if (Date.now() - lifetime.requestedAt < 90_000) return { status: 'pending' }
  }
  const { status } = await fetchOphisWalletActionReceipt(
    rpc,
    order.genesis,
    order.signature,
    BigInt(lifetime.height),
    order.walletCosts?.jitoTipLamports ? 'finalized' : 'confirmed',
    lifetime.blockhash,
  )
  return { status: status === 'confirmed' ? 'fulfilled' : status === 'expired' ? 'unconfirmed' : status }
}

export async function checkAtomicReceipt(order: SavedNativeSolanaOrder): Promise<SolanaOrderResult> {
  if (!order.signature || !order.walletCosts?.jitoTipLamports) return readAtomicReceipt(order)
  const key = `ophisSolanaFinalReceipt${order.genesis}For${order.uid}Tx${order.signature}:v0`
  try {
    const status = window.localStorage.getItem(key)
    if (status === 'fulfilled' || status === 'failed' || status === 'unconfirmed') return { status }
  } catch {
    return readAtomicReceipt(order)
  }
  const receipt = await readAtomicReceipt(order)
  if (receipt.status !== 'pending') {
    try {
      window.localStorage.setItem(key, receipt.status)
    } catch {
      // Storage is optional for confirmed outcomes. The next check can read the chain again.
    }
  }
  return receipt
}

function unsignedRecoveryInterval(order: SavedNativeSolanaOrder): number | false {
  return order.executionMode === 'walletAtomic' && !order.signature ? 60_000 : false
}

export function orderPollInterval(
  status: SolanaOrderResult['status'] | undefined,
  order: SavedNativeSolanaOrder | undefined,
  pastLifetimeWindow: boolean,
): number | false {
  if (!order) return false
  if (status === 'unconfirmed') return unsignedRecoveryInterval(order)
  if (status === 'pending') return order.signature ? 1500 : 5000
  if (status) return status === 'open' ? 4000 : false
  if (!order.signature && !order.creationLifetime) return false
  return pastLifetimeWindow ? 15000 : 4000
}
