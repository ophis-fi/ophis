import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSigner, signBytes } from '@solana/kit';
import { sunriseHistoryMessage } from '../dist/sunrise-history.js';
import { onRequest } from '../../../functions/api/sunrise/[action].ts';

const origin = 'https://swap.ophis.fi';
const signer = await generateKeyPairSigner();
const limits = {
  idFromName: (x) => x,
  get: () => ({ fetch: () => Response.json({ success: true }) }),
};
async function proof(issued = Date.now(), site = origin) {
  const message = new TextEncoder().encode(sunriseHistoryMessage(site, signer.address, issued));
  const signature = Buffer.from(await signBytes(signer.keyPair.privateKey, message)).toString(
    'hex',
  );
  return { wallet: signer.address, issued, signature };
}
function call(body) {
  return onRequest({
    request: new Request(origin + '/api/sunrise/history', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env: { SUNRISE_API_KEY: 'fixture', OPHIS_RELAY_RATE_LIMITER: limits },
    params: { action: 'history' },
  });
}

test('wallet history verifies the signed message, binds the wallet across pages and excludes the proof from upstream', async (t) => {
  const signed = await proof();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests++;
    const query = new URL(url);
    assert.equal(query.origin + query.pathname, 'https://api.sunrise.xyz/v1/orders');
    assert.equal(query.searchParams.get('walletAddress'), signer.address);
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.ok(!JSON.stringify(init.headers).includes(signed.signature));
    if (requests === 1) {
      assert.equal(query.searchParams.size, 1);
      return Response.json({
        success: true,
        data: {
          count: 1,
          orders: [
            {
              type: 'rfq',
              orderId: 'test-order',
              status: 'OPEN',
              details: { openTxHash: '2'.repeat(87) },
            },
          ],
          pagination: { nextCursor: 'page_TWO' },
        },
      });
    }
    assert.equal(query.searchParams.get('cursor'), 'page_TWO');
    return Response.json({
      success: true,
      data: { count: 0, orders: [], pagination: { nextCursor: null } },
    });
  });
  const first = await call(signed);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const page = await first.json();
  assert.equal(page.orders[0].status, 'OPEN');
  const last = await call({ ...signed, cursor: page.next });
  assert.deepEqual(await last.json(), { orders: [], next: null });
  assert.equal(requests, 2);
});

test('rejects changed wallets, origins, timestamps, cursors and malformed signatures before contacting Sunrise', async (t) => {
  const net = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'));
  const other = await generateKeyPairSigner();
  const valid = await proof();
  for (const body of [
    { ...valid, wallet: other.address },
    { ...valid, wallet: '1'.repeat(44) },
    { ...valid, signature: '0'.repeat(128) },
    { ...valid, issued: valid.issued - 1 },
    await proof(Date.now() - 125_000),
    await proof(Date.now() + 60_000),
    await proof(Date.now(), 'https://example.invalid'),
  ])
    assert.equal((await call(body)).status, 403);
  for (const body of [
    { ...valid, cursor: '../bad' },
    { ...valid, walletAddress: other.address },
  ])
    assert.equal((await call(body)).status, 400);
  assert.equal(net.mock.callCount(), 0);
});
