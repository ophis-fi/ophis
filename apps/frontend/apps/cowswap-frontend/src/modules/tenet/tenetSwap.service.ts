import { COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS, isBarnBackendEnv } from '@cowprotocol/common-utils'
import {
  areAddressesEqual,
  getQuoteWithoutSigner,
  OrderKind,
  OrderSigningUtils,
  PriceQuality,
  SigningScheme,
  type QuoteResults,
  type SupportedChainId,
} from '@cowprotocol/cow-sdk'

import { orderBookApi } from 'cowSdk'
import { deployment, tenetNetwork } from 'entities/tenet'
import {
  concatHex,
  getAddress,
  hashTypedData,
  parseAbi,
  parseEventLogs,
  toHex,
  type Hex,
  type TransactionReceipt,
  type WalletClient,
} from 'viem'

import { type QuoteParams } from 'modules/tradeQuote'

import { assertWallet, client, finalized } from './tenetClient.service'
import { saveJob, txHash, type Job } from './tenetState'

const env = isBarnBackendEnv ? 'staging' : 'prod'

export interface Swap {
  result: QuoteResults
  sell: Hex
  amount: bigint
}

export async function quoteSwap(job: Job, sell: Hex, params?: QuoteParams): Promise<Swap> {
  const { req, slippage } = swapTerms(params)
  const { source, asset, owner } = job
  const amount = BigInt(job.amount)
  const chainId = source as SupportedChainId
  const buyToken = deployment(tenetNetwork(source), asset).token
  assertRequest(req, job, sell, slippage)
  const { result } = await getQuoteWithoutSigner(
    {
      kind: OrderKind.SELL,
      owner,
      receiver: owner,
      amount: job.amount,
      sellToken: sell,
      sellTokenDecimals: 6,
      buyToken,
      buyTokenDecimals: 6,
      partiallyFillable: false,
      validFor: 300,
      slippageBps: slippage,
      partnerFee: req.partnerFee,
    },
    { chainId, account: owner, appCode: req.appCode, env },
    { appData: params?.appData, quoteRequest: { priceQuality: PriceQuality.OPTIMAL } },
    orderBookApi,
  )
  const order = result.orderToSign
  if (
    ![
      areAddressesEqual(order.sellToken, sell),
      areAddressesEqual(order.buyToken, buyToken),
      areAddressesEqual(order.receiver, owner),
      order.kind === OrderKind.SELL,
      !order.partiallyFillable,
      BigInt(order.sellAmount) === amount,
      BigInt(order.feeAmount) === 0n,
      BigInt(order.buyAmount) > 0n,
      order.validTo * 1000 <= Date.now() + 360000,
      order.appData === result.appDataInfo.appDataKeccak256,
    ].every(Boolean)
  )
    throw new Error('Unexpected swap terms. Review another quote.')
  return { result, sell, amount }
}

export async function placeSwap(wallet: WalletClient, job: Job, swap: Swap, check: () => void): Promise<void> {
  const { owner } = job
  const chainId = job.source as SupportedChainId
  const order = swap.result.orderToSign
  const { name, version } = await OrderSigningUtils.getDomain(chainId, {
    env,
    settlementContractOverride: COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS,
  })
  const domain = { name, version, chainId, verifyingContract: COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[chainId] }
  const typed = { domain, types: OrderSigningUtils.getEIP712Types(), primaryType: 'Order' as const, message: order }
  const uid = concatHex([hashTypedData(typed), getAddress(owner) as Hex, toHex(order.validTo, { size: 4 })])
  await assertWallet(wallet, job)
  check()
  const signature = await wallet.signTypedData({ account: owner, ...typed })
  await assertWallet(wallet, job)
  check()
  saveJob({ ...job, swap: { uid, sell: swap.sell, sellAmount: swap.amount.toString(), minimum: order.buyAmount } })
  const submitted = await orderBookApi.sendOrder(
    {
      ...order,
      from: owner,
      signature,
      signingScheme: SigningScheme.EIP712,
      quoteId: swap.result.quoteResponse.id,
      appData: swap.result.appDataInfo.fullAppData,
      appDataHash: swap.result.appDataInfo.appDataKeccak256,
    },
    { chainId, env },
  )
  if (submitted.toLowerCase() !== uid.toLowerCase())
    throw new Error('Order response changed. Check settlement before retrying.')
}

