export interface ReferenceInput {
  chainId: number
  sellToken: string
  buyToken: string
  sellAmount: string
}

export interface ReferenceResult {
  amountOut: string | null
  status: number
  reason:
    | 'ok'
    | 'unsupported'
    | 'invalid_input'
    | 'no_route'
    | 'upstream'
    | 'invalid_response'
    | 'rate_limited'
    | 'timeout'
    | 'fetch_failed'
  code?: number
  retryAfterSec?: number
}

export const isToken = (token: unknown): token is string =>
  typeof token === 'string' && /^0x[0-9a-f]{40}$/i.test(token) && !/^0x0{40}$/i.test(token)

export const isAmount = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9][0-9]{0,77}$/.test(value) && BigInt(value) < 2n ** 256n

export function retryAfter(response: Response): number {
  const hint = response.headers.get('retry-after') ?? ''
  const seconds = /^\d+$/.test(hint) ? Number(hint) : Math.ceil((Date.parse(hint) - Date.now()) / 1000)
  return Number.isSafeInteger(seconds) && seconds > 0 ? Math.min(seconds, 86400) : 60
}
