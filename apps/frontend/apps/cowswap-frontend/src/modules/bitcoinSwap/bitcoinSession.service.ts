import {
  bitcoinAction,
  canAct,
  canRecoverBurn,
  createBitcoinOrder,
  depositFor,
  matchesOrder,
  routeFor,
  type BitcoinAction,
} from './bitcoinOrders.service'
import { inspectRefund, sendRefund, type RefundTransfer } from './bitcoinRefund.service'
import { VAULT_KEY } from './bitcoinSwap.constants'
import { openVault, type BitcoinVault, type Instruction } from './bitcoinVault.service'

import type { BitcoinEstimate, BitcoinRoute } from './bitcoinRates.service'
import type { SwapActions, StoredSwap } from '@satora/swap'
import type { WalletClient } from 'viem'

export interface OrderView {
  id: string
  route: BitcoinRoute
  terms: Instruction
  status: string
  debit: string
  credit: string
  deposit?: string
  resume: boolean
  burn?: string
  canRecover: boolean
  actions: BitcoinAction[]
  claimBefore?: number
  fee?: number
  deadline?: number | null
}

export interface Session {
  restored: boolean
  create(estimate: BitcoinEstimate, recipient: string, owner?: string, wallet?: WalletClient): Promise<string>
  read(refresh?: boolean): Promise<OrderView[]>
  inspectRefund(id: string): Promise<RefundTransfer>
  sendRefund(review: RefundTransfer): Promise<void>
  backup(): Promise<string>
  mark(id: string, paid: boolean): Promise<void>
  act(id: string, action: BitcoinAction, wallet?: WalletClient, refund?: string): Promise<void>
  close(): void
}

function allowed(order: StoredSwap, terms: Instruction, restored: boolean, current?: SwapActions): BitcoinAction[] {
  const available: BitcoinAction[] = []
  if (!current) return available
  for (const a of current.actions) {
    if (a.id === 'recover_cctp_claim' || a.id === 'wait' || a.id === 'none') continue
    if (restored && a.id === 'fund' && !order.cctpBurnTxid) continue
    if (canAct(a.id, order, terms, current)) available.push(a.id)
  }
  return available
}
function statusText(status: string, current?: SwapActions): string {
  if (!current && status === 'pending') return 'Waiting for chain verification'
  const next = current?.actions.find((a) => a.recommended)
  return next?.id === 'none' ? next.outcome : next?.id === 'wait' ? next.waitingOn : status
}
function claimDeadline(r: StoredSwap['response']): number | undefined {
  if (r.direction === 'evm_to_bitcoin') return r.btc_refund_locktime
  if (r.direction === 'bitcoin_to_evm' || r.direction === 'lightning_to_evm') return r.evm_refund_locktime
  return
}

function view(
  order: StoredSwap,
  terms: Instruction,
  restored: boolean,
  online: boolean,
  current?: SwapActions,
): OrderView {
  const r = order.response
  const status = statusText(r.status, current)
  return {
    id: order.swapId,
    terms: { ...terms },
    route: routeFor(terms),
    actions: allowed(order, terms, restored, current),
    status: online ? status.replaceAll('_', ' ') : 'Offline. Check status again before taking action.',
    debit: r.source_amount,
    credit: r.target_amount,
    claimBefore: claimDeadline(r),
    fee: r.fee_sats,
    resume: !!order.cctpBurnTxid,
    burn: order.cctpBurnTxid,
    canRecover: canRecoverBurn(order, terms),
    deposit: restored ? undefined : depositFor(order, terms, current),
    deadline:
      r.direction === 'bitcoin_to_evm'
        ? r.btc_refund_locktime
        : r.direction === 'lightning_to_evm'
          ? r.invoice_expires_at
          : 'evm_refund_locktime' in r
            ? r.evm_refund_locktime
            : undefined,
  }
}

function session(vault: BitcoinVault, release: () => void): Session {
  const { client, instructions, restored } = vault
  const actions = new Map<string, SwapActions>()
  const offline = new Set<string>()
  const unsubscribe = client.subscribeToActions((id, state) => actions.set(id, state))
  return {
    restored,
    create: (...args) => createBitcoinOrder(vault, ...args),
    backup: vault.backup,
    inspectRefund: (id) => inspectRefund(vault, id),
    sendRefund: (review) => sendRefund(vault, review),
    async mark(id, paid) {
      const terms = instructions[id]
      if (!terms || restored) throw Error('Missing local order')
      if (paid) terms.submitted = 'sent'
      else terms.backupSaved = true
      await vault.persist()
    },
    act: (id, action, wallet, refund) => bitcoinAction(vault, id, action, () => actions.get(id), wallet, refund),
    async read(refresh) {
      const views: OrderView[] = []
      for (const [id, terms] of Object.entries(instructions).reverse()) {
        const state = actions.get(id)
        let fresh = !offline.has(id)
        if (refresh && state?.recommended !== 'none') {
          try {
            await client.getSwap(id, { updateStorage: true })
            offline.delete(id)
            fresh = true
          } catch {
            offline.add(id)
            fresh = false
          }
        }
        const order = await client.getStoredSwap(id)
        if (!order || !matchesOrder(order, terms)) throw Error('Unexpected order')
        views.push(view(order, terms, restored, fresh, fresh ? actions.get(id) : undefined))
      }
      return views
    },
    close() {
      unsubscribe()
      vault.close()
      release()
    },
  }
}

// A second tab must never reserve the same key index or race a funding request.
export function unlock(password: string, backup?: string): Promise<Session> {
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request(VAULT_KEY, { ifAvailable: true }, async (lock) => {
        if (!lock) throw Error('Already open')
        const vault = await openVault(password, backup)
        try {
          await vault.client.startTracking()
          await new Promise<void>((release) => resolve(session(vault, release)))
        } catch (error) {
          vault.close()
          throw error
        }
      })
      .catch(reject)
  })
}
