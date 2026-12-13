import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { TENET_ASSETS, deployment, tenetNetwork, type Network, type TenetAsset } from 'entities/tenet'
import {
  concatHex,
  numberToHex,
  erc20Abi,
  isAddress,
  maxUint64,
  pad,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'

import { TENET_ABI } from './tenet.const'

interface Token {
  chainId: number
  address: Address
  decimals: number
}

export interface TenetRequest {
  input: Token
  output: Token
  drop?: bigint
  recipient: Hex
  amount: bigint
}

export interface TenetQuote extends TenetRequest {
  received: bigint
  nativeFee: bigint
  sourceBlock: bigint
  destinationBlock: bigint
}

async function checkNetwork(client: PublicClient, local: Network, remote: Network, asset: TenetAsset): Promise<bigint> {
  const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber({ cacheTime: 0 })])
  if (chainId !== local.chainId) throw new Error('Unexpected TENET chain')

  const { token, oft } = deployment(local, asset)
  const contract = { abi: TENET_ABI, address: oft, blockNumber }
  const [underlying, peer, approval, shared, decimals] = await Promise.all([
    client.readContract({ ...contract, functionName: 'token' }),
    client.readContract({ ...contract, functionName: 'peers', args: [remote.eid] }),
    client.readContract({ ...contract, functionName: 'approvalRequired' }),
    client.readContract({ ...contract, functionName: 'sharedDecimals' }),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals', blockNumber }),
  ])
  // Match all 32 peer bytes, including the zero prefix required for EVM destinations.
  if (
    !areAddressesEqual(underlying, token) ||
    BigInt(peer) !== BigInt(deployment(remote, asset).oft) ||
    approval !== (local.chainId === 1) ||
    shared !== 6 ||
    decimals !== 6
  ) {
    throw new Error('Unexpected TENET deployment')
  }
  return blockNumber
}

export function resolvePair(input: Token, output: Token): { from: Network; to: Network; asset: TenetAsset } {
  const from = tenetNetwork(input.chainId)
  const to = tenetNetwork(output.chainId)
  if (from === to || input.decimals !== 6 || output.decimals !== 6) {
    throw new Error('Unsupported TENET route')
  }
  const asset = TENET_ASSETS.find(
    (name) => areAddressesEqual(input.address, from[name]?.token) && areAddressesEqual(output.address, to[name]?.token),
  )
  if (!asset) throw new Error('Unsupported TENET pair')
  return { from, to, asset }
}

function checkTransfer(recipient: Hex, amount: bigint): void {
  if (!isAddress(recipient) || areAddressesEqual(recipient, zeroAddress)) {
    throw new Error('Invalid TENET recipient')
  }
  // Both deployments use six local and shared decimals. The OFT message carries a uint64.
  if (typeof amount !== 'bigint' || amount <= 0n || amount > maxUint64) throw new Error('Invalid TENET amount')
}

export async function quoteTenet(
  request: TenetRequest,
  source: PublicClient,
  destination: PublicClient,
): Promise<TenetQuote> {
  const { recipient, amount, drop } = request
  const input = { ...request.input }
  const output = { ...request.output }
  const { from, to, asset } = resolvePair(input, output)
  checkTransfer(recipient, amount)
  const [sourceBlock, destinationBlock] = await Promise.all([
    checkNetwork(source, from, to, asset),
    checkNetwork(destination, to, from, asset),
  ])
  const contract = { address: deployment(from, asset).oft, abi: TENET_ABI, blockNumber: sourceBlock }
  const params = sendParams(to, recipient, amount, drop)
  const [[min, max], fees, [sent, received]] = await source.readContract({
    ...contract,
    functionName: 'quoteOFT',
    args: [params],
  })
  if (amount < min || amount > max || fees.length !== 0 || sent !== amount || received !== amount) {
    throw new Error('TENET cannot deliver the exact amount')
  }
  const [nativeFee, lzTokenFee] = await source.readContract({
    ...contract,
    functionName: 'quoteSend',
    args: [params, false],
  })
  if (lzTokenFee !== 0n || nativeFee === 0n) throw new Error('Unexpected TENET messaging fee')
  return { input, output, recipient, amount, drop, received, nativeFee, sourceBlock, destinationBlock }
}

export function sendParams(
  to: Network,
  recipient: Hex,
  amount: bigint,
  drop = 0n,
): { dstEid: number; to: Hex; amountLD: bigint; minAmountLD: bigint; extraOptions: Hex; composeMsg: Hex; oftCmd: Hex } {
  checkTransfer(recipient, amount)
  if (typeof drop !== 'bigint' || drop < 0n || drop >= 2n ** 128n) throw new Error('Invalid destination gas')
  // LayerZero Type 3, executor 1, 49 bytes, native drop 2, uint128 and bytes32.
  return {
    dstEid: to.eid,
    to: pad(recipient),
    amountLD: amount,
    minAmountLD: amount,
    extraOptions: drop ? concatHex(['0x000301003102', numberToHex(drop, { size: 16 }), pad(recipient)]) : '0x',
    composeMsg: '0x',
    oftCmd: '0x',
  } as const
}
