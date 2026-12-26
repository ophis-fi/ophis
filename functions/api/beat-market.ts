// Indicative sell comparison only. This endpoint never builds or selects a swap.
import { getKyberReference } from '../_shared/kyber-reference.ts'
import { isAmount, isToken, type ReferenceInput, type ReferenceResult } from '../_shared/market-reference.ts'
import { readLimitedBody } from '../_shared/readLimitedBody.ts'
import { getVeloraReference, VELORA_CHAINS } from '../_shared/velora-reference.ts'

interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>
}

interface Env {
  /** Cloudflare Rate Limiting binding for authoritative per-IP admission. */
  OPHIS_BEAT_MARKET_RATE_LIMITER?: RateLimitBinding
  KYBERSWAP_API_KEY?: string
}

type ErrorCode = 'BAD_INPUT' | 'UNSUPPORTED' | 'UPSTREAM' | 'TIMEOUT' | 'RATE_LIMITED' | 'FORBIDDEN'

type Reference = { source: 'kyberswap' | 'velora'; amountOut: string }
type BeatMarketResponse = { ok: true; data: Reference } | { ok: false; error: { code: ErrorCode; message: string } }

const KYBER_SLUG: Record<number, string> = {
  1: 'ethereum',
  10: 'optimism',
  56: 'bsc',
  137: 'polygon',
  8453: 'base',
  42161: 'arbitrum',
  43114: 'avalanche',
  59144: 'linea',
}

const TTL_MS = 5000
const CACHE_SIZE = 256
// Share only completed, wallet-independent data across requests in a Workers isolate.
const cache = new Map<string, { data: Reference; expires: number }>()
const retryAt = { public: 0, authenticated: 0, velora: 0 }

const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX_REQUESTS = 60
const RATE_LIMIT_MAX_KEYS = 1024
const ipBuckets = new Map<string, number[]>()

const ALLOWED_ORIGINS = new Set<string>(['https://ophis.fi', 'https://swap.ophis.fi'])

function isAllowedOrigin(origin: string | null): boolean {
  return !!origin && ALLOWED_ORIGINS.has(origin)
}

const json = (body: BeatMarketResponse, status = 200, extraHeaders: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      ...extraHeaders,
    },
  })

function checkRateLimitIsolate(ip: string): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = Date.now()
  const cutoff = now - RATE_LIMIT_WINDOW_MS
  if (ipBuckets.size > RATE_LIMIT_MAX_KEYS) {
    for (const k of Array.from(ipBuckets.keys()).slice(0, ipBuckets.size - RATE_LIMIT_MAX_KEYS + 64))
      ipBuckets.delete(k)
  }
  const recent = (ipBuckets.get(ip) ?? []).filter((t) => t >= cutoff)
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    ipBuckets.set(ip, recent)
    // recent[0] is always present here (length >= MAX_REQUESTS > 0); the ?? keeps
    // a slipped invariant from turning Retry-After into NaN.
    return {
      ok: false,
      retryAfterSec: Math.max(1, Math.ceil(((recent[0] ?? now) + RATE_LIMIT_WINDOW_MS - now) / 1000)),
    }
  }
  recent.push(now)
  ipBuckets.set(ip, recent)
  return { ok: true }
}

async function checkRateLimit(env: Env, ip: string): Promise<{ ok: true } | { ok: false; retryAfterSec: number }> {
  if (env.OPHIS_BEAT_MARKET_RATE_LIMITER) {
    try {
      const result = await env.OPHIS_BEAT_MARKET_RATE_LIMITER.limit({ key: ip })
      return result.success ? { ok: true } : { ok: false, retryAfterSec: 60 }
    } catch {
      return checkRateLimitIsolate(ip)
    }
  }
  return checkRateLimitIsolate(ip)
}

function success(data: Reference, ttlMs: number, elapsedMs = 0): Response {
  return json({ ok: true, data }, 200, {
    'X-Reference-TTL-Ms': String(ttlMs),
    'X-Reference-Elapsed-Ms': String(elapsedMs),
  })
}

