import {
  prepareSunriseExecution,
  reviewSunriseTerms,
  signSunriseStockOrder,
  type SunriseTerms,
} from '@ophis/solana-sdk'
import { z } from 'zod'

import { forgetUnsubmittedTransaction, rememberSunriseTransaction, sunrise } from './sunrise.service'

import type { SolanaConnection } from 'entities/solana'

const id = z.string().regex(/^[!-~]{1,256}$/)
const amount = z.string().regex(/^[1-9]\d{0,19}$/)
const offer = z.object({
  multiplier: z.number().min(1).max(2),
  ticket: z.string().min(40).max(13400),
  fromAmount: amount,
  toAmount: amount,
  quote: z.object({
    quoteId: id,
    providerRequestId: id,
    routeName: z.literal('rfq-fill'),
    unsignedTransaction: z.string().min(1).max(5464),
    expiresAt: z.string().datetime({ offset: true }),
  }),
})
export interface StockRequest {
  mint: string
  symbol: string
  direction: 'buy' | 'sell'
  amount: string
}

export type StockOffer = Pick<z.infer<typeof offer>, 'quote' | 'ticket'> & { terms: SunriseTerms; priority: bigint }

export async function prepareStockTrade(order: StockRequest, trader: string, signal: AbortSignal): Promise<StockOffer> {
  const { mint, direction, amount: requested } = order
  const { quote, ticket, fromAmount, toAmount, multiplier } = offer.parse(
    await sunrise('prepare', signal, { mint, direction, amount: requested, trader }),
  )
  if (BigInt(fromAmount) > BigInt(requested) || (direction === 'sell' && fromAmount !== requested))
    throw Error('Invalid input')
  const terms: SunriseTerms = { trader, mint, direction, fromAmount, toAmount, multiplier }
  const priority = await reviewSunriseTerms(quote, terms)
  return { quote, ticket, terms, priority }
}

const submission = z.object({
  requestId: z
    .string()
    .regex(/^[\w.-]{1,128}$/)
    .optional(),
  status: z.enum(['confirmed', 'check_receipt', 'requote', 'rejected', 'contact_support']),
})

export async function submitStockTrade(
  order: StockOffer,
  connection: SolanaConnection,
  currentTrader: () => string | undefined,
  remember: (tx: string) => void,
): Promise<z.infer<typeof submission>> {
  const { terms, quote, ticket } = order
  const { walletPacket } = await signSunriseStockOrder({
    ...connection,
    quote,
    currentTrader,
    terms,
    priority: order.priority,
  })
  const execution = await prepareSunriseExecution({
    quote,
    walletPacket,
    trader: terms.trader,
    currentTrader,
    remember: rememberSunriseTransaction,
    send: async (body, tx) => {
      const { signedTransaction } = JSON.parse(body)
      let response: unknown
      try {
        response = await sunrise('execute', AbortSignal.timeout(35000), {
          trader: terms.trader,
          ticket,
          signedTransaction,
        })
      } catch (error) {
        // Only a definitive pre-forward expiry can safely skip receipt recovery.
        if (error instanceof Error && error.message === 'quote_expired') forgetUnsubmittedTransaction(tx)
        else remember(tx)
        throw error
      }
      remember(tx)
      return submission.extend({ transaction: z.literal(tx) }).parse(response)
    },
  })
  return execution.submit()
}
