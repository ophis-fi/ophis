import { RPC_URLS } from '@cowprotocol/common-const'
import { areAddressesEqual, type SupportedChainId } from '@cowprotocol/cow-sdk'

import { deployment, tenetNetwork } from 'entities/tenet'
import {
  createPublicClient,
  encodeFunctionData,
  fallback,
  http,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from 'viem'

import { TENET_ABI } from './tenet.const'
import { quoteTenet, sendParams, type TenetQuote } from './tenet.service'
import { type Job } from './tenetState'

export function walletRpc(id: number): string {
  return id === 1 ? 'https://ethereum-rpc.publicnode.com' : tenetNetwork(id).chain.rpcUrls.default.http[0]
}

export function client(id: number): PublicClient {
  const { chain } = tenetNetwork(id)
  const urls = new Set([RPC_URLS[id as SupportedChainId], chain.rpcUrls.default.http[0]])
  urls.add(walletRpc(id))
  return createPublicClient({
    chain,
    transport: fallback(
      Array.from(urls, (url) => http(url, { timeout: 10000, retryCount: 0 })),
      { retryCount: 0 },
    ),
  })
}

export async function finalized(id: number, receipt: TransactionReceipt): Promise<boolean> {
  const rpc = client(id)
  if ((await rpc.getChainId()) !== id) throw new Error('Wrong network')
  const block = await rpc.getBlock({ blockTag: 'finalized' })
  return (
    block.number >= receipt.blockNumber &&
    (await rpc.getBlock({ blockNumber: receipt.blockNumber })).hash === receipt.blockHash
  )
}

export async function assertWallet(wallet: WalletClient, job: Pick<Job, 'source' | 'owner'>): Promise<void> {
  const [id, accounts] = await Promise.all([wallet.getChainId(), wallet.getAddresses()])
  if (id !== job.source || !areAddressesEqual(accounts[0], job.owner))
    throw new Error('Wallet or network changed. Review again.')
}

export async function delivery(job: Job, drop = BigInt(job.drop)): Promise<TenetQuote> {
  const token = (chainId: number): TenetQuote['input'] => ({
    chainId,
    address: deployment(tenetNetwork(chainId), job.asset).token,
    decimals: 6,
  })
  return quoteTenet(
    {
      input: token(job.source),
      output: token(job.destination),
      amount: BigInt(job.amount),
      recipient: job.owner,
      drop,
    },
    client(job.source),
    client(job.destination),
  )
}

export interface Call {
  to: Address
  data: Hex
  value: bigint
}

export function bridgeCall(job: Job, fee: bigint): Call {
  const to = deployment(tenetNetwork(job.source), job.asset).oft
  const params = sendParams(tenetNetwork(job.destination), job.owner, BigInt(job.amount), BigInt(job.drop))
  const data = encodeFunctionData({
    abi: TENET_ABI,
    functionName: 'send',
    args: [params, { nativeFee: fee, lzTokenFee: 0n }, job.owner],
  })
  return { to, data, value: fee }
}
