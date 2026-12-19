import { isBitcoinAddress } from '@cowprotocol/common-utils'
import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { getAddress, isHash, publicActions, type WalletClient } from 'viem'

import { matchesOrder, routeFor, verifiedOrder } from './bitcoinOrders.service'
import { payableInvoice } from './bitcoinRates.service'
import { assertWallet, bitcoinSigner } from './bitcoinWallet.service'

import type { BitcoinVault, Instruction } from './bitcoinVault.service'
import type { StoredSwap, SwapActions } from '@satora/swap'

export type BitcoinAction =
  | 'check_funding'
  | 'fund'
  | 'claim'
  | 'refund_unilateral'
  | 'refund_collaborative'
  | 'recover_cctp_claim'

function canFund(order: StoredSwap, instruction: Instruction): boolean {
  if (instruction.sellBtc || order.evmFundTxid || order.response.status !== 'pending') return false
  if (order.response.direction === 'evm_to_lightning' && !payableInvoice(instruction.recipient)) return false
  if (order.cctpBurnTxid) return true
  return !instruction.submitted && !!instruction.backupSaved
}

export function canRecoverBurn(order: StoredSwap, instruction: Instruction): boolean {
  return !!instruction.depositor && !order.evmFundTxid && ['pending', 'expired'].includes(order.response.status)
}

// The SDK tracker can still be reporting the action from before the last server refresh.
function validRefund(action: BitcoinAction, instruction: Instruction, order: StoredSwap): boolean {
  if (!action.startsWith('refund')) return true
  const refundable = [
    'clientfunded',
    'serverfunded',
    'clientfundedserverrefunded',
    'serverwontfund',
    'clientfundedtoolate',
    'clientinvalidfunded',
  ]
  if (!refundable.includes(order.response.status)) return false
  if (instruction.sellBtc) return instruction.rail === 'Bitcoin' && action === 'refund_unilateral'
  return !instruction.depositor || action !== 'refund_collaborative'
}

function canCheckFunding(order: StoredSwap, instruction: Instruction): boolean {
  return !instruction.sellBtc && !!instruction.submitted && !order.cctpBurnTxid && order.response.status === 'pending'
}

export function canAct(
  action: BitcoinAction,
  order: StoredSwap,
  instruction: Instruction,
  actions?: SwapActions,
): boolean {
  if (action === 'check_funding') return canCheckFunding(order, instruction)
  if (action === 'recover_cctp_claim') return canRecoverBurn(order, instruction)
  if (!validRefund(action, instruction, order)) return false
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
  if (!instruction) throw Error('Missing order')
  const order = await verifiedOrder(vault, id, instruction)
  if ((vault.restored && action === 'fund' && !order.cctpBurnTxid) || !canAct(action, order, instruction, current()))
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
  if (action === 'check_funding') return checkFunding(vault, id, instruction, wallet)
  if (sellBtc) return refundBitcoin(vault, id, action, refundAddress)
  if (instruction.depositor && action !== 'fund')
    return bridgeRecovery(vault, order, instruction, action, refundAddress)
  return executeEvm(vault, order, instruction, action, wallet)
}

async function checkFunding(
  vault: BitcoinVault,
  id: string,
  instruction: Instruction,
  wallet?: WalletClient,
): Promise<void> {
  const { owner, submitted } = instruction
  if (!wallet || !owner || !submitted || !isHash(submitted)) throw Error('Missing funding details')
  const chain = Number(routeFor(instruction).coin.chain)
  await assertWallet(wallet, owner, chain)
  const receipt = await wallet.extend(publicActions).getTransactionReceipt({ hash: submitted })
  await assertWallet(wallet, owner, chain)
  if (receipt.transactionHash.toLowerCase() !== submitted.toLowerCase()) throw Error('Unexpected receipt')
  if (receipt.status === 'reverted') await vault.clearRevertedFunding(id, submitted)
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
    onReverted: async (hash) => {
      if (refund || instruction.submitted !== hash) return
      await vault.clearRevertedFunding(id, hash)
    },
    onSent: async (hash) => {
      if (!refund) instruction.submitted = hash
      await vault.persist()
    },
  })
  if (action === 'fund') {
    const result = await client.fundSwap(id, signer, {
      funding: { maxSourceAmount: amount },
      onQuote: (q) => {
        if (q.sourceAmount !== amount || !areAddressesEqual(getAddress(q.sourceTokenAddress), getAddress(coin.tokenId)))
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
