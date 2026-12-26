import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequestPost } from '../../functions/api/beat-market.ts';

// Captured before any test enables mock timers, so the hang guard below is real time.
const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;

// Start each case beyond the previous isolate's cache and cooldown window.
let start = Date.now();
test.beforeEach((t) => {
  start += 120_000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
});

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';

function kyberQuote(amountIn: string, amountOut: string) {
  return { code: 0, data: { routeSummary: { tokenIn: USDC, tokenOut: WETH, amountIn, amountOut } } };
}

function veloraQuote(srcAmount: string, destAmount: string) {
  return { priceRoute: {
    network: 1, side: 'SELL', version: '6.2', partnerFee: 0,
    srcToken: USDC, srcAmount, srcDecimals: 6, destToken: WETH, destAmount, destDecimals: 18,
  } };
}

function quoteRequest(sellAmount = '100000000', chainId = 1): Request {
  return new Request('https://swap.ophis.fi/api/beat-market', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://swap.ophis.fi' },
    body: JSON.stringify({ chainId, sellToken: USDC, buyToken: WETH, sellAmount }),
  });
}

async function withUpstream(
  status: number,
  body: unknown,
  run: () => Promise<Response>,
  headers: Record<string, string> = {},
): Promise<Response> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const call = (amount?: string, env = {}, country?: string, chainId = 1): Promise<Response> => {
  const request = Object.assign(quoteRequest(amount, chainId), { cf: { country, colo: 'FRA' } });
  return onRequestPost({ request, env } as unknown as Parameters<typeof onRequestPost>[0]);
};

test('rejects disallowed origins and invalid input before requesting an upstream quote', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('invalid input must not reach upstream'); };
  try {
    const denied = quoteRequest();
    denied.headers.set('origin', 'https://other.invalid');
    const refused = await onRequestPost({ request: denied, env: {} } as unknown as Parameters<typeof onRequestPost>[0]);
    assert.equal(refused.status, 403);
    for (const body of [null, [], 'quote', 1, true, { chainId: 0 }, { chainId: 1, sellToken: USDC, buyToken: USDC }]) {
      const request = new Request('https://swap.ophis.fi/api/beat-market', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const response = await onRequestPost({ request, env: {} } as unknown as Parameters<typeof onRequestPost>[0]);
      assert.equal(response.status, 400);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'BAD_INPUT');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// Linea has only KyberSwap, so provider-specific error tests exercise a single upstream.
const kyberOnly = (amount?: string, env = {}) => call(amount, env, undefined, 59144);

test('relays a reference amountOut on upstream success', async () => {
  const res = await withUpstream(200, kyberQuote('101', '40440827659578272'), () => kyberOnly('101'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, data: { source: 'kyberswap', amountOut: '40440827659578272' } });
});

test('a known KyberSwap no-route code is "no reference", not a gateway error', async () => {
  // KyberSwap answers 400 code 4011 for a token it does not know; that used to
  // come back as a 502 and an error line in every bridge session's console.
  const res = await withUpstream(400, { code: 4011, message: 'token not found' }, kyberOnly);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok: boolean; error: { code: string } };
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'UPSTREAM');
});

test('a 4xx without a known no-route code (broken slug, unknown error) stays a 502', async () => {
  assert.equal((await withUpstream(404, { message: 'not found' }, kyberOnly)).status, 502);
  assert.equal((await withUpstream(400, { code: 4000, message: 'bad request' }, kyberOnly)).status, 502);
  assert.equal((await withUpstream(400, 'not json at all', kyberOnly)).status, 502);
});

test('an upstream 403 (blocked client) and 5xx are still a 502', async () => {
  assert.equal((await withUpstream(403, { message: 'forbidden' }, kyberOnly)).status, 502);
  assert.equal((await withUpstream(503, { message: 'down' }, kyberOnly)).status, 502);
});

