import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest } from '../../functions/api/sunrise/[action].ts';

const stock = 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb';
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const tx = '2'.repeat(87);
const listed = {
  address: stock,
  symbol: 'SPCX',
  name: 'SpaceX',
  decimals: 6,
  issuer: 'backpack_securities',
  chain: 'solana',
  assetClass: 'stock',
};
const page = { tokens: [listed], pagination: { nextCursor: null } };
const quote = {
  routeName: 'rfq-fill',
  fromToken: usdc,
  toToken: stock,
  fromAmount: '99',
  toAmount: '8',
};
const ask = { mint: stock, direction: 'buy', amount: '100' };
const namespace = {
  idFromName: (id: string) => id,
  get: () => ({ fetch: () => Response.json({ success: true }) }),
};
function call(action: string, input?: unknown, limits = namespace, query = '') {
  const request = new Request(
    'https://swap.ophis.fi/api/sunrise/' + action + query,
    input === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        },
  );
  return onRequest({
    request,
    params: { action },
    env: { SUNRISE_API_KEY: 'test-fixture', OPHIS_RELAY_RATE_LIMITER: limits },
  } as never);
}

test('availability distinguishes a disabled catalog from a request failure', async () => {
  const request = new Request('https://swap.ophis.fi/api/sunrise/availability');
  const disabled = await onRequest({
    request,
    params: { action: 'availability' },
    env: {},
  } as never);
  assert.equal(disabled.status, 200);
  assert.deepEqual(await disabled.json(), { available: false });
  assert.deepEqual(await (await call('availability')).json(), { available: true });
});

test('issuer discovery follows cursors and omits unrelated issuers', async (t) => {
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    seen.push(url);
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer test-fixture');
    assert.equal(options.redirect, 'manual');
    return Response.json({
      success: true,
      data:
        seen.length === 1
          ? { tokens: [{ ...listed, issuer: 'other' }], pagination: { nextCursor: 'page+2' } }
          : page,
    });
  });
  const r = await call('markets');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), {
    defaultMint: stock,
    markets: [{ mint: stock, symbol: 'SPCX', name: 'SpaceX', decimals: 6 }],
  });
  assert.equal(new URL(seen[1]).searchParams.get('issuer'), 'backpack_securities');
  assert.equal(new URL(seen[1]).searchParams.get('cursor'), 'page+2');
});

test('quote returns only the RFQ amounts, allows rounded buys, and accepts sales', async (t) => {
  let sell = false;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/tokens?')) return Response.json({ success: true, data: page });
    assert.equal(url, 'https://api.sunrise.xyz/v1/quotes');
    const body = JSON.parse(String(init.body));
    assert.deepEqual(body, {
      fromToken: sell ? stock : usdc,
      toToken: sell ? usdc : stock,
      fromAmount: '100',
    });
    const rfq = sell ? { ...quote, ...body } : quote;
    return Response.json({
      success: true,
      data: {
        quotes: [
          { ...rfq, routeName: 'prop-amm', toAmount: '900' },
          { ...rfq, unsignedTransaction: 'provider-only' },
        ],
      },
    });
  });
  for (const direction of ['buy', 'sell']) {
    sell = direction === 'sell';
    const r = await call('quote', { ...ask, direction });
    assert.equal(r.status, 200);
    const result = await r.json();
    assert.equal(result.fromAmount, sell ? '100' : '99');
    assert.equal(result.toAmount, '8');
    assert.ok(result.refreshAt > Date.now() && result.refreshAt <= Date.now() + 10_000);
    assert.deepEqual(Object.keys(result).sort(), ['fromAmount', 'refreshAt', 'toAmount']);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
});

test('client parameters, quota and invalid inputs stop before upstream', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected network');
  });
  for (const body of [
    { ...ask, fromAddress: stock },
    { ...ask, amount: '18446744073709551616' },
    { ...ask, amount: '0' },
    { ...ask, amount: 'a'.repeat(1000) },
  ])
    assert.equal((await call('quote', body)).status, 400);
  const limited = { ...namespace, get: () => ({ fetch: () => Response.json({ success: false }) }) };
  assert.equal((await call('quote', ask, limited)).status, 429);
  assert.equal((await call('execute', ask)).status, 404);
  assert.equal(fetch.mock.callCount(), 0);
});

test('refuses substituted mints, overspending and stale quotes and preserves market closure', async (t) => {
  let upstream: unknown;
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    Response.json({ success: true, data: url.includes('/tokens?') ? page : upstream }),
  );
  for (const change of [
    { toToken: usdc },
    { fromAmount: '101' },
    { toAmount: '0' },
    { expiresAt: '2020-01-01' },
  ]) {
    upstream = { quotes: [{ ...quote, ...change }] };
    assert.equal((await call('quote', ask)).status, 502);
  }
  upstream = {
    quotes: [{ ...quote, routeName: 'prop-amm' }],
    unavailableRoutes: [{ routeName: 'rfq-fill', code: 'market_closed' }],
  };
  assert.deepEqual(await (await call('quote', ask)).json(), { code: 'market_closed' });
  upstream = { quotes: [], unavailableRoutes: [{ code: 'geo_blocked' }] };
  assert.deepEqual(await (await call('quote', ask)).json(), { code: 'geo_blocked' });
  assert.equal((await call('quote', { ...ask, mint: usdc })).status, 400);
});

