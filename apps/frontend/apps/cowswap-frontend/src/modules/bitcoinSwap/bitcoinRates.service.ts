import { isBitcoinAddress } from '@cowprotocol/common-utils'
import { areAddressesEqual, getAddressKey } from '@cowprotocol/cow-sdk'

import {
  Asset,
  Client,
  getCctpBridgeTokens,
  getUsdt0BridgeTokens,
  invoiceAmountMsat,
  invoicePaymentHash,
  isBridgedTarget,
  type Chain,
  type QuoteResponse,
  type SwapPairInfo,
} from '@satora/swap'
import { bech32 } from 'bech32'
import { formatUnits, isAddress, zeroAddress } from 'viem'

import type { BitcoinNetwork } from 'common/state/bitcoinNetwork'

import { buildBitcoinClient } from './bitcoinPricing.service'

export type BitcoinRail = BitcoinNetwork
export interface Stablecoin {
  chain: Chain
  name: string
  tokenId: string
  symbol: 'USDC' | 'USDT' | 'USDT0'
  bridge?: 'CCTP' | 'LayerZero'
}

const destinations = {
  '10': 'Optimism',
  '8453': 'Base',
  '43114': 'Avalanche',
  '130': 'Unichain',
  '59144': 'Linea',
  '146': 'Sonic',
  '480': 'World Chain',
  '143': 'Monad',
  '1329': 'Sei',
  '50': 'XDC',
  '999': 'HyperEVM',
  '57073': 'Ink',
} as const

function bridgeTokens(): Stablecoin[] {
  return [...getCctpBridgeTokens(), ...getUsdt0BridgeTokens()].flatMap((token): Stablecoin[] => {
    const chain = token.chain
    if (!Object.hasOwn(destinations, chain) || token.decimals !== 6 || !isAddress(token.token_id)) return []
    const id = chain as keyof typeof destinations
    const usdc = token.symbol === 'USDC'
    if (!usdc && token.symbol !== 'USDT' && token.symbol !== 'USDT0') return []
    return [
      {
        chain: id,
        tokenId: token.token_id,
        name: destinations[id],
        symbol: usdc ? 'USDC' : 'USDT0',
        bridge: usdc ? 'CCTP' : 'LayerZero',
      },
    ]
  })
}

export const coins: Stablecoin[] = [
  { chain: '42161', tokenId: Asset.USDC_ARBITRUM.tokenId, name: 'Arbitrum', symbol: 'USDC' },
  { chain: '42161', tokenId: Asset.USDT_ARBITRUM.tokenId, name: 'Arbitrum', symbol: 'USDT0' },
  { chain: '1', tokenId: Asset.USDC_ETHEREUM.tokenId, name: 'Ethereum', symbol: 'USDC' },
  { chain: '1', tokenId: Asset.USDT_ETHEREUM.tokenId, name: 'Ethereum', symbol: 'USDT' },
  ...bridgeTokens(),
]

export function coinId(coin: Stablecoin): string {
  return coin.chain + ':' + getAddressKey(coin.tokenId)
}

export interface BitcoinRoute {
  sellBtc: boolean
  rail: BitcoinRail
  coin: Stablecoin
}

export function routeBridge({ coin, sellBtc }: BitcoinRoute): Stablecoin['bridge'] {
  if (sellBtc && isBridgedTarget(coin.chain, coin.tokenId)) return coin.bridge ?? 'CCTP'
  return coin.bridge
}

export function assets({ coin, sellBtc, rail }: BitcoinRoute): { source: Asset; target: Asset } {
  const btc = rail === 'Lightning' ? Asset.BTC_LIGHTNING : Asset.BTC_ONCHAIN
  return sellBtc ? { source: btc, target: coin } : { source: coin, target: btc }
}

export function displayAmount(raw: string, btc: boolean, coin: Stablecoin): string {
  return formatUnits(BigInt(raw), btc ? 8 : 6) + (btc ? ' BTC' : ' ' + coin.symbol)
}

// BOLT11 encodes the timestamp in seven words and the optional expiry in tag x (6).
export function invoiceExpiry(invoice: string): number {
  const { words } = bech32.decode(invoice, 7000)
  const number = (start: number, length: number): number =>
    words.slice(start, start + length).reduce((n, w) => n * 32 + w, 0)
  const timestamp = number(0, 7)
  let expiry = 3600
  const end = words.length - 104
  for (let i = 7; i < end; ) {
    const tag = words[i]
    const length = number(i + 1, 2)
    i += 3
    if (i + length > end) throw Error('Invalid invoice')
    if (tag === 6) expiry = number(i, length)
    i += length
  }
  if (!Number.isSafeInteger(timestamp + expiry)) throw Error('Invalid invoice expiry')
  return timestamp + expiry
}

