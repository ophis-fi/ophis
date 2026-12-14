import { areAddressesEqual } from '@cowprotocol/cow-sdk'

import { meshPeer, meshTerms, quoteSolanaMesh, type MeshTransfer } from '@ophis/solana-sdk'
import { tenetNetwork, deployment } from 'entities/tenet'
import { encodeFunctionData, erc20Abi, parseAbi } from 'viem'

import { TENET_ABI } from './tenet.const'
import { type sendParams } from './tenet.service'
import { client, type Call } from './tenetClient.service'
import { nextApproval, simulate } from './tenetWallet.service'

export interface MeshQuote {
  transfer: MeshTransfer
  time: number
  fee: bigint
  gas?: bigint
  approval?: bigint
  call?: Call
}

function params(t: MeshTransfer): ReturnType<typeof sendParams> {
  const { recipient, received } = meshTerms(t)
  return {
    dstEid: 30168,
    to: recipient,
    amountLD: t.amount,
    minAmountLD: received,
    extraOptions: '0x',
    composeMsg: '0x',
    oftCmd: '0x',
  } as const
}

export function meshCall(t: MeshTransfer, fee: bigint): Call {
  const { pool } = meshTerms(t)
  const data = encodeFunctionData({
    abi: TENET_ABI,
    functionName: 'send',
    args: [params(t), { nativeFee: fee, lzTokenFee: 0n }, t.evm],
  })
  return { to: pool, value: fee, data }
}

export async function verifyEvm(t: MeshTransfer): Promise<void> {
  const rpc = client(t.chain)
  const { pool, received } = meshTerms(t)
  const { token } = deployment(tenetNetwork(t.chain), 'USDT0')
  const contract = { address: pool, abi: TENET_ABI }
  const [id, asset, peer, approval, shared, decimals, bps, code, balance] = await Promise.all([
    rpc.getChainId(),
    rpc.readContract({ ...contract, functionName: 'token' }),
    rpc.readContract({ ...contract, functionName: 'peers', args: [30168] }),
    rpc.readContract({ ...contract, functionName: 'approvalRequired' }),
    rpc.readContract({ ...contract, functionName: 'sharedDecimals' }),
    rpc.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
    rpc.readContract({
      address: pool,
      abi: parseAbi(['function feeBps() view returns (uint16)']),
      functionName: 'feeBps',
    }),
    rpc.getCode({ address: t.evm }),
    rpc.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [t.fromSolana ? pool : t.evm] }),
  ])
  const matches = [id === t.chain, areAddressesEqual(token, asset), peer === meshPeer].every(Boolean)
  if (![matches, approval, shared === 6, decimals === 6, bps === 3].every(Boolean))
    throw Error('Unexpected TENET pool, fee or peer.')
  if (code && code !== '0x') throw Error('Use a personal EVM wallet without contract code.')
  if (balance < (t.fromSolana ? received : t.amount))
    throw Error(t.fromSolana ? 'Insufficient pool liquidity.' : 'Insufficient USDT balance.')
  if (t.fromSolana) {
    const { data } = await rpc.call({
      account: pool,
      to: token,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [t.evm, received] }),
    })
    if (!validTransfer(data)) throw Error('Destination cannot receive USDT.')
  }
}

function validTransfer(data?: string): boolean {
  return !data || data === '0x' || BigInt(data) === 1n
}

async function evmQuote(t: MeshTransfer): Promise<MeshQuote> {
  const rpc = client(t.chain)
  const { pool, received } = meshTerms(t)
  const { token } = deployment(tenetNetwork(t.chain), 'USDT0')
  const contract = { address: pool, abi: TENET_ABI }
  const [[[min, max], fees, [sent, out]], [fee, lz], allowance] = await Promise.all([
    rpc.readContract({ ...contract, functionName: 'quoteOFT', args: [params(t)] }),
    rpc.readContract({ ...contract, functionName: 'quoteSend', args: [params(t), false] }),
    rpc.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [t.evm, pool] }),
  ])
  if (t.amount < min || t.amount > max || fees.length || sent !== t.amount || out !== received || !fee || lz)
    throw Error('TENET quote changed or unavailable.')
  const approval = nextApproval(allowance, t.amount, pool)?.amount
  const call =
    approval === undefined
      ? meshCall(t, fee)
      : {
          to: token,
          value: 0n,
          data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [pool, approval] }),
        }
  const gas = await simulate({ owner: t.evm, source: t.chain }, call, approval !== undefined)
  return { transfer: t, fee, gas, call, approval, time: Date.now() }
}

export async function reviewMesh(input: MeshTransfer): Promise<MeshQuote> {
  const transfer = { ...input }
  meshTerms(transfer)
  const [fee] = await Promise.all([quoteSolanaMesh(transfer), verifyEvm(transfer)])
  if (!transfer.fromSolana) return evmQuote(transfer)
  if (!fee) throw Error('Missing Solana fee.')
  return { transfer, time: Date.now(), fee }
}

export function checkReview(prior: MeshQuote, current: MeshQuote): void {
  const elapsed = Date.now() - prior.time
  const [a, b] = [prior.call, current.call]
  const target = a ? areAddressesEqual(a.to, b?.to) : !b
  const same = [target, a?.data === b?.data, a?.value === b?.value].every(Boolean)
  const terms = [same, prior.fee === current.fee, prior.approval === current.approval]
  if (elapsed < 0 || elapsed >= 60000 || !terms.every(Boolean))
    throw Error('Quote expired or terms changed. Review again.')
}
