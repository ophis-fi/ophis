import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  formatEther,
  formatUnits,
  getAddress,
  http,
  isHex,
  type Address,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arbitrum } from 'viem/chains'

import { verifiedOrder } from './bitcoinOrders.service'

import type { BitcoinVault } from './bitcoinVault.service'

export interface RefundTransfer {
  id: string
  token: Address
  from: Address
  to: Address
  amount: bigint
  gas: bigint
  gasPrice: bigint
  label: string
  fee: string
}

// A sponsored timeout refund lands in the swap's own Arbitrum account.
export async function inspectRefund(vault: BitcoinVault, id: string): Promise<RefundTransfer> {
  const { client, instructions } = vault
  const terms = instructions[id]
  if (terms?.refundHash) throw Error('Refund already submitted')
  if (!terms?.owner || !terms.depositor) throw Error('Missing funding account')
  const info = await client.getRefundedEvmSwapContinuation(id)
  await verifiedOrder(vault, id, terms)
  if (!info.eligible || !info.token || !info.amount || info.token.chain !== '42161') throw Error('Refund unavailable')
  return priceTransfer(
    id,
    getAddress(terms.depositor),
    getAddress(terms.owner),
    getAddress(info.token.address),
    BigInt(info.amount),
  )
}

async function priceTransfer(
  id: string,
  from: Address,
  to: Address,
  token: Address,
  amount: bigint,
): Promise<RefundTransfer> {
  const rpc = createPublicClient({ chain: arbitrum, transport: http() })
  if (amount <= 0n || (await rpc.getChainId()) !== 42161) throw Error('Invalid refund')
  const [symbol, decimals, gas, gasPrice] = await Promise.all([
    rpc.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }),
    rpc.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
    rpc.estimateContractGas({
      address: token,
      abi: erc20Abi,
      functionName: 'transfer',
      args: [to, amount],
      account: from,
    }),
    rpc.getGasPrice(),
  ])
  return {
    id,
    from,
    to,
    amount,
    token,
    gas,
    gasPrice,
    label: formatUnits(amount, decimals) + ' ' + symbol,
    fee: formatEther(gas * gasPrice),
  }
}

export async function sendRefund(vault: BitcoinVault, review: RefundTransfer): Promise<void> {
  const { id, from, to, token, amount, gas, gasPrice } = review
  const terms = vault.instructions[id]
  if (!terms) throw Error('Invalid refund')
  await vault.persist()
  const current = await inspectRefund(vault, id)
  if (
    !areAddressesEqual(current.from, from) ||
    !areAddressesEqual(current.to, to) ||
    !areAddressesEqual(current.token, token) ||
    current.amount !== amount ||
    current.gas > gas ||
    current.gasPrice > gasPrice
  )
    throw Error('Refund changed')
  const { privateKey } = await vault.client.getSwapDepositorKey(id)
  if (!isHex(privateKey)) throw Error('Invalid depositor')
  const account = privateKeyToAccount(privateKey)
  if (!areAddressesEqual(account.address, from)) throw Error('Unexpected depositor')
  const wallet = createWalletClient({ chain: arbitrum, transport: http(), account })
  const hash = await wallet.writeContract({
    address: token,
    abi: erc20Abi,
    functionName: 'transfer',
    args: [to, amount],
    gas,
    gasPrice,
  })
  // A timeout after broadcast must never result in a second transfer.
  terms.refundHash = hash
  await vault.persist()
}

export async function checkRefund(vault: BitcoinVault, id: string): Promise<void> {
  const terms = vault.instructions[id]
  if (!terms?.refundHash || terms.refundConfirmed) throw Error('No pending transfer')
  const rpc = createPublicClient({ chain: arbitrum, transport: http() })
  if ((await rpc.getChainId()) !== arbitrum.id) throw Error('Wrong network')
  const receipt = await rpc.getTransactionReceipt({ hash: terms.refundHash })
  if (receipt.transactionHash.toLowerCase() !== terms.refundHash.toLowerCase()) throw Error('Unexpected receipt')
  const next = { ...terms }
  if (receipt.status === 'reverted') delete next.refundHash
  else if (receipt.status === 'success') next.refundConfirmed = true
  else throw Error('Unknown receipt')
  await vault.persist({ id, terms: next })
}
