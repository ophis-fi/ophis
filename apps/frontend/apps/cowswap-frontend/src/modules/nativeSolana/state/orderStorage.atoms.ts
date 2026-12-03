import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

export interface SavedNativeSolanaOrder {
  uid: string
  executionMode?: 'walletAtomic'
  walletCosts?: {
    networkFee: string
    jitoTipLamports?: string
    orderRent: string
    nativeWrapRent?: string
    solverInputRent?: string
    maxProtocolFeeLamports?: string
  }
  owner: string
  program: string
  genesis: string
  orderPda: string
  createdBy: string
  intent: number[]
  signature: string | null
  terminalReceipt?: { signature: string; status: 'fulfilled' | 'failed' | 'unconfirmed' }
  creationLifetime?: { height: string; requestedAt: number; blockhash?: string }
  reclaimed: boolean
  walletAction?: {
    reclaim: boolean
    signature: string | null
    lastHeight: string
    observedSlot?: string
    status: 'pending' | 'confirmed' | 'failed' | 'expired'
  }
}

// Only public order data is persisted, including the exact intent needed after a reload.
export const SOLANA_ORDERS_STORAGE_KEY = 'ophisSolanaOrders:v0'
export const savedNativeSolanaOrdersAtom = atomWithStorage<Record<string, SavedNativeSolanaOrder>>(
  SOLANA_ORDERS_STORAGE_KEY,
  {},
)
const receiptStorageError =
  'Browser storage could not save the protected swap receipt. The signed swap has not been submitted.'

function readSavedOrders(): Record<string, SavedNativeSolanaOrder> {
  const disk = JSON.parse(window.localStorage.getItem(SOLANA_ORDERS_STORAGE_KEY) ?? '{}')
  if (!disk || typeof disk !== 'object' || Array.isArray(disk)) throw Error('Invalid saved orders.')
  return disk
}

export const updateSavedSolanaOrderAtom = atom(
  null,
  (
    get,
    set,
    uid: string,
    update: (previous?: SavedNativeSolanaOrder) => SavedNativeSolanaOrder | undefined,
    durable = false,
  ) => {
    const write = (): SavedNativeSolanaOrder | undefined => {
      let records = get(savedNativeSolanaOrdersAtom)
      try {
        records = { ...records, ...readSavedOrders() }
      } catch (error) {
        if (durable) throw Error(receiptStorageError, { cause: error })
      }
      const next = update(records[uid])
      if (!next) return
      try {
        set(savedNativeSolanaOrdersAtom, { ...records, [uid]: next })
        if (durable) {
          if (JSON.stringify(readSavedOrders()[uid]) !== JSON.stringify(next))
            throw Error('Receipt write did not persist.')
        }
      } catch (error) {
        if (durable) throw Error(receiptStorageError, { cause: error })
        throw error
      }
      return next
    }
    if (navigator.locks) return navigator.locks.request(SOLANA_ORDERS_STORAGE_KEY, write)
    if (durable) throw Error(receiptStorageError)
    return write()
  },
)
