import { RPC_URLS } from '@cowprotocol/common-const'
import { areAddressesEqual, type SupportedChainId } from '@cowprotocol/cow-sdk'

import {
  PAXOS_PATH_ABI,
  PAXOS_PATH_API,
  PAXOS_PATH_ASSETS,
  PAXOS_PATH_AUTO_DELIVERY,
  PAXOS_PATH_DECIMALS,
  PAXOS_PATH_QUOTE_LIFETIME_MS,
  paxosPathNetwork,
  paxosPathToken,
  type PaxosPathAsset,
} from 'entities/paxosPath'
import {
  concat,
  createPublicClient,
  encodeFunctionData,
  fallback,
  getAddress,
  http,
  pad,
  parseUnits,
  sha256,
  stringToHex,
  type Address,
  type Hex,
} from 'viem'
import { z } from 'zod'

export interface PaxosPathQuote {
  asset: PaxosPathAsset
  source: number
  destination: number
  owner: Address
  /** Burned amount in PATH Messenger units (6 decimals). */
  amount: string
  /** Indicative Paxos delivery fee, same units. Paxos sets the charged fee when it signs. */
  fee: string
  quotedAt: number
}

export interface PaxosPathTransfer extends PaxosPathQuote {
  sourceNonce: number
  burnHash?: Hex
  mintHash?: Hex
  /** The user pasted the burn hash: a reverted burn there may be an older, identical one. */
  recovered?: true
  /** When the wallet returned the burn hash, in milliseconds. */
  sentAt?: number
  /** A claim was requested from the wallet: one it sent without returning the hash may be the mint. */
  claimRequested?: true
}

const feeSchema = z.object({ transfer_fee: z.string(), forwarding_fee: z.string() })
const RECEIPT_TAG = sha256(stringToHex('BurnAttestation'))

export function paxosPathClient(chainId: number): ReturnType<typeof createPublicClient> {
  const network = paxosPathNetwork(chainId)
  // The app's configured endpoint first, then this module's keyless one from another provider:
  // a rate-limited endpoint must not stop a recovery read, or a claim before its authorization expires.
  const urls = [...new Set([RPC_URLS[chainId as SupportedChainId], network.rpc])]
  return createPublicClient({
    chain: network.chain,
    transport: fallback(
      urls.map((url) => http(url, { timeout: 12_000 })),
      { retryCount: 0 },
    ),
    pollingInterval: 10_000,
  })
}

function unitScale(asset: PaxosPathAsset): bigint {
  return 10n ** BigInt(PAXOS_PATH_ASSETS[asset].decimals - PAXOS_PATH_DECIMALS)
}

/** Token smallest units to PATH Messenger units. PATH cannot carry more than 6 decimals. */
export function toPaxosPathAmount(tokenAmount: bigint, asset: PaxosPathAsset): bigint {
  if (tokenAmount <= 0n) throw new Error('Enter an amount to bridge')
  if (tokenAmount % unitScale(asset) !== 0n)
    throw new Error(`Paxos PATH carries ${asset} with at most ${PAXOS_PATH_DECIMALS} decimal places`)
  return tokenAmount / unitScale(asset)
}

/** PATH Messenger units to the token's smallest units, as sendTo expects. */
export function paxosPathTokenAmount(amount: string | bigint, asset: PaxosPathAsset): bigint {
  return BigInt(amount) * unitScale(asset)
}

/** A Paxos API amount ("1.5", whole units) in PATH Messenger units. */
export function parsePaxosPathDecimal(value: string): bigint {
  if (!new RegExp(`^(0|[1-9]\\d*)(\\.\\d{1,${PAXOS_PATH_DECIMALS}})?$`).test(value))
    throw new Error('Paxos returned an amount Ophis cannot read')
  return parseUnits(value, PAXOS_PATH_DECIMALS)
}

export function parsePaxosPathFee(data: unknown, amount: bigint): bigint {
  const fees = feeSchema.safeParse(data)
  if (!fees.success) throw new Error('Paxos returned a fee Ophis cannot read')
  // Paxos documents the transfer fee as always zero. Fail closed if that changes:
  // Ophis has not reviewed how a non-zero transfer fee would be charged.
  if (parsePaxosPathDecimal(fees.data.transfer_fee) !== 0n)
    throw new Error('Paxos changed its transfer fee. This route is paused until Ophis reviews it.')
  const fee = parsePaxosPathDecimal(fees.data.forwarding_fee)
  // Paxos does not deliver a burn that is not above its fee.
  if (fee >= amount) throw new Error('Amount is too small to cover the Paxos delivery fee. Enter a larger amount.')
  return fee
}

export async function paxosPathGet(path: string): Promise<unknown> {
  const response = await fetch(`${PAXOS_PATH_API}${path}`, { signal: AbortSignal.timeout(12_000), credentials: 'omit' })
  // 404: the fee or the attestation does not exist (yet).
  if (response.status === 404) return null
  if (!response.ok)
    throw new Error(response.status === 429 ? 'Paxos is busy. Try again shortly.' : 'Paxos is temporarily unavailable')
  return response.json()
}

export function assertPaxosPathTerms(quote: PaxosPathQuote): void {
  paxosPathNetwork(quote.source)
  paxosPathNetwork(quote.destination)
  paxosPathToken(quote.source, quote.asset)
  paxosPathToken(quote.destination, quote.asset)
  getAddress(quote.owner)
  if (quote.source === quote.destination || BigInt(quote.fee) < 0n || BigInt(quote.amount) <= BigInt(quote.fee))
    throw new Error('Invalid bridge terms')
}

export function assertPaxosPathQuote(quote: PaxosPathQuote, now = Date.now()): void {
  assertPaxosPathTerms(quote)
  if (now < quote.quotedAt || now - quote.quotedAt > PAXOS_PATH_QUOTE_LIFETIME_MS)
    throw new Error('Bridge quote expired. Refresh the fee before signing.')
}

/** The 32-byte recipient word PATH expects for an EVM destination. */
export function paxosPathRecipient(owner: string): Hex {
  // Lower case: viem keeps the case of a bytes32 argument, and calldata is compared as text.
  return pad(getAddress(owner) as Hex).toLowerCase() as Hex
}

export function paxosPathBurnData(quote: PaxosPathQuote): Hex {
  return encodeFunctionData({
    abi: PAXOS_PATH_ABI,
    functionName: 'sendTo',
    args: [
      paxosPathToken(quote.source, quote.asset),
      paxosPathTokenAmount(quote.amount, quote.asset),
      paxosPathNetwork(quote.destination).pathChainId,
      paxosPathRecipient(quote.owner),
      PAXOS_PATH_AUTO_DELIVERY,
    ],
  })
}

/** Receipt of a burn: Paxos's tagged SHA-256 over the 129-byte witness payload. */
export function paxosPathReceipt(payload: Hex): Hex {
  return sha256(concat([RECEIPT_TAG, RECEIPT_TAG, payload]))
}

export const PAXOS_PATH_OWNER_ONLY = 'Connect the wallet that started this transfer to dismiss it.'

export function isPaxosPathOwner(owner: string, account: string | undefined): boolean {
  return !!account && areAddressesEqual(owner, account)
}
