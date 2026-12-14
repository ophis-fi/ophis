import { COW_PROTOCOL_VAULT_RELAYER_ADDRESS } from '@cowprotocol/common-utils'
import { type SupportedChainId } from '@cowprotocol/cow-sdk'

import { deployment, tenetNetwork } from 'entities/tenet'
import { BaseError, encodeFunctionData, erc20Abi, numberToHex, type Address, type Hex, type WalletClient } from 'viem'

import { bridgeDelegate } from 'common/utils/bridgeWallet'

import { assertWallet, bridgeCall, client, delivery, type Call } from './tenetClient.service'
import { saveJob, txHash, type Job } from './tenetState'
import { placeSwap, type Swap } from './tenetSwap.service'

export interface Review {
  job: Job
  delegate?: Address
  swap?: Swap
  fee: bigint
  base: bigint
  gas: bigint
  approval?: { amount: bigint; spender: Hex }
  call?: Call
  time: number
}

async function approvalFor(job: Job, swap?: Swap): Promise<Review['approval']> {
  const { source, asset, owner } = job
  const { token, oft } = deployment(tenetNetwork(source), asset)
  const { sell: address, amount } = swap ?? { sell: token, amount: BigInt(job.amount) }
  const rpc = client(source)
  const balance = await rpc.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })
  if (balance < amount) throw new Error('Insufficient token balance')
  if (!swap && source !== 1) return
  const spender = swap ? (COW_PROTOCOL_VAULT_RELAYER_ADDRESS[source as SupportedChainId] as Hex) : oft
  if (!spender) throw new Error('Swap unavailable on this network')
  const allowance = await rpc.readContract({
    address,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [owner, spender],
  })
  return nextApproval(allowance, amount, spender)
}

export function nextApproval(allowance: bigint, amount: bigint, spender: Hex): Review['approval'] {
  if (allowance >= amount) return undefined
  return { amount: allowance === 0n ? amount : 0n, spender }
}
export async function simulate(job: Pick<Job, 'source' | 'owner'>, call: Call, approval: boolean): Promise<bigint> {
  const rpc = client(job.source)
  const request = { ...call, account: job.owner }
  const [result, gas, price, balance] = await Promise.all([
    rpc.call(request),
    rpc.estimateGas(request),
    rpc.getGasPrice(),
    rpc.getBalance({ address: job.owner }),
  ])
  if (approval && result.data && result.data !== '0x' && BigInt(result.data) !== 1n)
    throw new Error('Token rejected approval')
  if (balance < call.value + gas * price) throw new Error('Leave enough native currency for delivery and gas')
  return gas * price
}

function tokenOnly(job: Job, swap?: Swap): boolean {
  return !swap && job.drop === '0' && job.asset === 'USDT0'
}

export async function review(job: Job, swap?: Swap): Promise<Review> {
  const { source, asset } = job
  const [quote, approval, delegate, base] = await Promise.all([
    delivery(job),
    approvalFor(job, swap),
    bridgeDelegate(client, job, tokenOnly(job, swap)),
    job.drop !== '0' ? delivery(job, 0n) : undefined,
  ])
  const { token } = deployment(tenetNetwork(source), asset)
  await verifyUnlock(job)
  const fee = quote.nativeFee
  const call = approval
    ? {
        to: swap?.sell ?? token,
        data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [approval.spender, approval.amount] }),
        value: 0n,
      }
    : swap
      ? undefined
      : bridgeCall(job, fee)
  const gas = call ? await simulate(job, call, !!approval) : 0n
  return { job, delegate, swap, fee, base: base?.nativeFee ?? fee, approval, call, gas, time: Date.now() }
}

export function unchanged(prior: Review, next: Review): void {
  if (prior.delegate !== next.delegate) throw new Error('Destination delegation changed. Review the new quote.')
  if (
    ![
      prior.fee === next.fee,
      prior.call?.data === next.call?.data,
      prior.call?.to === next.call?.to,
      prior.approval?.amount === next.approval?.amount,
    ].every(Boolean)
  )
    throw new Error('Delivery fee or allowance changed. Review the new quote.')
  checkExpiry(prior)
}

function checkExpiry(prior: Review): void {
  if (
    Date.now() < prior.time ||
    Date.now() - prior.time >= 60000 ||
    (prior.swap && prior.swap.result.orderToSign.validTo * 1000 <= Date.now())
  )
    throw new Error('Quote expired. Refresh to continue.')
}

export async function submit(
  wallet: WalletClient,
  prior: Review,
  saved: Job | null,
  current: () => void,
): Promise<void> {
  const { job, swap, call, approval } = prior
  const { source, owner } = job
  await assertWallet(wallet, job)
  const next = await review(job, swap)
  const check = (): void => {
    current()
    unchanged(prior, next)
  }
  check()
  if (!call && swap) return placeSwap(wallet, job, swap, check)
  if (!call) throw new Error('Review again')
  const rpc = client(source)
  const nonce = await rpc.getTransactionCount({ address: owner, blockTag: 'pending' })
  await assertWallet(wallet, job)
  check()
  await broadcast(wallet, job, call, nonce, !!approval, saved)
}

export function rejected(error: unknown): boolean {
  const declined = (e: unknown): boolean => !!e && typeof e === 'object' && 'code' in e && e.code === 4001
  return declined(error) || (error instanceof BaseError && !!error.walk(declined))
}

export async function broadcast(
  wallet: WalletClient,
  job: Job,
  call: Call,
  nonce: number,
  approval: boolean,
  saved: Job | null,
): Promise<void> {
  const { source, owner } = job
  const rpc = client(source)
  const transfer = { fee: call.value.toString(), nonce }
  if (!approval) saveJob({ ...job, transfer })
  const hash = await wallet
    .request(
      {
        method: 'eth_sendTransaction',
        params: [
          {
            from: owner,
            to: call.to,
            data: call.data,
            value: numberToHex(call.value),
            nonce: numberToHex(nonce),
            chainId: numberToHex(source),
          },
        ],
      },
      { retryCount: 0 },
    )
    .catch((error: unknown) => {
      if (!approval && rejected(error)) saveJob(saved)
      throw error
    })
  if (!approval) return saveJob({ ...job, transfer: { ...transfer, hash: txHash.parse(hash) } })
  const receipt = await rpc.waitForTransactionReceipt({ hash, timeout: 120000 })
  if (receipt.status !== 'success') throw new Error('Token approval reverted')
}

async function verifyUnlock(job: Job): Promise<void> {
  const { destination, asset, owner } = job
  if (destination === 1) {
    const home = deployment(tenetNetwork(destination), asset)
    const result = await client(destination).call({
      account: home.oft,
      to: home.token,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [owner, BigInt(job.amount)] }),
    })
    if (result.data && result.data !== '0x' && BigInt(result.data) !== 1n)
      throw new Error('Destination transfer unavailable')
  }
}
