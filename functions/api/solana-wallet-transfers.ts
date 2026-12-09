interface FeedsEnv {
  GOLDSKY_FEEDS_API_KEY?: string
  OPHIS_RELAY_RATE_LIMITER?: DurableObjectNamespace
}

const endpoint = 'https://edge.goldsky.com/data/feeds/wallets/transfers'
const addressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const cursorPattern = /^[A-Za-z0-9+/_=-]{1,2048}$/

function failure(status: number, retryAfter?: string | null): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (retryAfter && /^\d{1,6}$/.test(retryAfter)) headers.set('Retry-After', retryAfter)
  return Response.json({ error: 'Wallet transfers unavailable' }, { status, headers })
}

export const onRequest: PagesFunction<FeedsEnv> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url)
  if (url.origin !== 'https://swap.ophis.fi') return failure(404)
  if (request.method !== 'GET') return failure(405)
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
      (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)) return failure(403)
  const address = url.searchParams.get('address') ?? ''
  const cursor = url.searchParams.get('cursor')
  if (!addressPattern.test(address) || (cursor !== null && !cursorPattern.test(cursor))) return failure(400)
  const limiter = env.OPHIS_RELAY_RATE_LIMITER
  if (!env.GOLDSKY_FEEDS_API_KEY || !limiter) return failure(503)

  const target = new URL(endpoint)
  target.search = new URLSearchParams({
    address, chains: 'solana', include_unknown_price: 'true', include_chain_fields: 'true', page_size: '50',
  }).toString()
  if (cursor) target.searchParams.set('page_token', cursor)
  // Cache public chain data by wallet and page, independently of browser headers.
  const cacheKey = new Request(url.origin + url.pathname + target.search)
  const cache = (caches as CacheStorage & { default: Cache }).default
  const cached = await cache.match(cacheKey)
  if (cached) return cached
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
    const bucket = limiter.get(limiter.idFromName('solana-wallet-transfers:' + ip))
    const quota = await bucket.fetch('https://wallet-limits.internal/', { method: 'POST' })
    if (!quota.ok) return failure(503)
    if ((await quota.json<{ success: boolean }>()).success !== true) return failure(429, '60')
    const result = await fetch(target.toString(), {
      headers: { 'X-API-Key': env.GOLDSKY_FEEDS_API_KEY }, redirect: 'manual', signal: AbortSignal.timeout(15000),
    })
    if (!result.ok || !result.headers.get('Content-Type')?.includes('application/json')) {
      return failure(result.status === 429 ? 429 : 503, result.headers.get('Retry-After'))
    }
    const page = await result.json<{ data?: { address?: string; chain?: string }[]; pagination?: unknown }>()
    if (!Array.isArray(page?.data) || !page.pagination ||
        !page.data.every(row => row?.address === address && row.chain === 'solana')) return failure(502)
    const response = Response.json({ data: page.data, pagination: page.pagination }, {
      headers: { 'Cache-Control': 'public, max-age=60', 'X-Content-Type-Options': 'nosniff' },
    })
    waitUntil(cache.put(cacheKey, response.clone()))
    return response
  } catch {
    return failure(503)
  }
}
