import { sunriseHistoryMessage } from '@ophis/solana-sdk'
import { utils } from 'ethers'
import { z } from 'zod'

import type { SolanaConnection } from 'entities/solana'

const market = z.object({
  mint: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  name: z.string().min(1).max(128),
  symbol: z.string().min(1).max(32),
  decimals: z.number().int().min(0).max(18),
})
export type SunriseMarket = z.infer<typeof market>
const catalog = z.object({ markets: z.array(market).min(1), defaultMint: market.shape.mint })
const atomicAmount = z
  .string()
  .regex(/^[1-9]\d{0,19}$/)
  .refine((a) => BigInt(a) <= 0xffffffffffffffffn)
const preview = z.object({
  canTrade: z.boolean().optional(),
  fromAmount: atomicAmount,
  toAmount: atomicAmount,
  refreshAt: z.number().int().positive(),
})
export type SunrisePreview = z.infer<typeof preview>
const signature = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
const receiptKey = 'ophis:sunrise:last-transaction'

export function lastSunriseTransaction(): string {
  try {
    const saved = signature.safeParse(sessionStorage.getItem(receiptKey))
    return saved.success ? saved.data : ''
  } catch {
    return ''
  }
}

export function rememberSunriseTransaction(tx: string): void {
  sessionStorage.setItem(receiptKey, signature.parse(tx))
}

export function forgetUnsubmittedTransaction(tx: string): void {
  if (lastSunriseTransaction() === tx) sessionStorage.removeItem(receiptKey)
}

const order = z.object({
  orderId: z.string().min(1).max(128),
  transaction: signature,
  status: z.enum(['PENDING', 'OPEN', 'FINALIZING', 'FILLED', 'PARTIALLY_FILLED', 'CANCELLED', 'REFUNDED', 'FAILED']),
  delivered: z.union([z.literal('0'), atomicAmount]).nullable(),
  returned: z.union([z.literal('0'), atomicAmount]).nullable(),
})
export type SunriseOrder = z.infer<typeof order>
export async function fetchSunriseOrders(tx: string, signal: AbortSignal): Promise<SunriseOrder[]> {
  const parsed = z
    .object({ orders: z.array(order).min(1) })
    .parse(await sunrise('order?tx=' + signature.parse(tx), signal))
  return parsed.orders
}

export async function sunrise(path: string, signal: AbortSignal, body?: object): Promise<unknown> {
  const response = await fetch('/api/sunrise/' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal,
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const json: unknown = await response.json()
  if (!response.ok) {
    const code = z.object({ code: z.string() }).safeParse(json)
    throw Error(code.success ? code.data.code : 'unavailable')
  }
  return json
}
export async function fetchSunriseMarkets(signal: AbortSignal): Promise<z.infer<typeof catalog>> {
  return catalog.parse(await sunrise('markets', signal))
}
export async function fetchSunrisePreview(
  mint: string,
  direction: 'buy' | 'sell',
  amount: string,
  signal: AbortSignal,
): Promise<SunrisePreview> {
  return preview.parse(await sunrise('quote', signal, { mint, direction, amount }))
}

export async function sunriseAvailable(signal: AbortSignal): Promise<boolean> {
  return z.object({ available: z.boolean() }).parse(await sunrise('availability', signal)).available
}

export interface SunriseHistoryProof {
  wallet: string
  issued: number
  signature: string
}

export async function signSunriseHistory(connection: SolanaConnection): Promise<SunriseHistoryProof> {
  const { wallet } = connection
  const account = wallet.accounts.find(
    (a) => a.address === connection.account.address && a.chains.includes('solana:mainnet'),
  )
  const signing = wallet.features['solana:signMessage']
  if (!account?.features.includes('solana:signMessage') || !signing) throw Error('wallet_unavailable')
  const issued = Date.now()
  const message = new TextEncoder().encode(sunriseHistoryMessage(window.location.origin, account.address, issued))
  const outputs = await signing.signMessage({ account, message: message.slice() })
  const signed = outputs[0]
  if (
    outputs.length !== 1 ||
    !(signed?.signedMessage instanceof Uint8Array) ||
    signed.signature.length !== 64 ||
    utils.hexlify(signed.signedMessage) !== utils.hexlify(message)
  )
    throw Error('invalid_proof')
  return { wallet: account.address, issued, signature: utils.hexlify(signed.signature).slice(2) }
}

export async function fetchSunriseHistory(
  proof: SunriseHistoryProof,
  cursor: string | null,
  signal: AbortSignal,
): Promise<{ orders: SunriseOrder[]; next: string | null }> {
  const request = cursor ? { ...proof, cursor } : proof
  return z
    .object({
      orders: z.array(order).max(100),
      next: z
        .string()
        .regex(/^[\w-]{1,128}$/)
        .nullable(),
    })
    .parse(await sunrise('history', signal, request))
}

const datedValue = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), value: z.number().finite() })
const stockDetails = z.object({
  mint: market.shape.mint,
  ticker: market.shape.symbol,
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  exchange: market.shape.name.nullable(),
  marketCap: z.number().finite().nonnegative().nullable(),
  earnings: datedValue.nullable(),
  shares: datedValue.nullable(),
  dividend: datedValue.nullable(),
})
export async function fetchSunriseStock(mint: string, signal: AbortSignal): Promise<z.infer<typeof stockDetails>> {
  const stock = stockDetails.parse(await sunrise('stock?mint=' + market.shape.mint.parse(mint), signal))
  if (stock.mint !== mint) throw Error('invalid_stock')
  return stock
}