export function invoiceSats(invoice: string): bigint | undefined {
  if (invoice.length > 7000 || !/^lnbc[0-9]+[munp]?1[a-z0-9]+$/i.test(invoice)) return
  try {
    invoicePaymentHash(invoice)
    const msat = invoiceAmountMsat(invoice)
    if (msat && msat > 0n && msat % 1000n === 0n) return msat / 1000n
  } catch {
    return
  }
  return
}

export function payableInvoice(invoice: string): boolean {
  try {
    return !!invoiceSats(invoice) && invoiceExpiry(invoice) > Date.now() / 1000 + 60
  } catch {
    return false
  }
}

export function destinationValid(route: BitcoinRoute, address: string): boolean {
  if (route.sellBtc) return isAddress(address) && !areAddressesEqual(address, zeroAddress)
  if (route.rail === 'Lightning') return payableInvoice(address)
  return isBitcoinAddress(address)
}

export async function discoverBitcoinPairs(): Promise<{ client: Client; pairs: SwapPairInfo[] }> {
  const client = await buildBitcoinClient(Client.builder().withoutTracking())
  const [tokens, { pairs }] = await Promise.all([client.getTokens(), client.getSwapPairs()])
  if (tokens.bitcoin_network !== 'bitcoin') throw Error('Bitcoin mainnet unavailable')
  return {
    client,
    pairs: pairs.filter(({ source, target }) => {
      const rail = source === 'Lightning' || source === 'Bitcoin' ? source : target
      return tokens.btc_tokens.some((t) => t.chain === rail && t.decimals === 8 && t.token_id === 'btc')
    }),
  }
}

export function pairFor(route: BitcoinRoute, pairs: SwapPairInfo[]): SwapPairInfo | undefined {
  const { coin, rail, sellBtc } = route
  if (!sellBtc && coin.bridge === 'LayerZero') return
  const chain = routeBridge(route) ? '42161' : coin.chain
  return pairs.find(
    (p) =>
      p.source === (sellBtc ? rail : chain) &&
      p.target === (sellBtc ? chain : rail) &&
      Number.isSafeInteger(p.min_sats) &&
      p.min_sats > 0 &&
      Number.isSafeInteger(p.max_sats) &&
      p.max_sats >= p.min_sats,
  )
}

export function validSats(value: bigint, pair: SwapPairInfo): boolean {
  return value >= BigInt(pair.min_sats) && value <= BigInt(pair.max_sats)
}

export interface BitcoinEstimate {
  route: BitcoinRoute
  quote: QuoteResponse
  budget: bigint
  at: number
}

function checkQuote(
  quote: QuoteResponse,
  amount: bigint,
  payout: bigint | undefined,
  sellBtc: boolean,
  pair: SwapPairInfo,
): void {
  const { net_source_amount: debit, net_target_amount: credit } = quote
  if (
    ![debit, credit].every((n) => typeof n === 'string' && /^[1-9]\d{0,26}$/.test(n)) ||
    ![quote.network_fee, quote.gasless_network_fee, quote.protocol_fee, quote.bridge_fee ?? 0].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    (payout ? BigInt(credit) !== payout || BigInt(debit) > amount : BigInt(debit) !== amount) ||
    !validSats(BigInt(sellBtc ? debit : credit), pair)
  )
    throw Error('Quote does not match the requested amounts')
}

function validateInput(route: BitcoinRoute, pair: SwapPairInfo, amount: bigint, invoice?: string): bigint | undefined {
  if (amount <= 0n || (route.sellBtc && !validSats(amount, pair))) throw Error('Invalid swap amount')
  if (!invoice) return
  const payout = invoiceSats(invoice)
  if (route.sellBtc || route.rail !== 'Lightning' || !payout || !validSats(payout, pair)) throw Error('Invalid invoice')
  return payout
}

export async function estimateBitcoin(
  catalog: Awaited<ReturnType<typeof discoverBitcoinPairs>>,
  route: BitcoinRoute,
  amount: bigint,
  invoice?: string,
): Promise<BitcoinEstimate> {
  const { sellBtc, rail, coin } = route
  const pair = pairFor(route, catalog.pairs)
  if (!pair) throw Error('Invalid pair')
  const payout = validateInput(route, pair, amount, invoice)
  const { source, target } = assets(route)
  const quote = await catalog.client.getQuote({
    sourceChain: sellBtc ? rail : coin.chain,
    sourceToken: source.tokenId,
    targetChain: sellBtc ? coin.chain : rail,
    targetToken: target.tokenId,
    ...(payout ? { targetAmount: payout } : { sourceAmount: amount }),
  })
  checkQuote(quote, amount, payout, sellBtc, pair)
  return { route, quote, budget: amount, at: Date.now() }
}
