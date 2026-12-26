import { isAmount, retryAfter, type ReferenceInput, type ReferenceResult } from './market-reference.ts'
import { readLimitedBody } from './readLimitedBody.ts'

// Mirrors the solver's expected unroutable pairs in dex/kyberswap/mod.rs.
const NO_ROUTE_CODES = new Set([4008, 4009, 4010, 4011, 4221])

export async function getKyberReference(
  { sellToken, buyToken, sellAmount }: ReferenceInput,
  slug: string,
  key: string | undefined,
  signal: AbortSignal,
): Promise<ReferenceResult> {
  const base = key ? 'https://api.kyberswap.com/swap' : 'https://aggregator-api.kyberswap.com'
  const params = new URLSearchParams({ tokenIn: sellToken, tokenOut: buyToken, amountIn: sellAmount })
  const response = await fetch(`${base}/${slug}/api/v1/routes?${params}`, {
    signal,
    redirect: 'manual',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh) ophis-beat-market',
      accept: 'application/json',
      'x-client-id': 'ophis-swap-beat-market',
      ...(key && { 'X-Api-Key': key }),
    },
  })
  const { status } = response
  if (status === 429) {
    void response.body?.cancel().catch(() => undefined)
    return { amountOut: null, status, reason: 'rate_limited', retryAfterSec: retryAfter(response) }
  }
  let raw: { code?: number; data?: { routeSummary?: Record<string, unknown> } } | null
  try {
    raw = JSON.parse(await readLimitedBody(response, 1024 * 1024))
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
    return { amountOut: null, status, reason: 'invalid_response' }
  }
  const code = typeof raw?.code === 'number' && Number.isSafeInteger(raw.code) ? raw.code : undefined
  if (!response.ok || (code !== undefined && code !== 0)) {
    const noRoute = status < 500 && code !== undefined && NO_ROUTE_CODES.has(code)
    return { amountOut: null, status, code, reason: noRoute ? 'no_route' : 'upstream' }
  }
  const route = raw?.data?.routeSummary
  if (
    !route ||
    !isAmount(route.amountOut) ||
    route.amountIn !== sellAmount ||
    typeof route.tokenIn !== 'string' ||
    route.tokenIn.toLowerCase() !== sellToken ||
    typeof route.tokenOut !== 'string' ||
    route.tokenOut.toLowerCase() !== buyToken
  )
    return { amountOut: null, status, reason: 'invalid_response' }
  return { amountOut: route.amountOut, status, reason: 'ok' }
}
