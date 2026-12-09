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
  amount_usd: z.number().nullable(),
  solana: z
    .object({
      outer_instruction_index: z.number().int().nullish(),
      inner_instruction_index: z.number().int().nullish(),
      batch_index: z.number().int().nullish(),
    })
    .nullish(),
})

const page = z.object({
  data: z.array(transfer),
  pagination: z.object({ next_page_token: z.string().min(1).nullable() }),
})

export type WalletTransfer = z.infer<typeof transfer>
export type WalletTransferPage = z.infer<typeof page>

export function transferKey(row: WalletTransfer, index: number): string {
  const position = row.solana
  const instruction =
    position?.outer_instruction_index == null
      ? index
      : [position.outer_instruction_index, position.inner_instruction_index, position.batch_index].join('.')
  return [row.transaction_hash, row.direction, instruction].join(':')
}

export async function fetchWalletTransfers(
  address: string,
  cursor: string | null,
  signal: AbortSignal,
): Promise<WalletTransferPage> {
  const params = new URLSearchParams({ address })
  if (cursor) params.set('cursor', cursor)
  const response = await fetch('/api/solana-wallet-transfers?' + params, { signal, credentials: 'omit' })
  if (!response.ok) throw Error('Wallet transfers unavailable')
  return page.parse(await response.json())
}
