import { bitcoinAction, canAct, canRecoverBurn, depositFor, type BitcoinAction } from './bitcoinActions.service'
import { createBitcoinOrder, routeFor, verifiedOrder } from './bitcoinOrders.service'
import { checkRefund, inspectRefund, rebroadcastRefund, sendRefund, type RefundTransfer } from './bitcoinRefund.service'
import { VAULT_CONTEXT } from './bitcoinSwap.const'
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
  canRebroadcast: boolean
  canResumePayment: boolean
  actions: BitcoinAction[]
  claimBefore?: number
  fee?: number
  deadline?: number | null
}

export type HistoryEntry = OrderView | { id: string; unverified: true }

export interface Session {
  restored: boolean
  create(estimate: BitcoinEstimate, recipient: string, owner?: string, wallet?: WalletClient): Promise<string>
  read(refresh?: boolean): Promise<HistoryEntry[]>
  checkRefund(id: string): Promise<void>
  rebroadcastRefund(id: string): Promise<void>
  resumePayment(id: string): Promise<void>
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

function unpaid(order: StoredSwap, terms: Instruction, current?: SwapActions): boolean {
  if (terms.submitted !== 'sent' || !current) return false
  if (terms.rail === 'Bitcoin' && current.observations?.clientHtlc !== 'absent') return false
  return !!depositFor(order, { ...terms, submitted: undefined }, current)
}

function paymentDeadline(r: StoredSwap['response']): number | undefined | null {
  if (r.direction === 'bitcoin_to_evm') return r.btc_refund_locktime
  if (r.direction === 'lightning_to_evm') return r.invoice_expires_at
  return 'evm_refund_locktime' in r ? r.evm_refund_locktime : undefined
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
  const actions = allowed(order, terms, restored, current)
  if (online && !restored && canAct('check_funding', order, terms)) actions.push('check_funding')
  return {
    id: order.swapId,
    terms: { ...terms, signedRefund: undefined },
    canRebroadcast: !!terms.signedRefund && !terms.refundConfirmed,
    route: routeFor(terms),
    actions,
    status: online ? status.replaceAll('_', ' ') : 'Offline. Check status again before taking action.',
    debit: r.source_amount,
    credit: r.target_amount,
    claimBefore: claimDeadline(r),
    fee: r.fee_sats,
    resume: !!order.cctpBurnTxid,
    burn: order.cctpBurnTxid,
    canRecover: online && canRecoverBurn(order, terms),
    canResumePayment: !restored && unpaid(order, terms, current),
    deposit: restored ? undefined : depositFor(order, terms, current),
    deadline: paymentDeadline(r),
  }
}

export function createBitcoinSession(vault: BitcoinVault, release: () => void): Session {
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
    checkRefund: (id) => checkRefund(vault, id),
    rebroadcastRefund: (id) => rebroadcastRefund(vault, id),
    async resumePayment(id) {
      const terms = instructions[id]
      if (!terms || restored) throw Error('Missing local order')
      await client.getSwap(id, { updateStorage: true })
      const order = await client.getStoredSwap(id)
      if (!order || order.swapId !== id || !unpaid(order, terms, actions.get(id))) throw Error('Payment not verified')
      await vault.persist({ id, terms: { ...terms, submitted: undefined } })
    },
    async mark(id, paid) {
      const terms = instructions[id]
      if (!terms || restored) throw Error('Missing local order')
      if (!paid) return vault.persist({ id, terms: { ...terms, backupSaved: true } })
      if (!terms.sellBtc || !terms.backupSaved || terms.submitted) throw Error('Unexpected payment')
      terms.submitted = 'sent'
      await vault.persist()
    },
    act: (id, action, wallet, refund) => bitcoinAction(vault, id, action, () => actions.get(id), wallet, refund),
    async read(refresh) {
      const views: HistoryEntry[] = []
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
        try {
          const order = await verifiedOrder(vault, id, terms)
          views.push(view(order, terms, restored, fresh, fresh ? actions.get(id) : undefined))
        } catch {
          views.push({ id, unverified: true })
        }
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
      .request(VAULT_CONTEXT, { ifAvailable: true }, async (lock) => {
        if (!lock) throw Error('Already open')
        const vault = await openVault(password, backup)
        try {
          await vault.client.startTracking()
          await new Promise<void>((release) => resolve(createBitcoinSession(vault, release)))
        } catch (error) {
          vault.close()
          throw error
        }
      })
      .catch(reject)
  })
}
