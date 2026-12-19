import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import {
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  getAddress,
  http,
  isHex,
  keccak256,
  TransactionReceiptNotFoundError,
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
    refundAccount(info.smartAccountAddress, terms.depositor),
    getAddress(terms.owner),
    getAddress(info.token.address),
    BigInt(info.amount),
  )
}

// Satora delegates the depositor address via EIP-7702. Never sign for a different balance holder.
function refundAccount(holder: string | undefined, depositor: string): Address {
  if (!holder || !areAddressesEqual(getAddress(holder), depositor)) throw Error('Unexpected refund account')
  return getAddress(holder)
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

async function checkChain(rpc: { getChainId(): Promise<number> }): Promise<void> {
  if ((await rpc.getChainId()) !== arbitrum.id) throw Error('Wrong network')
}

export async function sendRefund(vault: BitcoinVault, review: RefundTransfer): Promise<void> {
  const { id, from, to, token, amount, gas, gasPrice } = review
  const current = await inspectRefund(vault, id)
  const terms = vault.instructions[id]
  if (!terms) throw Error('Invalid refund')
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
  const rpc = createPublicClient({ chain: arbitrum, transport: http() })
  await checkChain(rpc)
  const signedRefund = await account.signTransaction({
    type: 'legacy',
    chainId: arbitrum.id,
    nonce: await rpc.getTransactionCount({ address: from, blockTag: 'pending' }),
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }),
    gas,
    gasPrice,
  })
  // Save the exact transaction before any RPC can accept it, even if its response is lost.
  const refundHash = keccak256(signedRefund)
  await vault.persist({ id, terms: { ...terms, refundHash, signedRefund } })
  await rpc.sendRawTransaction({ serializedTransaction: signedRefund })
}

export async function rebroadcastRefund(vault: BitcoinVault, id: string): Promise<void> {
  const terms = vault.instructions[id]
  if (!terms?.signedRefund || terms.refundConfirmed || keccak256(terms.signedRefund) !== terms.refundHash)
    throw Error('No signed refund')
  const rpc = createPublicClient({ chain: arbitrum, transport: http() })
  await checkChain(rpc)
  await rpc.sendRawTransaction({ serializedTransaction: terms.signedRefund })
}

export async function checkRefund(vault: BitcoinVault, id: string): Promise<void> {
  const terms = vault.instructions[id]
  if (!terms?.refundHash || terms.refundConfirmed) throw Error('No pending transfer')
  const rpc = createPublicClient({ chain: arbitrum, transport: http() })
  await checkChain(rpc)
  const receipt = await rpc.getTransactionReceipt({ hash: terms.refundHash }).catch((error: unknown) => {
    if (error instanceof TransactionReceiptNotFoundError) return null
    throw error
  })
  if (!receipt) return
  if (receipt.transactionHash.toLowerCase() !== terms.refundHash.toLowerCase()) throw Error('Unexpected receipt')
  const next = { ...terms }
  if (receipt.status === 'reverted') delete next.refundHash
  else if (receipt.status === 'success') next.refundConfirmed = true
  else throw Error('Unknown receipt')
  delete next.signedRefund
  await vault.persist({ id, terms: next })
}
