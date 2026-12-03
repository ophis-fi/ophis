import { atom } from 'jotai'

import { getOrderIntentDecoder, readOphisOrderAccount, solanaAddress } from '@ophis/solana-sdk'

import { lookupMissingCreation, visibleNativeSolanaOrdersAtom, type SolanaOrderResult } from './orders.atoms'
import { updateSavedSolanaOrderAtom, type SavedNativeSolanaOrder } from './orderStorage.atoms'

import { checkAtomicReceipt, savedTerminalReceipt } from '../services/atomicReceipt.service'

import type { OphisSolanaConfig } from 'entities/solana'

export const recordTerminalReceiptAtom = atom(
  null,
  async (_get, set, order: SavedNativeSolanaOrder, status: SolanaOrderResult['status'] | undefined) => {
    const { signature } = order
    if (
      order.walletCosts?.jitoTipLamports &&
      signature &&
      !savedTerminalReceipt(order) &&
      (status === 'fulfilled' || status === 'failed' || status === 'unconfirmed')
    ) {
      await set(updateSavedSolanaOrderAtom, order.uid, (saved) =>
        saved?.signature === signature && saved.genesis === order.genesis
          ? { ...saved, terminalReceipt: { signature, status } }
          : undefined,
      )
    }
  },
)

export const reconcileAtomicReceiptAtom = atom(null, async (_get, set, order: SavedNativeSolanaOrder) => {
  const receipt = await checkAtomicReceipt(order)
  await set(recordTerminalReceiptAtom, order, receipt.status)
  return receipt
})

function spendsNativeSol(order: SavedNativeSolanaOrder): boolean {
  return order.executionMode === 'walletAtomic' && BigInt(order.walletCosts?.nativeWrapRent ?? '0') > 0n
}

function usesSameSource(saved: SavedNativeSolanaOrder, source: string, nativeSale: boolean): boolean {
  if (saved.reclaimed || savedTerminalReceipt(saved)) return false
  const intent = getOrderIntentDecoder().decode(Uint8Array.from(saved.intent))
  if (saved.walletCosts?.jitoTipLamports === undefined && Date.now() >= intent.validTo * 1000) return false
  return intent.sellTokenAccount === source || (nativeSale && spendsNativeSol(saved))
}

export const checkPendingOrdersAtom = atom(
  null,
  async (
    get,
    set,
    rpc: string,
    config: OphisSolanaConfig,
    sellTokenAccount: string,
    nativeSale: boolean,
  ): Promise<void> => {
    const live = get(visibleNativeSolanaOrdersAtom).filter((saved) =>
      usesSameSource(saved, sellTokenAccount, nativeSale),
    )
    for (const saved of live) {
      if (saved.executionMode === 'walletAtomic' && saved.creationLifetime) {
        const state = await set(reconcileAtomicReceiptAtom, saved)
        if (state.status === 'pending')
          throw Error('Your previous swap is still pending. Check its receipt before submitting another.')
        continue
      }
      const { account: current } = await readOphisOrderAccount(
        rpc,
        config.genesis,
        config.program,
        saved.uid,
        solanaAddress(saved.orderPda),
      )
      const pending = current
        ? !current.cancelled && current.amountWithdrawn < current.intent.sellAmount
        : saved.creationLifetime && (await lookupMissingCreation(saved)) === 'pending'
      if (pending)
        throw Error('This token account has a pending order. Let it finish or cancel it before placing another.')
    }
  },
)