async function quote(
  provider: keyof typeof retryAt,
  input: ReferenceInput,
  colo: unknown,
  signal: AbortSignal,
  fetchQuote: () => Promise<ReferenceResult>,
): Promise<ReferenceResult> {
  const start = Date.now()
  if (retryAt[provider] > start) {
    return {
      amountOut: null,
      status: 429,
      reason: 'rate_limited',
      retryAfterSec: Math.ceil((retryAt[provider] - start) / 1000),
    }
  }
  // Best effort per isolate. This does not enforce a global quota.
  if (provider === 'velora') retryAt.velora = start + 1000
  let result: ReferenceResult
  try {
    result = await fetchQuote()
  } catch (error) {
    const timeout = signal.aborted || (error instanceof Error && error.name === 'AbortError')
    result = { amountOut: null, status: 0, reason: timeout ? 'timeout' : 'fetch_failed' }
  }
  if (result.retryAfterSec) {
    retryAt[provider] = Math.max(retryAt[provider], Date.now() + result.retryAfterSec * 1000)
  }
  if (!result.amountOut && result.reason !== 'unsupported') {
    // Never log requests, provider bodies or exceptions. They can contain credentials.
    console.warn('market_reference', {
      provider: provider === 'velora' ? 'velora' : 'kyberswap',
      status: result.status,
      code: result.code,
      reason: result.reason,
      elapsedMs: Date.now() - start,
      chainId: input.chainId,
      sellToken: input.sellToken,
      buyToken: input.buyToken,
      colo,
    })
  }
  return result
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context

  const origin = request.headers.get('origin')
  if (origin && !isAllowedOrigin(origin)) {
    return json({ ok: false, error: { code: 'FORBIDDEN', message: 'origin not allowed' } }, 403)
  }

  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  const rl = await checkRateLimit(env, ip)
  if (!rl.ok) {
    return json({ ok: false, error: { code: 'RATE_LIMITED', message: 'too many requests' } }, 429, {
      'retry-after': String(rl.retryAfterSec),
    })
  }

  let body: unknown
  try {
    body = JSON.parse(await readLimitedBody(request, 4096))
  } catch {
    return json({ ok: false, error: { code: 'BAD_INPUT', message: 'invalid JSON body' } }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ ok: false, error: { code: 'BAD_INPUT', message: 'body must be a JSON object' } }, 400)
  }
  const { chainId, sellToken, buyToken, sellAmount } = body as Record<string, unknown>
  if (typeof chainId !== 'number' || !Number.isInteger(chainId) || chainId <= 0) {
    return json({ ok: false, error: { code: 'BAD_INPUT', message: 'chainId must be a positive integer' } }, 400)
  }
  if (!isToken(sellToken) || !isToken(buyToken) || sellToken.toLowerCase() === buyToken.toLowerCase()) {
    return json(
      { ok: false, error: { code: 'BAD_INPUT', message: 'sellToken/buyToken must be distinct nonzero addresses' } },
      400,
    )
  }
  if (!isAmount(sellAmount)) {
    return json(
      { ok: false, error: { code: 'BAD_INPUT', message: 'sellAmount must be a positive integer string of atoms' } },
      400,
    )
  }

  const slug = KYBER_SLUG[chainId]
  const velora = VELORA_CHAINS.has(chainId)
  if (!slug && !velora) {
    return json(
      { ok: false, error: { code: 'UNSUPPORTED', message: `no reference aggregator for chain ${chainId}` } },
      200,
    )
  }

  const input = { chainId, sellToken: sellToken.toLowerCase(), buyToken: buyToken.toLowerCase(), sellAmount }
  const key = env.KYBERSWAP_API_KEY?.trim()
  const kyber = key ? 'authenticated' : 'public'
  // Keep cached results local to a market without using location to choose a provider.
  const id = [kyber, request.cf?.country, chainId, input.sellToken, input.buyToken, sellAmount].join(':')
  const hit = cache.get(id)
  const now = Date.now()
  if (hit && hit.expires > now) return success(hit.data, hit.expires - now)

  // Keep the first answer fresh even if the other provider stalls.
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(() => controller.abort(), velora && slug ? 4000 : 6000)
  const colo = request.cf?.colo
  try {
    const [kyberResult, veloraResult] = await Promise.all([
      slug ? quote(kyber, input, colo, signal, () => getKyberReference(input, slug, key, signal)) : null,
      velora ? quote('velora', input, colo, signal, () => getVeloraReference(input, signal)) : null,
    ])
    let data: Reference | undefined
    if (kyberResult?.amountOut) data = { source: 'kyberswap', amountOut: kyberResult.amountOut }
    if (veloraResult?.amountOut && (!data || BigInt(veloraResult.amountOut) > BigInt(data.amountOut))) {
      data = { source: 'velora', amountOut: veloraResult.amountOut }
    }
    if (data) {
      const finished = Date.now()
      const expires = (velora && slug ? now : finished) + TTL_MS
      const oldest = cache.keys().next().value
      if (cache.size >= CACHE_SIZE && oldest) cache.delete(oldest)
      cache.set(id, { data, expires })
      return success(data, Math.max(0, expires - finished), finished - now)
    }
    const retry = Math.min(kyberResult?.retryAfterSec ?? Infinity, veloraResult?.retryAfterSec ?? Infinity)
    if (Number.isFinite(retry)) {
      return json({ ok: false, error: { code: 'RATE_LIMITED', message: 'reference rate limited' } }, 503, {
        'retry-after': String(retry),
      })
    }
    if (kyberResult?.reason === 'timeout' || veloraResult?.reason === 'timeout') {
      return json({ ok: false, error: { code: 'TIMEOUT', message: 'reference timed out' } }, 504)
    }
    const noRoute = [kyberResult, veloraResult].every((result) => !result || result.reason === 'no_route')
    return json({ ok: false, error: { code: 'UPSTREAM', message: 'no reference available' } }, noRoute ? 200 : 502)
  } finally {
    clearTimeout(timer)
  }
}

// Reject anything else.
export const onRequest: PagesFunction<Env> = ({ request }) =>
  json({ ok: false, error: { code: 'BAD_INPUT', message: `method ${request.method} not allowed` } }, 405)
