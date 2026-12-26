import assert from 'node:assert/strict'
import test from 'node:test'
import { getVeloraReference } from '../../functions/_shared/velora-reference.ts'

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const input = {
  chainId: 1,
  sellToken: USDC,
  buyToken: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
  sellAmount: '100000000',
}
const route = {
  network: 1,
  side: 'SELL',
  version: '6.2',
  partnerFee: 0,
  srcToken: input.sellToken.toLowerCase(),
  srcAmount: input.sellAmount,
  srcDecimals: 6,
  destToken: input.buyToken.toLowerCase(),
  destAmount: '63632970561759816',
  destDecimals: 18,
}
const signal = new AbortController().signal

test('Velora requests a sell comparison with no wallet or fee parameters and preserves native ETH', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { origin, pathname, searchParams } = new URL(url)
    assert.equal(origin + pathname, 'https://api.velora.xyz/prices')
    assert.deepEqual(Object.fromEntries(searchParams), {
      network: '1',
      srcToken: route.srcToken,
      destToken: route.destToken,
      amount: input.sellAmount,
      side: 'SELL',
      version: '6.2',
      partner: 'ophis',
    })
    assert.equal(init.redirect, 'manual')
    assert.equal(init.signal, signal)
    return Response.json({ priceRoute: route })
  })
  assert.deepEqual(await getVeloraReference(input, signal), { amountOut: route.destAmount, status: 200, reason: 'ok' })
})

test('unsupported networks and invalid assets or amounts make no request', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected request'))
  for (const change of [
    { chainId: 59144 },
    { buyToken: route.srcToken },
    { sellToken: '0x' + '0'.repeat(40) },
    { sellAmount: '00' },
    { sellAmount: String(2n ** 256n) },
    { buyToken: 'invalid' },
  ])
    assert.equal((await getVeloraReference({ ...input, ...change }, signal)).status, 0)
  assert.equal(upstream.mock.callCount(), 0)
})

test('Velora rejects mismatched routes, partner fees, malformed amounts and oversized bodies', async (t) => {
  let body: string
  t.mock.method(globalThis, 'fetch', async () => new Response(body))
  for (const change of [
    { network: 10 },
    { side: 'BUY' },
    { version: '5' },
    { srcAmount: '1' },
    { srcToken: route.destToken },
    { destToken: route.srcToken },
    { srcDecimals: -1 },
    { destDecimals: 6 },
    { partnerFee: 1 },
    { destAmount: 123 },
    { destAmount: '0' },
    { destAmount: String(2n ** 256n) },
    { destAmount: '1e5' },
  ]) {
    body = JSON.stringify({ priceRoute: { ...route, ...change } })
    assert.equal((await getVeloraReference(input, signal)).amountOut, null)
  }
  for (body of ['<html>', JSON.stringify({ priceRoute: route, padding: 'x'.repeat(256 * 1024) })]) {
    assert.equal((await getVeloraReference(input, signal)).reason, 'invalid_response')
  }
})

test('upstream failures are private and throttling retains the retry interval', async (t) => {
  let status = 429
  t.mock.method(globalThis, 'fetch', async () => new Response('private', { status, headers: { 'retry-after': '17' } }))
  assert.deepEqual(await getVeloraReference(input, signal), {
    amountOut: null,
    status,
    reason: 'rate_limited',
    retryAfterSec: 17,
  })
  status = 503
  assert.deepEqual(await getVeloraReference(input, signal), { amountOut: null, status, reason: 'upstream' })
})
