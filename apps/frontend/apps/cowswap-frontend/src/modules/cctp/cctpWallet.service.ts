import { areAddressesEqual } from '@cowprotocol/cow-sdk'
import { appendOphisBaseBuilderCode } from '@cowprotocol/wallet-provider'

import { BaseError, encodeFunctionData, erc20Abi, type Address, type Hex, type WalletClient } from 'viem'

import { bridgeDelegate } from 'common/utils/bridgeWallet'

import { CCTP_ABI, MESSAGE_TRANSMITTER, cctpNetwork } from './cctp.const'
import {
  assertCctpQuote,
  cctpBurnData,
  cctpClient,
  readCctpFunds,
  verifyCctpNetwork,
  type CctpQuote,
} from './cctp.service'
import { cctpAsset, cctpService, cctpSpender, cctpToken } from './cctpAssets.const'
import { validateCctpMessage } from './cctpStatus.service'
import { assertCctpxQuote } from './cctpx.service'

function isUnknownChain(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 4902
}

export async function switchCctpChain(wallet: WalletClient, chainId: number): Promise<void> {
  const { chain } = cctpNetwork(chainId)
  try {
    await wallet.switchChain({ id: chain.id })
  } catch (error) {
    if (!isUnknownChain(error instanceof BaseError ? error.walk(isUnknownChain) : error)) throw error
    await wallet.addChain({ chain })
    await wallet.switchChain({ id: chain.id })
  }
}

export async function assertCctpWallet(wallet: WalletClient, owner: Address, chainId: number): Promise<void> {
  const [id, accounts] = await Promise.all([wallet.getChainId(), wallet.getAddresses()])
  if (id !== chainId || !accounts[0] || !areAddressesEqual(accounts[0], owner))
    throw new Error('Wallet account or network changed. Review the bridge again.')
}

async function prepareCctpCall(
  quote: CctpQuote,
  chainId: number,
  to: Address,
  data: Hex,
  burn: boolean,
): Promise<void> {
  const client = cctpClient(chainId)
  await verifyCctpNetwork(chainId, quote.asset, chainId === quote.source ? quote.destination : quote.source)
  const value = burn && quote.expanded ? BigInt(quote.expanded.feeTotalAmount) : 0n
  const [gas, gasPrice, balance] = await Promise.all([
    client.estimateGas({ account: quote.owner, to, data, value }),
    client.getGasPrice(),
    client.getBalance({ address: quote.owner }),
  ])
  const principal =
    burn && chainId === 5042 && (quote.asset ?? 'USDC') === 'USDC' ? BigInt(quote.amount) * 1_000_000_000_000n : 0n
  if (balance < value + principal + gas * gasPrice * 2n)
    throw new Error('Leave enough native currency to pay transaction gas')
}

async function verifyWalletCode(quote: CctpQuote): Promise<void> {
  const delegate = await bridgeDelegate(cctpClient, quote, (quote.asset ?? 'USDC') === 'USDC')
  if (delegate !== quote.delegate) throw new Error('Destination delegation changed. Refresh the quote.')
}

export async function approveCctp(
  wallet: WalletClient,
  quote: CctpQuote,
  assertCurrent: () => void = () => undefined,
): Promise<Hex | undefined> {
  assertCctpQuote(quote)
  await assertCctpWallet(wallet, quote.owner, quote.source)
  const { allowance, balance } = await readCctpFunds(quote)
  if (balance < BigInt(quote.amount)) throw new Error('Insufficient token balance')
  if (allowance >= BigInt(quote.amount)) return undefined
  const to = cctpToken(quote.source, quote.asset)
  const data = appendOphisBaseBuilderCode(
    encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [cctpSpender(quote.asset), BigInt(quote.amount)],
    }),
    quote.source,
  )
  await prepareCctpCall(quote, quote.source, to, data, false)
  await verifyWalletCode(quote)
  if (quote.expanded) assertCctpxQuote(quote.expanded, await cctpClient(quote.source).getBlock())
  assertCctpQuote(quote)
  await assertCctpWallet(wallet, quote.owner, quote.source)
  assertCurrent()
  return wallet.sendTransaction({ account: quote.owner, chain: cctpNetwork(quote.source).chain, to, data, value: 0n })
}

export async function burnCctp(
  wallet: WalletClient,
  quote: CctpQuote,
  beforeSignature: (nonce: number) => Promise<void>,
): Promise<Hex> {
  assertCctpQuote(quote)
  await assertCctpWallet(wallet, quote.owner, quote.source)
  const { allowance, balance } = await readCctpFunds(quote)
  if (allowance < BigInt(quote.amount) || balance < BigInt(quote.amount))
    throw new Error('Token approval or balance is insufficient')
  const data = appendOphisBaseBuilderCode(cctpBurnData(quote), quote.source)
  await verifyCctpNetwork(quote.destination, quote.asset, quote.source)
  await verifyCctpUnlock(quote)
  await prepareCctpCall(quote, quote.source, cctpService(quote.asset), data, true)
  await verifyWalletCode(quote)
  const nonce = await cctpClient(quote.source).getTransactionCount({ address: quote.owner, blockTag: 'pending' })
  if (quote.expanded) assertCctpxQuote(quote.expanded, await cctpClient(quote.source).getBlock())
  // Fee and account must still match after the asynchronous reads/simulation.
  assertCctpQuote(quote)
  await assertCctpWallet(wallet, quote.owner, quote.source)
  await beforeSignature(nonce)
  return wallet.sendTransaction({
    account: quote.owner,
    chain: cctpNetwork(quote.source).chain,
    to: cctpService(quote.asset),
    nonce,
    data,
    value: quote.expanded ? BigInt(quote.expanded.feeTotalAmount) : 0n,
  })
}

// Ownerless tokens are released from escrow on their home chain. Simulate that
// exact transfer before burning on Arc: destination eligibility/pause/escrow
// failures must not strand an otherwise valid outbound transfer.
export async function verifyCctpUnlock(quote: CctpQuote): Promise<void> {
  if (cctpAsset(quote.asset).homeChainId !== quote.destination) return
  const result = await cctpClient(quote.destination).call({
    account: cctpSpender(quote.asset),
    to: cctpToken(quote.destination, quote.asset),
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [quote.owner, BigInt(quote.amount)] }),
  })
  if (result.data && result.data !== '0x' && BigInt(result.data) !== 1n)
    throw new Error('Destination token transfer is unavailable for this wallet or amount')
}

export async function claimCctp(
  wallet: WalletClient,
  quote: CctpQuote,
  message: Hex,
  attestation: Hex,
  beforeSignature: (nonce: number) => Promise<void>,
  sourceMessage?: Hex,
): Promise<Hex> {
  validateCctpMessage(message, quote, sourceMessage)
  await assertCctpWallet(wallet, quote.owner, quote.destination)
  const data = appendOphisBaseBuilderCode(
    encodeFunctionData({ abi: CCTP_ABI, functionName: 'receiveMessage', args: [message, attestation] }),
    quote.destination,
  )
  await prepareCctpCall(quote, quote.destination, MESSAGE_TRANSMITTER, data, false)
  const nonce = await cctpClient(quote.destination).getTransactionCount({ address: quote.owner, blockTag: 'pending' })
  await assertCctpWallet(wallet, quote.owner, quote.destination)
  await beforeSignature(nonce)
  return wallet.sendTransaction({
    account: quote.owner,
    nonce,
    chain: cctpNetwork(quote.destination).chain,
    to: MESSAGE_TRANSMITTER,
    data,
    value: 0n,
  })
}