test('reconciles all touched orders and distinguishes provisional and partial fills', async (t) => {
  let response = () =>
    Response.json({
      success: true,
      data: {
        txHash: tx,
        orders: [
          {
            type: 'rfq',
            orderId: 'provider-order-52',
            status: 'FILLED',
            details: { openTxHash: tx },
          },
          {
            type: 'rfq',
            orderId: usdc,
            status: 'PARTIALLY_FILLED',
            details: { openTxHash: tx, deliveredAmountRaw: '4', returnedAmountRaw: '2' },
          },
        ],
      },
    });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'https://api.sunrise.xyz/v1/orders/' + tx);
    return response();
  });
  const req = () => call('order', undefined, namespace, '?tx=' + tx);
  const r = await req();
  const { orders } = await r.json();
  assert.deepEqual(
    orders.map((o: { status: string }) => o.status),
    ['FINALIZING', 'PARTIALLY_FILLED'],
  );
  assert.deepEqual([orders[1].delivered, orders[1].returned], ['4', '2']);
  response = () => Response.json({ success: false, error: { code: 'not_found' } }, { status: 404 });
  assert.deepEqual(await (await req()).json(), { code: 'not_indexed' });
  response = () => Response.json({ success: true, data: { txHash: stock, orders: [] } });
  assert.equal((await req()).status, 502);
});

test('provider redirects are refused without forwarding the partner key', async (t) => {
  const net = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'manual');
    return Response.redirect('https://example.invalid/', 302);
  });
  assert.equal((await call('markets')).status, 502);
  assert.equal(net.mock.callCount(), 1);
});

test('price preview preserves the provider’s region decision', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url.includes('/tokens?')
      ? Response.json({ success: true, data: page })
      : Response.json({ success: false, error: { code: 'geo_blocked' } }, { status: 403 }),
  );
  const res = await call('quote', ask);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { code: 'geo_blocked' });
});

test('time spent waiting for Sunrise counts towards the preview lifetime', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let delay = 4000;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('/tokens?')) return Response.json({ success: true, data: page });
    now += delay;
    return Response.json({ success: true, data: { quotes: [quote] } });
  });
  const result = await (await call('quote', ask)).json();
  assert.equal(result.refreshAt - now, 6000);
  delay = 10_000;
  assert.equal((await call('quote', ask)).status, 502);
});

test('stock details are bound to the selected mint and retain only reported financial values', async (t) => {
  let token: Record<string, unknown> = {
    ...listed,
    stock: {
      ticker: 'SPCX',
      exchange: { name: 'Example Exchange' },
      currency: 'USD',
      marketCap: 1234,
      earnings: [
        { reportDate: '2026-09-11', eps: { reported: -0.1 } },
        ...Array(5).fill({ reportDate: '2026-12-11', eps: { reported: null, estimated: 1.2 } }),
        { reportDate: '2026-06-11', eps: { reported: 0.3 } },
      ],
      dividends: [{ exDividendDate: '2026-01-03', amountPerShare: 0.01234 }],
      shares: { outstanding: { basic: 123, date: '2026-09-30' } },
    },
  };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('/tokens?')) return Response.json({ success: true, data: page });
    assert.equal(url, 'https://api.sunrise.xyz/v1/tokens/' + stock);
    return Response.json({ success: true, data: { token } });
  });
  const req = () => call('stock', undefined, namespace, '?mint=' + stock);
  assert.deepEqual(await (await req()).json(), {
    mint: stock,
    ticker: 'SPCX',
    currency: 'USD',
    exchange: 'Example Exchange',
    marketCap: 1234,
    earnings: { date: '2026-09-11', value: -0.1 },
    shares: { date: '2026-09-30', value: 123 },
    dividend: { date: '2026-01-03', value: 0.01234 },
  });
  token = { ...listed, stock: { ticker: 'SPCX', currency: null, exchange: null } };
  assert.deepEqual(await (await req()).json(), {
    mint: stock,
    ticker: 'SPCX',
    currency: null,
    exchange: null,
    marketCap: null,
    earnings: null,
    shares: null,
    dividend: null,
  });
  token = { ...token, address: usdc };
  assert.equal((await req()).status, 502);
  assert.equal((await call('stock', undefined, namespace, '?mint=' + usdc)).status, 400);
});

test('stock trading requires an enabled same-origin request and preserves wallet refusals', async (t) => {
  const origin = 'https://swap.ophis.fi';
  const secret = 'ab'.repeat(32);
  const trader = '11111111111111111111111111111111';
  const request = (action: string, key: string, source?: string) =>
    onRequest({
      request: new Request(origin + '/api/sunrise/' + action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(source && { origin: source }) },
        body: JSON.stringify({ ...ask, trader }),
      }),
      params: { action },
      env: {
        OPHIS_RELAY_RATE_LIMITER: namespace,
        SUNRISE_API_KEY: 'test-fixture',
        SUNRISE_APPROVAL_KEY: key,
      },
    } as never);
  const provider = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url.endsWith('/v1/quotes')) {
      assert.equal(JSON.parse(String(options.body)).fromAddress, trader);
      return Response.json({ success: false, error: { code: 'address_blocked' } }, { status: 403 });
    }
    assert.ok(url.includes('/v1/tokens'));
    return Response.json({ success: true, data: page });
  });
  for (const action of ['prepare', 'execute']) {
    assert.equal((await request(action, '', origin)).status, 404);
    assert.equal((await request(action, secret)).status, 403);
    assert.equal((await request(action, secret, 'https://other.invalid')).status, 403);
  }
  assert.equal((await request('execute', secret, origin)).status, 400);
  assert.equal(provider.mock.callCount(), 0);
  const response = await request('prepare', secret, origin);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { code: 'address_blocked' });
});
