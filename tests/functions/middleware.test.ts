import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest } from '../../functions/_middleware.ts';

function request(path: string, response = new Response('Not found', { status: 404 }), host = 'swap.ophis.fi') {
  return onRequest({
    request: new Request(`https://${host}${path}`),
    next: async () => response,
    env: { ASSETS: { fetch: async () => new Response('Business') } },
  } as unknown as Parameters<typeof onRequest>[0]);
}

test('legacy trade and information URLs redirect to their hash route, retaining parameters', async () => {
  for (const path of ['/about', '/legal/', '/profile', '/claim', '/account/tokens', '/otc/12',
    '/4663/swap/USDC/ETH?amount=1&ref=abc', '/swap/hooks/_/_', '/1/widget/limit/ETH/USDC',
    '/1/account-proxy/help', '/1/account-proxy/0x123/recover/0x456']) {
    const res = await request(path);
    assert.equal(res.status, 301, path);
    assert.equal(res.headers.get('location'), `https://swap.ophis.fi/#${path}`);
  }
});

test('swap and business contact paths use the landing form without forwarding parameters', async () => {
  for (const host of ['swap.ophis.fi', 'business.ophis.fi']) {
    for (const path of ['/contact', '/contact/?address=private']) {
      const response = await request(path, undefined, host);
      assert.equal(response.status, 301);
      assert.equal(response.headers.get('location'), 'https://ophis.fi/contact');
    }
  }
  assert.equal((await request('/contact', new Response('Contact'), 'ophis.fi')).status, 200);
});

test('unknown routes retain the native 404 instead of redirecting to the app', async () => {
  for (const path of ['/does-not-exist', '/about/missing', '/1/swap/a/b/extra', '/arbitrary.html']) {
    assert.equal((await request(path)).status, 404, path);
  }
});

test('API responses, existing static pages and app root pass through', async () => {
  for (const path of ['/', '/api/intent', '/ophis-fee-safe-robinhood-ceremony.html']) {
    const res = await request(path, new Response('Existing content'));
    assert.equal(res.status, 200, path);
    assert.equal(await res.text(), 'Existing content');
  }
  assert.equal(await (await request('/', undefined, 'business.ophis.fi')).text(), 'Business');
});

test('missing bundles and old HTML fallbacks cannot receive immutable cache headers', async () => {
  for (const status of [200, 404]) {
    const res = await request('/static/missing.js', new Response('<html>Error</html>', {
      status, headers: { 'content-type': 'text/html', 'cache-control': 'public,max-age=31536000,immutable' },
    }));
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
});

test('docs aliases preserve the path and cannot redirect to another host', async () => {
  for (const path of ['/docs', '/docs/fees', '/docs///example.com']) {
    const res = await request(path);
    assert.equal(res.status, 301);
    assert.equal(new URL(res.headers.get('location') || '').hostname, 'docs.ophis.fi');
  }
  assert.equal((await request('/docs/fees?x=1')).headers.get('location'), 'https://docs.ophis.fi/fees?x=1');
});

test('POST body limits cancel chunked input before forwarding or waiting for cancellation', async () => {
  for (const path of ['/api/intent', '/api/beat-market', '/api/intent/', '/api/relay/quote']) {
    const limit = path === '/api/relay/quote' ? 4096 : 64 * 1024;
    let reads = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads++;
        if (reads === 1) controller.enqueue(new Uint8Array(limit + 1));
        else controller.error(new Error('oversized body must not be drained'));
      },
      cancel() {
        cancelled = true;
        return new Promise<void>(() => {});
      },
    }, { highWaterMark: 0 });
    const res = await onRequest({
      request: new Request(`https://swap.ophis.fi${path}`, { method: 'POST', body, duplex: 'half' } as RequestInit),
      next: async () => { throw new Error('must not forward oversized input'); },
    } as unknown as Parameters<typeof onRequest>[0]);
    assert.equal(res.status, 413);
    assert.equal(cancelled, true);
    assert.equal(reads, 1);
    assert.equal(body.locked, false);
  }
});

test('Relay POSTs enforce the 4096-byte limit before the handler reads the body', async () => {
  for (const [body, status] of [
    ['{}' + ' '.repeat(4094), 200],
    ['{}' + ' '.repeat(4095), 413],
    [JSON.stringify({ text: '€'.repeat(1600) }), 413],
  ] as const) {
    let forwarded = false;
    const res = await onRequest({
      request: new Request('https://swap.ophis.fi/api/relay/quote', {
        method: 'POST', body, headers: { 'content-length': '2' },
      }),
      next: async (request: Request) => {
        forwarded = true;
        return new Response(await request.text());
      },
    } as unknown as Parameters<typeof onRequest>[0]);
    assert.equal(res.status, status);
    assert.equal(forwarded, status === 200);
    if (status === 200) assert.equal(await res.text(), body);
  }
});

test('POST limits count UTF-8 bytes and preserve a valid body through the middleware', async () => {
  for (const [body, headers, status] of [
    [JSON.stringify({ text: 'swap € for ETH' }), {}, 200],
    [JSON.stringify({ text: '€'.repeat(24 * 1024) }), {}, 413],
    ['{}', { 'content-length': String(64 * 1024 + 1) }, 413],
  ] as const) {
    const res = await onRequest({
      request: new Request('https://swap.ophis.fi/api/intent', { method: 'POST', body, headers }),
      next: async (forwarded: Request) => new Response(await forwarded.text()),
    } as unknown as Parameters<typeof onRequest>[0]);
    assert.equal(res.status, status);
    if (status === 200) assert.equal(await res.text(), body);
  }
});


test('business root rewrite forwards the rebuilt POST request', async () => {
  const body = JSON.stringify({ text: 'business €' });
  const res = await onRequest({
    request: new Request('https://business.ophis.fi/', {
      method: 'POST', body, headers: { 'content-type': 'application/json' },
    }),
    env: { ASSETS: { fetch: async (forwarded: Request) => {
      assert.equal(new URL(forwarded.url).pathname, '/business/');
      assert.equal(forwarded.method, 'POST');
      assert.equal(forwarded.headers.get('content-type'), 'application/json');
      return new Response(await forwarded.text());
    } } },
  } as unknown as Parameters<typeof onRequest>[0]);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), body);
});


test('private documents and runtime replace the public CSP, reject external framing and remain uncached', async () => {
  for (const path of ['/private-swap/', '/private/index.html', '/private/assets/runtime.js']) {
    const res = await request(path, new Response('Private content', { headers: {
      'Content-Security-Policy': "script-src https://www.googletagmanager.com; frame-ancestors *",
    } }));
    const policy = res.headers.get('Content-Security-Policy') || '';
    assert.match(policy, /script-src 'self'/);
    assert(!policy.includes('googletagmanager'));
    assert.match(policy, /frame-ancestors 'self'/);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(res.headers.get('X-Frame-Options'), 'SAMEORIGIN');
    if (path === '/private-swap/') assert.equal(res.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  }
});
