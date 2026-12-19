import { isBitcoinAddress } from '@cowprotocol/common-utils'

import { invoicePaymentHash, toChainName, type StoredSwap, type SwapActions } from '@satora/swap'
import { getAddress, type WalletClient } from 'viem'

import {
  assets,
  coinId,
  coins,
  destinationValid,
  invoiceSats,
  payableInvoice,
  routeBridge,
  type BitcoinEstimate,
  type BitcoinRoute,
} from './bitcoinRates.service'
import { QUOTE_TTL } from './bitcoinSwap.constants'
import { assertWallet, bitcoinSigner } from './bitcoinWallet.service'

import type { BitcoinVault, Instruction } from './bitcoinVault.service'

export function routeFor(instruction: Instruction): BitcoinRoute {
  const coin = coins.find((c) => coinId(c) === instruction.coin)
  if (!coin) throw Error('Unknown token')
  return { coin, rail: instruction.rail, sellBtc: instruction.sellBtc }
}

function sameAddress(a: string | undefined | null, b: string): boolean {
  return !!a && a.toLowerCase() === b.toLowerCase()
}

function validAssets(r: StoredSwap['response'], route: BitcoinRoute): boolean {
  const { sellBtc, coin, rail } = route
  const stable = sellBtc ? r.target_token : r.source_token
  const btc = sellBtc ? r.source_token : r.target_token
  if (btc.chain !== rail || btc.decimals !== 8 || btc.token_id !== 'btc' || stable.decimals !== 6) return false
  const matches = (target: BitcoinRoute['coin']): boolean =>
    stable.chain === target.chain && sameAddress(stable.token_id, target.tokenId)
  if (matches(coin)) return true
  const bridge = routeBridge(route)
  const hub = bridge === 'LayerZero' ? coins[1]! : coins[0]!
  return !!bridge && matches(hub)
}

function validBridge(route: BitcoinRoute, chain?: string | null, token?: string | null): boolean {
  if (!routeBridge(route)) return !chain && !token
  return chain === toChainName(route.coin.chain) && sameAddress(token, route.coin.tokenId)
}

function checkBtcInput(order: StoredSwap, route: BitcoinRoute, recipient: string): boolean {
  const r = order.response
  if (r.direction !== 'bitcoin_to_evm' && r.direction !== 'lightning_to_evm') return false
  if (!sameAddress(order.targetAddress, recipient) || !sameAddress(r.target_evm_address, recipient)) return false
  if (!validBridge(route, r.bridge_target_chain, r.bridge_target_token_address)) return false
  if (r.direction === 'lightning_to_evm')
    return route.rail === 'Lightning' && invoiceSats(r.bolt11_invoice) === BigInt(r.source_amount)
  return route.rail === 'Bitcoin' && isBitcoinAddress(r.btc_htlc_address)
}

function checkEvmInput(order: StoredSwap, route: BitcoinRoute, recipient: string, depositor?: string): boolean {
  const r = order.response
  if (!depositor || (r.direction !== 'evm_to_bitcoin' && r.direction !== 'evm_to_lightning')) return false
  if (!validBridge(route, r.bridge_source_chain, r.bridge_source_token_address)) return false
  if (!sameAddress(order.evmFundingTerms?.depositor, depositor)) return false
  return validPayout(r, order.targetAddress, route, recipient)
}
function validPayout(
  r: StoredSwap['response'],
  target: string | undefined,
  route: BitcoinRoute,
  recipient: string,
): boolean {
  if (r.direction === 'evm_to_lightning')
    return (
      route.rail === 'Lightning' &&
      invoiceSats(recipient) === BigInt(r.target_amount) &&
      invoicePaymentHash(r.client_lightning_invoice) === invoicePaymentHash(recipient)
    )
  return (
    r.direction === 'evm_to_bitcoin' &&
    route.rail === 'Bitcoin' &&
    target === recipient &&
    r.target_btc_address === recipient
  )
}

function settlementChain(route: BitcoinRoute): number {
  return routeBridge(route) ? 42161 : Number(route.coin.chain)
}

export function matchesOrder(order: StoredSwap, instruction: Instruction): boolean {
  const r = order.response
  const route = routeFor(instruction)
  const { recipient, owner, debit, credit, depositor = owner } = instruction
  const chain = settlementChain(route)
  if (
    order.swapId !== r.id ||
    !('evm_chain_id' in r) ||
    r.evm_chain_id !== chain ||
    !['bitcoin', 'mainnet'].includes(r.network)
  )
    return false
  if (r.source_amount !== debit || r.target_amount !== credit || !validAssets(r, route)) return false
  return route.sellBtc ? checkBtcInput(order, route, recipient) : checkEvmInput(order, route, recipient, depositor)
}