const tradeAbi = parseAbi([
  'event Trade(address indexed owner,address sellToken,address buyToken,uint256 sellAmount,uint256 buyAmount,uint256 feeAmount,bytes orderUid)',
])

export function fill(job: Job, receipt: TransactionReceipt): bigint {
  const chainId = job.source as SupportedChainId
  const trades = parseEventLogs({ abi: tradeAbi, logs: receipt.logs }).filter(
    (log) =>
      areAddressesEqual(log.address, COW_PROTOCOL_SETTLEMENT_CONTRACT_ADDRESS[chainId]) &&
      log.args.orderUid.toLowerCase() === job.swap?.uid.toLowerCase(),
  )
  const trade = trades[0]?.args
  if (
    !job.swap ||
    !trade ||
    ![
      receipt.status === 'success',
      trades.length === 1,
      areAddressesEqual(trade.owner, job.owner),
      areAddressesEqual(trade.sellToken, job.swap.sell),
      areAddressesEqual(trade.buyToken, deployment(tenetNetwork(chainId), job.asset).token),
      trade.sellAmount === BigInt(job.swap.sellAmount),
      trade.buyAmount >= BigInt(job.swap.minimum),
    ].every(Boolean)
  )
    throw new Error('Settlement does not match the saved order.')
  return trade.buyAmount
}

export async function settled(job: Job, manual?: string): Promise<bigint | undefined> {
  if (!job.swap) throw new Error('No swap to resume')
  const chainId = job.source as SupportedChainId
  const trades = manual ? [] : await orderBookApi.getTrades({ orderUid: job.swap.uid }, { chainId, env })
  const hint = manual || trades[0]?.txHash
  if (!hint) return undefined
  const receipt = await client(chainId).getTransactionReceipt({ hash: txHash.parse(hint) })
  const amount = fill(job, receipt)
  return (await finalized(chainId, receipt)) ? amount : undefined
}

function assertRequest(req: NonNullable<QuoteParams['quoteParams']>, job: Job, sell: Hex, slippage: number): void {
  const { source, destination, asset, owner } = job
  const amount = BigInt(job.amount)
  if (
    ![
      req.kind === OrderKind.SELL,
      req.amount === amount,
      !req.partiallyFillable,
      req.sellTokenChainId === source,
      Number(req.buyTokenChainId) === destination,
      req.sellTokenDecimals === 6,
      req.buyTokenDecimals === 6,
      areAddressesEqual(req.sellTokenAddress, sell),
      areAddressesEqual(req.buyTokenAddress, deployment(tenetNetwork(destination), asset).token),
      areAddressesEqual(req.owner, owner),
      !req.receiver || areAddressesEqual(req.receiver, owner),
      Number.isInteger(slippage),
      slippage >= 0,
      slippage <= 500,
    ].every(Boolean)
  )
    throw new Error('Review the selection. This route requires no custom hooks and at most 5% slippage.')
}

function swapTerms(params?: QuoteParams): { req: NonNullable<QuoteParams['quoteParams']>; slippage: number } {
  if (!params) throw new Error('Review swap details again.')
  const { quoteParams: req, appData } = params
  const hooks = appData?.metadata?.hooks
  const hasHooks = [hooks?.pre, hooks?.post].some((list) => list && list.length)
  if (!req || hasHooks) throw new Error('Review the selection without custom hooks.')
  return { req, slippage: req.swapSlippageBps ?? 50 }
}