test('the upstream request carries a client id (own KyberSwap rate-limit bucket)', async () => {
  const originalFetch = globalThis.fetch;
  let clientId: string | null = null;
  globalThis.fetch = async (_input, init) => {
    clientId = new Headers(init?.headers).get('x-client-id');
    return new Response(JSON.stringify(kyberQuote('102', '1')), { status: 200 });
  };
  try {
    await kyberOnly('102');
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(clientId, 'ophis-swap-beat-market');
});

test('a stalled error body is bounded by the same timeout and reported as one', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    // Headers arrive at once; the body never does, unless the abort signal fires.
    const body = new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
      },
    });
    return new Response(body, { status: 400, headers: { 'content-type': 'application/json' } });
  };
  try {
    const pending = kyberOnly();
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(6001);
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const hung = new Promise((r) => {
      watchdog = realSetTimeout(() => r('HUNG'), 3000);
    });
    const outcome = await Promise.race([pending, hung]);
    realClearTimeout(watchdog);
    assert.notEqual(outcome, 'HUNG', 'the function stayed pending past its timeout');
    const res = outcome as Response;
    assert.equal(res.status, 504);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'TIMEOUT');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('only exact fresh successes are reusable and cache hits still require admission', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) =>
    Response.json(kyberQuote(new URL(url).searchParams.get('amountIn')!, '123')));
  const first = await kyberOnly('201');
  assert.equal(first.headers.get('x-reference-ttl-ms'), '5000');
  assert.equal(first.headers.get('cache-control'), 'no-store');
  t.mock.timers.tick(3700);
  assert.equal((await kyberOnly('201')).headers.get('x-reference-ttl-ms'), '1300');
  assert.equal((await kyberOnly('201', { OPHIS_BEAT_MARKET_RATE_LIMITER: {
    limit: async () => ({ success: false }),
  } })).status, 429);
  assert.equal(upstream.mock.callCount(), 1);
  await kyberOnly('202');
  t.mock.timers.tick(1300);
  await kyberOnly('201');
  assert.equal(upstream.mock.callCount(), 3);
});

test('cached quotes remain rate limited if the Cloudflare binding is unavailable', async (t) => {
  const env = { OPHIS_BEAT_MARKET_RATE_LIMITER: { limit: async () => { throw Error('unavailable'); } } };
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json(kyberQuote('221', '10')));
  for (let i = 0; i < 60; i++) assert.equal((await kyberOnly('221', env)).status, 200);
  const blocked = await kyberOnly('221', env);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '60');
  assert.equal(upstream.mock.callCount(), 1);
  t.mock.timers.tick(60_001);
  assert.equal((await kyberOnly('221', env)).status, 200);
  assert.equal(upstream.mock.callCount(), 2);
});

test('rejects invalid inputs, oversized responses and mismatched or invalid Kyber quotes', async (t) => {
  let response: unknown;
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json(response));
  for (const invalid of ['00', '-1', '1e10', String(2n ** 256n)]) assert.equal((await kyberOnly(invalid)).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  for (const change of [
    { tokenIn: WETH }, { tokenOut: USDC }, { amountIn: '10' }, { amountOut: '0' },
    { amountOut: String(2n ** 256n) }, { padding: 'x'.repeat(1024 * 1024) },
  ]) {
    response = { data: { routeSummary: { ...kyberQuote('203', '10').data.routeSummary, ...change } } };
    assert.equal((await kyberOnly('203')).status, 502);
  }
  response = kyberQuote('203', '10');
  assert.equal((await kyberOnly('203')).status, 200);
});

test('uses the keyed gateway only, logs a bounded diagnostic and never retries anonymously', async (t) => {
  const key = 'fixture-only';
  const logs = t.mock.method(console, 'warn', () => {});
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ code: 4000, message: key }, { status: 403 }));
  const res = await kyberOnly('204', { KYBERSWAP_API_KEY: key });
  assert.equal(res.status, 502);
  assert.equal(upstream.mock.callCount(), 1);
  const [url, init] = upstream.mock.calls[0].arguments;
  assert.equal(url.split('?')[0], 'https://api.kyberswap.com/swap/linea/api/v1/routes');
  assert.equal(init.redirect, 'manual');
  assert.equal(new Headers(init.headers).get('x-api-key'), key);
  const [event, fields] = logs.mock.calls[0].arguments;
  assert.equal(event, 'market_reference');
  assert.deepEqual(fields, {
    provider: 'kyberswap', reason: 'upstream', code: 4000, status: 403, elapsedMs: fields.elapsedMs,
    sellToken: USDC.toLowerCase(), buyToken: WETH.toLowerCase(), chainId: 59144, colo: 'FRA',
  });
  assert.ok(fields.elapsedMs >= 0);
  assert.equal((url + JSON.stringify(fields) + await res.text()).includes(key), false);
});

test('higher valid output wins exactly without forwarding the API key to Velora', async (t) => {
  const env = { KYBERSWAP_API_KEY: 'fixture-only' };
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const params = new URL(url).searchParams;
    if (params.has('amount')) return Response.json(veloraQuote(params.get('amount')!, '9007199254740993'));
    const sell = params.get('amountIn')!;
    return Response.json(kyberQuote(sell, sell === '205' ? '9007199254740992' : '9007199254740994'));
  });
  const dual = await call('205', env, 'VN');
  assert.deepEqual(await dual.json(), { ok: true, data: { source: 'velora', amountOut: '9007199254740993' } });
  assert.equal(upstream.mock.callCount(), 2);
  assert.equal(new Headers(upstream.mock.calls[1].arguments[1].headers).has('x-api-key'), false);
  t.mock.timers.tick(1000);
  assert.equal((await (await call('206', env, 'LU')).json()).data.source, 'kyberswap');
  assert.equal(upstream.mock.callCount(), 4);
});

