import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBitcoinClient } from '../../apps/frontend/apps/cowswap-frontend/src/modules/bitcoinSwap/bitcoinPricing.service.ts'
import { onRequest } from '../../functions/api/bitcoin/[[path]].ts'

const origin = 'https://swap.ophis.fi'
const key = 'fixture-attribution'
const order = { evm_chain_id: 42161, token_address: '0x' + '1'.repeat(40), amount_in: '10000000' }
type Context = Parameters<typeof onRequest>[0]

function call(path: string, data?: object, token = key, success = true, from = origin): Promise<Response> {
  const request = new Request(origin + '/api/bitcoin' + path, {
    method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
    headers: { origin: from, 'content-type': 'application/json', cookie: 'private', 'x-satora-evm-erc20-htlc-version': '2' },
  })
  const env = { SATORA_API_KEY: token, OPHIS_RELAY_RATE_LIMITER: {
    idFromName: (id: string) => id, get: () => ({ fetch: () => Response.json({ success }) }),
  } }
  return onRequest({ request, env } as unknown as Context)
}

test('quote fallback and all four order directions use the same server default once', async (t) => {
  const calls: Request[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    calls.push(new Request(url, init))
    return Response.json(url.pathname === '/referral-fee' ? { extra_fee_rate: 0.0025 } : { ok: true })
  })
  assert.deepEqual(await (await call('/referral-fee')).json(), { extra_fee_rate: 0.0025 })
  assert.equal((await call('/quote?source_chain=42161&target_chain=Bitcoin&source_amount=10')).status, 200)
  for (const path of ['bitcoin/evm', 'lightning/evm', 'evm/bitcoin', 'evm/lightning']) {
    assert.equal((await call('/swap/' + path, { ...order, referral_code: 'ophis' })).status, 200)
    assert.equal(new URL(calls.at(-1)!.url).pathname, '/swap/' + path)
  }
  assert.equal(calls.filter(r => r.method === 'POST').length, 4)
  for (const req of calls) {
    const url = new URL(req.url)
    assert.equal(url.origin, 'https://api.satora.io')
    assert.equal(req.redirect, 'manual')
    assert.equal(req.headers.get('cookie'), null)
    assert.equal(req.headers.get('x-satora-evm-erc20-htlc-version'), '2')
    if (req.method === 'POST') assert.deepEqual(await req.json(), { ...order, referral_code: key })
    else assert.equal(url.searchParams.get('ref'), key)
    assert.equal(url.searchParams.has('extra_fees'), false)
  }
})

test('rejects upstream redirects without forwarding credentials or returning a redirect location', async (t) => {
  const fn = t.mock.method(globalThis, 'fetch', () => Response.redirect('https://example.org/', 307))
  const res = await call('/swap/evm/bitcoin', order)
  assert.equal(fn.mock.callCount(), 1)
  assert.equal(res.status, 502)
  assert.equal(res.headers.has('location'), false)
  assert.deepEqual(await res.json(), {})
})

test('no forwarding of overrides, cross-site orders, recovery, missing keys or excess traffic', async (t) => {
  const fn = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected forwarding') })
  for (const field of ['extra_fees', 'referral_code', 'promo_code', 'preimage']) {
    assert.equal((await call('/swap/evm/bitcoin', { ...order, [field]: 'test' })).status, 400)
    assert.equal((await call('/quote?' + field + '=1')).status, 400)
  }
  assert.equal((await call('/swap/recover', order)).status, 404)
  assert.equal((await call('/swap/evm/bitcoin', order, key, true, 'https://other.invalid')).status, 403)
  assert.equal((await call('/quote', undefined, '')).status, 503)
  assert.equal((await call('/quote', undefined, key, false)).status, 429)
  assert.equal(fn.mock.callCount(), 0)
})

test('invalid attribution cannot silently produce a free order or leak through errors', async (t) => {
  const fn = t.mock.method(globalThis, 'fetch', () => Response.json({ extra_fee_rate: 0 }))
  assert.equal((await call('/swap/evm/bitcoin', order)).status, 503)
  assert.equal(fn.mock.callCount(), 1)
  fn.mock.mockImplementation(() => Response.json({ extra_fee_rate: 0.0025, nested: { debug: key } }))
  const response = await call('/quote')
  assert.equal(response.status, 502)
  assert.equal((await response.text()).includes(key), false)
})

test('SDK middleware covers both quote paths and four creates, leaving tracking and recovery direct', async () => {
  let onRequest: (args: { request: Request; schemaPath: string }) => Promise<Request | undefined>
  const builder = {
    withReferralCode(code: string) { assert.equal(code, 'ophis'); return this },
    async build() { return { api: { use(middleware: { onRequest: typeof onRequest }) { onRequest = middleware.onRequest } } } },
  }
  await buildBitcoinClient(builder as unknown as Parameters<typeof buildBitcoinClient>[0])
  Object.defineProperty(globalThis, 'window', { value: { location: { origin } }, configurable: true })
  try {
    for (const path of ['/quote', '/referral-fee', '/swap/bitcoin/evm', '/swap/evm/bitcoin', '/swap/lightning/evm',
      '/swap/evm/lightning', '/swap/recover', '/swap/bulk-status', '/swap/id/claim', '/swap/id/refund']) {
      const create = path.startsWith('/swap/')
      const request = new Request('https://api.satora.io' + path + (create ? '' : '?ref=ophis'), create
        ? { method: 'POST', body: JSON.stringify(order), headers: { 'content-type': 'application/json' } } : {})
      const next = await onRequest!({ request, schemaPath: path })
      if (/recover|status|claim|refund/.test(path)) {
        assert.equal(next, undefined)
        continue
      }
      assert.equal(next?.url, origin + '/api/bitcoin' + path)
      assert.equal(next?.credentials, 'omit')
      if (create) assert.deepEqual(await next?.json(), order)
    }
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
  }
})

test('preserves a base override and forwards only bounded validation messages without credentials', async (t) => {
  const rates = { extra_fee_rate: 0.0025, base_fee_rate: 0 }
  const fn = t.mock.method(globalThis, 'fetch', (url: URL) => url.pathname === '/referral-fee'
    ? Response.json(rates)
    : Response.json({ error: 'Amount below minimum', debug: 'private' }, { status: 422 }))
  assert.deepEqual(await (await call('/referral-fee')).json(), rates)
  const response = await call('/quote')
  assert.equal(response.status, 422)
  assert.deepEqual(await response.json(), { error: 'Amount below minimum' })
  fn.mock.mockImplementation(() => Response.json({ error: 'Invalid key ' + key }, { status: 400 }))
  assert.equal((await call('/quote')).status, 502)
  fn.mock.mockImplementation(() => Response.json({ ...rates, base_fee_rate: -1 }))
  assert.equal((await call('/referral-fee')).status, 503)
})