async function verifyRequest(
  estimate: BitcoinEstimate,
  recipient: string,
  owner?: string,
  wallet?: WalletClient,
): Promise<boolean> {
  const { route, quote } = estimate
  const invoice = !route.sellBtc && route.rail === 'Lightning'
  if (!destinationValid(route, recipient) || (invoice && invoiceSats(recipient) !== BigInt(quote.net_target_amount)))
    throw Error('Check recipient')
  if (!route.sellBtc) {
    if (!owner || !wallet) throw Error('Connect a wallet')
    await assertWallet(wallet, owner, Number(route.coin.chain))
  }
  return invoice
}

function verifyAmounts(
  r: { source_amount: string; target_amount: string },
  estimate: BitcoinEstimate,
  invoice: boolean,
): void {
  if (![r.source_amount, r.target_amount].every((n) => typeof n === 'string' && /^[1-9]\d{0,26}$/.test(n)))
    throw Error('Invalid amount')
  if (invoice) {
    if (BigInt(r.source_amount) > estimate.budget || r.target_amount !== estimate.quote.net_target_amount)
      throw Error('Check invoice cost')
  } else if (r.source_amount !== estimate.quote.net_source_amount) throw Error('Debit changed')
}

async function bridgeDepositor(vault: BitcoinVault, id: string, inbound: boolean): Promise<string | undefined> {
  if (!inbound) return
  return (await vault.client.getSwapDepositorKey(id)).address
}

function validateId(vault: BitcoinVault, id: string): void {
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id) || vault.instructions[id]) throw Error('Invalid swap ID')
}

export async function createBitcoinOrder(
  vault: BitcoinVault,
  estimate: BitcoinEstimate,
  recipient: string,
  owner?: string,
  wallet?: WalletClient,
): Promise<string> {
  if (vault.restored) throw Error('Restored backups are for recovery only')
  const { route, at, quote } = estimate
  const { coin, sellBtc, rail } = route
  const invoice = await verifyRequest(estimate, recipient, owner, wallet)
  await vault.persist()
  if (Date.now() - at >= QUOTE_TTL || at > Date.now()) throw Error('Refresh this quote')
  const inbound = !sellBtc && coin.bridge === 'CCTP'
  const payer = sellBtc ? undefined : owner
  const result = await vault.client.createSwap({
    ...assets(route),
    ...(invoice
      ? { targetAmount: BigInt(quote.net_target_amount) }
      : { sourceAmount: BigInt(quote.net_source_amount) }),
    targetAddress: recipient,
    userAddress: payer,
    gasless: inbound,
  })
  const id = result.response.id
  validateId(vault, id)
  const order = await vault.client.getStoredSwap(id)
  verifyAmounts(result.response, estimate, invoice)
  const instruction: Instruction = {
    coin: coinId(coin),
    rail,
    sellBtc,
    recipient,
    owner: payer,
    depositor: await bridgeDepositor(vault, id, inbound),
    debit: result.response.source_amount,
    credit: result.response.target_amount,
  }
  if (!order || !matchesOrder(order, instruction)) throw Error('Mismatched swap')
  vault.instructions[id] = instruction
  await vault.persist()
  return id
}

export type BitcoinAction = 'fund' | 'claim' | 'refund_unilateral' | 'refund_collaborative' | 'recover_cctp_claim'

function canFund(order: StoredSwap, instruction: Instruction): boolean {
  if (instruction.sellBtc || order.evmFundTxid || order.response.status !== 'pending') return false
  if (order.response.direction === 'evm_to_lightning' && !payableInvoice(instruction.recipient)) return false
  if (order.cctpBurnTxid) return true
  return !instruction.submitted && !!instruction.backupSaved
}

export function canRecoverBurn(order: StoredSwap, instruction: Instruction): boolean {
  return !!instruction.depositor && !order.evmFundTxid && ['pending', 'expired'].includes(order.response.status)
}

function validRefund(action: BitcoinAction, instruction: Instruction): boolean {
  if (!instruction.sellBtc || !action.startsWith('refund')) return true
  return instruction.rail === 'Bitcoin' && action === 'refund_unilateral'
}

export function canAct(
  action: BitcoinAction,
  order: StoredSwap,
  instruction: Instruction,
  actions?: SwapActions,
): boolean {
  if (action === 'recover_cctp_claim') return canRecoverBurn(order, instruction)
  if (!validRefund(action, instruction)) return false
  if (instruction.depositor && action === 'refund_collaborative') return false
  if (!actions?.actions.some((a) => a.id === action && !a.blockedBy)) return false
  if (action === 'fund') return canFund(order, instruction)
  if (action === 'claim') return actions.observations?.serverHtlc === 'confirmed'
  return true
}

export function depositFor(order: StoredSwap, instruction: Instruction, actions?: SwapActions): string | undefined {
  const r = order.response
  if (
    !instruction.sellBtc ||
    !instruction.backupSaved ||
    instruction.submitted ||
    r.status !== 'pending' ||
    !matchesOrder(order, instruction)
  )
    return
  return currentDeposit(r, actions)
}

