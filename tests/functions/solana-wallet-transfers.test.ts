import assert from 'node:assert/strict'
import test from 'node:test'
import { onRequest } from '../../functions/api/solana-wallet-transfers.ts'

const address = '11111111111111111111111111111111'
const route = 'https://swap.ophis.fi/api/solana-wallet-transfers?address='
const env = { GOLDSKY_FEEDS_API_KEY: 'test-secret', OPHIS_RELAY_RATE_LIMITER: {
  idFromName: (name: string) => name,
  get: (name: string) => ({ fetch: async () => Response.json({ success: name !== 'solana-wallet-transfers:limited' }) }),
} }
type Context = Parameters<typeof onRequest>[0]
const call = (request: Request, bindings = env) => onRequest({ request, env: bindings, waitUntil() {} } as unknown as Context)

test('rejects invalid input and unconfigured or cross-site calls before using the feed', async () => {
  for (const [req, status] of [
    [new Request(route + '0x1234'), 400],
    [new Request(route + address + '&cursor='), 400],
    [new Request(route + address, { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403],
    [new Request(route + address, { method: 'POST' }), 405],
  ] as const) assert.equal((await call(req)).status, status)
  assert.equal((await call(new Request(route + address), { ...env, GOLDSKY_FEEDS_API_KEY: '' })).status, 503)
})

test('keys the cache by wallet and cursor, passes only the server credential and retains empty continuation pages', async (t) => {
  const cached = new Map<string, Response>()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'caches', original)
    else Reflect.deleteProperty(globalThis, 'caches')
  })
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    match: (key: Request) => cached.get(key.url)?.clone(),
    put: (key: Request, value: Response) => cached.set(key.url, value),
  } } })
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const target = new URL(url)
    assert.equal(target.origin + target.pathname, 'https://edge.goldsky.com/data/feeds/wallets/transfers')
    assert.equal(target.searchParams.get('address'), address)
    assert.equal(target.searchParams.get('chains'), 'solana')
    assert.equal(target.searchParams.get('include_unknown_price'), 'true')
    assert.equal(target.searchParams.get('page_size'), '50')
    assert.equal(target.searchParams.has('key'), false)
    assert.equal(new Headers(init.headers).get('x-api-key'), 'test-secret')
    assert.equal(init.redirect, 'manual')
    assert.equal(new Headers(init.headers).has('cookie'), false)
    const cursor = target.searchParams.get('page_token')
    if (cursor === 'redirect') return Response.redirect('https://example.org/', 307)
    if (cursor === 'limited') return new Response('private details', { status: 429, headers: { 'Retry-After': '8' } })
    if (cursor === 'wrong') return Response.json({ data: [{ address: 'another-wallet', chain: 'solana' }], pagination: {} })
    return Response.json({ data: [], pagination: { next_page_token: cursor ? null : 'more' } })
  })
  const first = await call(new Request(route + address + '&key=untrusted'))
  assert.deepEqual(await first.json(), { data: [], pagination: { next_page_token: 'more' } })
  await call(new Request(route + address))
  assert.equal(upstream.mock.callCount(), 1)
  assert.equal((await call(new Request(route + address + '&cursor=more', { headers: { 'CF-Connecting-IP': 'limited' } }))).status, 429)
  assert.equal(upstream.mock.callCount(), 1)
  assert.deepEqual(await (await call(new Request(route + address + '&cursor=more'))).json(), { data: [], pagination: { next_page_token: null } })
  const limited = await call(new Request(route + address + '&cursor=limited'))
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('Retry-After'), '8')
  assert.doesNotMatch(await limited.text(), /private details|test-secret/)
  assert.equal((await call(new Request(route + address + '&cursor=wrong'))).status, 502)
  assert.equal((await call(new Request(route + address + '&cursor=redirect'))).status, 503)
})
