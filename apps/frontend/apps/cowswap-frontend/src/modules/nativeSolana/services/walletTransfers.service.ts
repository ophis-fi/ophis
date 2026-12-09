import { z } from 'zod'

const transfer = z.object({
  transaction_hash: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  block_timestamp: z.iso.datetime({ offset: true }),
  direction: z.enum(['in', 'out']),
  from_address: z.string().nullable(),
  to_address: z.string().nullable(),
  transfer_type: z.enum(['spl', 'native']),
  token_address: z.string(),
  token_symbol: z.string().nullable(),
  token_decimals: z.number().int().min(0).max(255).nullable(),
  amount_raw: z.string().regex(/^\d{1,20}$/),
})

const page = z.object({
  data: z.array(transfer),
  pagination: z.object({ next_page_token: z.string().min(1).nullable() }),
})

export type WalletTransfer = z.infer<typeof transfer>

export async function fetchWalletTransfers(
  address: string,
  cursor: string | null,
  signal: AbortSignal,
): Promise<z.infer<typeof page>> {
  const params = new URLSearchParams({ address })
  if (cursor) params.set('cursor', cursor)
  const response = await fetch('/api/solana-wallet-transfers?' + params, { signal, credentials: 'omit' })
  if (!response.ok) throw Error('Wallet transfers unavailable')
  return page.parse(await response.json())
}