test('both providers participate by default across markets without sharing cached quotes', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (new URL(url).hostname === 'api.velora.xyz') return Response.json(veloraQuote('213', '102'));
    return Response.json(kyberQuote('213', '100'));
  });
  const markets = [undefined, 'XX', 'VN', 'DE', 'IR'];
  for (const country of markets) {
    const res = await call('213', {}, country);
    assert.deepEqual(await res.json(), { ok: true, data: { source: 'velora', amountOut: '102' } });
    t.mock.timers.tick(1000);
  }
  assert.equal(upstream.mock.callCount(), markets.length * 2);
});

test('Velora refusal uses the valid KyberSwap result without retrying the refused request', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) =>
    new URL(url).hostname === 'api.velora.xyz'
      ? new Response('unavailable', { status: 403 })
      : Response.json(kyberQuote('216', '100')));
  const res = await call('216');
  assert.deepEqual(await res.json(), { ok: true, data: { source: 'kyberswap', amountOut: '100' } });
  assert.equal(upstream.mock.callCount(), 2);
});

test('a supported secondary can work alone and limits new requests within a second', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => {
    const { priceRoute } = veloraQuote('214', '111');
    return Response.json({ priceRoute: { ...priceRoute, network: 100 } });
  });
  assert.equal((await (await call('214', {}, 'LU', 999999)).json()).error.code, 'UNSUPPORTED');
  const res = await call('214', {}, 'LU', 100);
  assert.equal((await res.json()).data.source, 'velora');
  assert.equal((await call('214', {}, 'LU', 100)).status, 200);
  assert.equal((await call('215', {}, 'LU', 100)).headers.get('retry-after'), '1');
  assert.equal(upstream.mock.callCount(), 1);
});

test('unknown tokens hide the comparison only when every attempted provider reports no route', async (t) => {
  let status = 404;
  let error = 'Token not found';
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    new URL(url).hostname === 'api.velora.xyz'
      ? Response.json({ error }, { status })
      : Response.json({ code: 4011 }, { status: 400 }));
  const dual = await call('217');
  assert.equal(dual.status, 200);
  assert.equal((await dual.json()).ok, false);
  t.mock.timers.tick(1000);
  status = 400;
  error = 'No routes found';
  assert.equal((await call('218', {}, 'LU', 100)).status, 200);
  t.mock.timers.tick(1000);
  status = 503;
  assert.equal((await call('219')).status, 502);
  t.mock.timers.tick(1000);
  status = 404;
  error = 'Endpoint not found';
  assert.equal((await call('220')).status, 502);
});

test('a provider outage or timeout does not discard the other provider’s quote', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const params = new URL(url).searchParams;
    if (params.get('amountIn') === '207') throw Error('network error');
    if (params.has('amountIn')) return Response.json(kyberQuote('208', '100'));
    if (params.get('amount') === '207') return Response.json(veloraQuote('207', '102'));
    return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
  });
  assert.equal((await (await call('207', {}, 'VN')).json()).data.source, 'velora');
  t.mock.timers.tick(1000);
  const pending = call('208', {}, 'VN');
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(4001);
  const fallback = await pending;
  assert.equal((await fallback.json()).data.source, 'kyberswap');
  assert.equal(fallback.headers.get('x-reference-ttl-ms'), '999');
  assert.equal(fallback.headers.get('x-reference-elapsed-ms'), '4001');
  const hit = await call('208', {}, 'VN');
  assert.equal(hit.headers.get('x-reference-elapsed-ms'), '0');
});

test('429 backs off only the throttled provider and honors Retry-After across inputs', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('https://api.velora.xyz/')) return Response.json(veloraQuote('210', '123'));
    return new Response('slow down', { status: 429, headers: { 'Retry-After': '17' } });
  });
  const res = await kyberOnly('209');
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '17');
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
  t.mock.timers.tick(4000);
  assert.equal((await kyberOnly('210')).headers.get('retry-after'), '13');
  assert.equal((await (await call('210', {}, 'LU')).json()).data.source, 'velora');
  assert.equal(upstream.mock.callCount(), 2);
  t.mock.timers.tick(13000);
  await kyberOnly('211');
  assert.equal(upstream.mock.callCount(), 3);
});
