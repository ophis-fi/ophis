import { isBitcoinAddress } from '@cowprotocol/common-utils'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { invoicePaymentHash, toChainName, type StoredSwap } from '@satora/swap'

import {
  assets,
  coinId,
  coins,
  destinationValid,
  invoiceSats,
  routeBridge,
  type BitcoinEstimate,
  type BitcoinRoute,
} from './bitcoinRates.service'
import { QUOTE_TTL } from './bitcoinSwap.const'
import { assertWallet } from './bitcoinWallet.service'

import type { BitcoinVault, Instruction } from './bitcoinVault.service'
import type { WalletClient } from 'viem'

export function routeFor(instruction: Instruction): BitcoinRoute {
  const coin = coins.find((c) => coinId(c) === instruction.coin)
  if (!coin) throw Error('Unknown token')
  return { coin, rail: instruction.rail, sellBtc: instruction.sellBtc }
}

function sameAddress(a: string | undefined | null, b: string): boolean {
  return !!a && areAddressesEqual(a, b)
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
  if (!bridge) return false
  const symbol = bridge === 'LayerZero' ? 'USDT0' : 'USDC'
  return coins.some((token) => token.chain === '42161' && token.symbol === symbol && matches(token))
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
    areAddressesEqual(target, recipient) &&
    areAddressesEqual(r.target_btc_address, recipient)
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

export async function verifiedOrder(vault: BitcoinVault, id: string, terms: Instruction): Promise<StoredSwap> {
  const order = await vault.client.getStoredSwap(id)
  if (!order || order.swapId !== id || !matchesOrder(order, terms)) throw Error('Mismatched swap')
  return order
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
  await verifiedOrder(vault, id, instruction)
  await vault.persist({ id, terms: instruction })
  return id
}