function currentDeposit(r: StoredSwap['response'], actions?: SwapActions): string | undefined {
  if (!actions) return
  const now = Date.now() / 1000
  if (
    r.direction === 'lightning_to_evm' &&
    actions.actions.some((a) => a.id === 'wait' && a.waitingOn === 'client_payment') &&
    Number(r.invoice_expires_at ?? Infinity) > now &&
    payableInvoice(r.bolt11_invoice)
  )
    return r.bolt11_invoice
  if (
    r.direction === 'bitcoin_to_evm' &&
    actions.actions.some((a) => a.id === 'fund' && !a.blockedBy) &&
    r.btc_refund_locktime > now + 3600
  )
    return r.btc_htlc_address
  return
}

export async function bitcoinAction(
  vault: BitcoinVault,
  id: string,
  action: BitcoinAction,
  current: () => SwapActions | undefined,
  wallet?: WalletClient,
  refundAddress?: string,
): Promise<void> {
  const { client } = vault
  const instruction = vault.instructions[id]
  await vault.persist()
  await client.getSwap(id, { updateStorage: true })
  const order = await client.getStoredSwap(id)
  if (
    (vault.restored && action === 'fund' && !order?.cctpBurnTxid) ||
    !order ||
    !instruction ||
    !matchesOrder(order, instruction) ||
    !canAct(action, order, instruction, current())
  )
    throw Error('Swap changed')
  return execute(vault, order, instruction, action, wallet, refundAddress)
}

async function execute(
  vault: BitcoinVault,
  order: StoredSwap,
  instruction: Instruction,
  action: BitcoinAction,
  wallet?: WalletClient,
  refundAddress?: string,
): Promise<void> {
  const { client } = vault
  const id = order.swapId
  const { sellBtc } = instruction
  if (action === 'claim') {
    const result = await client.claim(id, sellBtc ? {} : { destinationAddress: instruction.recipient })
    if (!result.success) throw Error('Claim pending')
    return
  }
  if (sellBtc) return refundBitcoin(vault, id, action, refundAddress)
  if (instruction.depositor && action !== 'fund')
    return bridgeRecovery(vault, order, instruction, action, refundAddress)
  return executeEvm(vault, order, instruction, action, wallet)
}

async function refundBitcoin(
  { client }: BitcoinVault,
  id: string,
  action: BitcoinAction,
  refundAddress?: string,
): Promise<void> {
  if (action !== 'refund_unilateral' || !refundAddress || !isBitcoinAddress(refundAddress))
    throw Error('Refund unavailable')
  const result = await client.refundSwap(id, { destinationAddress: refundAddress })
  if (!result.success || !result.broadcast) throw Error('Refund pending')
}

async function bridgeRecovery(
  vault: BitcoinVault,
  order: StoredSwap,
  instruction: Instruction,
  action: BitcoinAction,
  burn?: string,
): Promise<void> {
  const { client } = vault
  const id = order.swapId
  if (action === 'refund_unilateral') {
    await client.refundEvmSponsored(id)
    return
  }
  const hash = order.cctpBurnTxid ?? burn
  if (action !== 'recover_cctp_claim' || !instruction.owner || !hash || !/^0x[0-9a-f]{64}$/i.test(hash))
    throw Error('Invalid burn')
  await client.recoverCctpInboundSwap(id, instruction.owner, { burnTxHash: hash })
  instruction.submitted = hash
  await vault.persist()
}

async function executeEvm(
  vault: BitcoinVault,
  order: StoredSwap,
  instruction: Instruction,
  action: BitcoinAction,
  wallet?: WalletClient,
): Promise<void> {
  const { client } = vault
  const id = order.swapId
  const { coin } = routeFor(instruction)
  const { owner } = instruction
  if (!wallet || !owner) throw Error('Connect the original wallet')
  const refund = action === 'refund_unilateral' || action === 'refund_collaborative'
  await assertWallet(wallet, owner, Number(coin.chain))
  const amount = BigInt(order.response.source_amount)
  const signer = bitcoinSigner(wallet, {
    coin,
    owner,
    order,
    amount,
    refund: action !== 'fund',
    onSent: async (hash) => {
      if (!refund) instruction.submitted = hash
      await vault.persist()
    },
  })
  if (action === 'fund') {
    const result = await client.fundSwap(id, signer, {
      funding: { maxSourceAmount: amount },
      onQuote: (q) => {
        if (q.sourceAmount !== amount || getAddress(q.sourceTokenAddress) !== getAddress(coin.tokenId))
          throw Error('Funding amount changed')
      },
    })
    instruction.submitted = result.txHash
    await vault.persist()
  } else if (action === 'refund_collaborative') {
    await client.collabRefundEvmWithSigner(id, signer)
  } else {
    await client.refundEvmWithSigner(id, signer)
  }
}
