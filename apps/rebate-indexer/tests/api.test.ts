import { test, expect, afterEach, vi } from 'vitest';
import { type FastifyInstance } from 'fastify';

// Mock the db module so buildApiServer can be imported without a real DATABASE_URL.
// The /health and rate-limit tests exercise the HTTP layer only.
vi.mock('../src/db/index.js', () => ({
  sql: Object.assign(async (strings: TemplateStringsArray) => {
    const text = Array.isArray(strings) ? strings.join('') : String(strings);
    if (text.includes('SELECT (EXISTS (SELECT 1 FROM existing) OR EXISTS (SELECT 1 FROM inserted)) AS accepted')) {
      return [{ accepted: process.env.REBATE_ENROLLMENT_QUEUE_MAX !== '0' }];
    }
    if (text.includes('AS ready') && text.includes('defillama_backfill_wallets')) {
      return [{ ready: process.env.TEST_DEFILLAMA_BACKFILL_PENDING !== '1' }];
    }
    return [];
  }, {
    unsafe: async () => [],
    begin<T>(_mode: string, run: (reader: unknown) => T) { return run(this); },
  }),
  db: {
    select: () => ({
      from: (table: unknown) => ({
        orderBy: () => ({ limit: async () => [] }),
        where: async () =>
          table === 'rebateBatches' ? [{ id: 1, status: 'proposed' }] : [{ batchId: 1 }],
      }),
    }),
  },
  schema: {
    rebateBatches: 'rebateBatches',
    rebateBatchEntries: 'rebateBatchEntries',
  },
}));

// Also mock tierer so /tier/:wallet doesn't need DB.
vi.mock('../src/tierer.js', () => ({
  getWalletStatus: async () => ({ tier: { name: 'none' }, volume_30d_usd: 0 }),
}));

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  delete process.env.REBATE_INDEXER_ADMIN_TOKEN;
  delete process.env.REBATE_ENROLLMENT_QUEUE_MAX;
  delete process.env.TEST_DEFILLAMA_BACKFILL_PENDING;
});

// Must import AFTER vi.mock() calls above are hoisted.
const { buildApiServer } = await import('../src/api.js');

test('429 returns statusCode 429 (not 500), and body carries statusCode field', async () => {
  app = await buildApiServer();
  // /health allows 200/min; hammer it past the limit
  for (let i = 0; i < 205; i++) {
    await app.inject({ method: 'GET', url: '/health' });
  }
  const res = await app.inject({ method: 'GET', url: '/health' });
  expect(res.statusCode).toBe(429);
  const body = JSON.parse(res.body);
  // F1: the response body must carry statusCode 429 (not 500 or missing)
  expect(body.statusCode).toBe(429);
  expect(body.error).toBe('too many requests');
  expect(body.retryAfter).toBeDefined();
});

test('404 handler returns 404 with JSON body', async () => {
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/nonexistent-path' });
  expect(res.statusCode).toBe(404);
  expect(JSON.parse(res.body)).toMatchObject({ error: 'not found' });
});

test('/stats returns public cumulative JSON for an API client', async () => {
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/stats' });
  expect(res.statusCode).toBe(200);
  const body = JSON.parse(res.body);
  expect(body.ok).toBe(true);
  // Pre-existing fields: names and types must never change (public API compat).
  expect(body).toHaveProperty('totalVolumeUsd');
  expect(body).toHaveProperty('totalTrades');
  expect(body).toHaveProperty('distinctTraders');
  expect(Array.isArray(body.byChain)).toBe(true);
  // Lifetime average trade size: null until the first trade (mocked db = empty).
  expect(body).toHaveProperty('avgTradeUsd');
  expect(body.avgTradeUsd).toBeNull();
  expect(body).toMatchObject({
    dataAsOf: null,
    dataFresh: false,
    dataStatus: 'degraded',
    dataStaleReason: 'never_refreshed',
  });
  // Static execution-model facts (configuration only, no indexed data).
  expect(body.execution).toEqual({
    mevProtection: 'batch-auction',
    settlementModel: 'intent, uniform clearing price',
    solverCompetition: {
      sovereignChains: [
        { chainId: 10, solvers: 11 },
        { chainId: 4663, solvers: 6 },
        { chainId: 5042, solvers: 5 },
      ],
      hostedChains: 'CoW Protocol solver network',
    },
    improvementSplit: {
      sovereign: 'On in-market orders on Optimism, Robinhood Chain and Arc, Ophis retains 80% of volatile improvement (99 bps cap) or 50% of stable improvement (20 bps cap). Arc uses the same capped backend improvement policy for in-market orders.',
      hosted: 'The same Ophis capped capture applies, plus CoW Protocol quote-improvement fees upstream',
    },
  });
  // Security invariant: the public JSON must never grow current-cycle 30d
  // volume or next-payout timing fields (front-runner signals, admin-only).
  for (const key of Object.keys(body)) {
    expect(key).not.toMatch(/30d|payout|cycle/i);
  }
});

test('/stats serves a styled HTML page to a browser (Accept: text/html)', async () => {
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/stats?chain=1&sort=chain-asc', headers: { accept: 'text/html' } });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toContain('text/html');
  expect(res.body).toContain('How trades settle. What we have indexed.');
  expect(res.body).toContain('14 EVM networks, including retired Unichain');
  expect(res.headers['content-security-policy']).toContain("form-action 'self'");
  expect(res.headers['content-security-policy']).toContain("img-src 'self'");
  expect(res.body).toContain('<option value="1" selected>');
  expect(res.body).toContain('aria-sort="ascending"');
});

test('chain icons are served locally from the fixed map, with unknown paths rejected', async () => {
  app = await buildApiServer();
  const icon = await app.inject({ method: 'GET', url: '/chain-icons/1' });
  expect(icon.statusCode).toBe(200);
  expect(icon.headers['content-type']).toContain('image/png');
  expect(icon.headers['x-content-type-options']).toBe('nosniff');
  expect(icon.rawPayload.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect((await app.inject({ method: 'GET', url: '/chain-icons/99999' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'GET', url: '/chain-icons/%2e%2e%2f.env' })).statusCode).toBe(404);
});

test('/defillama returns bounded daily protocol aggregates only', async () => {
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/defillama?date=2026-08-03' });
  expect(res.statusCode).toBe(200);
  expect(JSON.parse(res.body)).toEqual({
    ok: true,
    date: '2026-08-03',
    totals: {
      volumeUsd: 0,
      feesUsd: 0,
      revenueUsd: 0,
      supplySideRevenueUsd: 0,
      trades: 0,
      transactions: 0,
      users: 0,
    },
    chains: [],
  });
  expect(res.body.toLowerCase()).not.toMatch(/wallet|order|referral|payout/);
  expect(res.headers['cache-control']).toBe('public, max-age=300');
});

test('/defillama fails closed while settlement history is backfilling', async () => {
  process.env.TEST_DEFILLAMA_BACKFILL_PENDING = '1';
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/defillama?date=2026-08-03' });
  expect(res.statusCode).toBe(503);
  expect(JSON.parse(res.body)).toEqual({ error: 'DefiLlama settlement history backfill in progress' });
});

test('/defillama rejects missing and impossible dates', async () => {
  app = await buildApiServer();
  const missing = await app.inject({ method: 'GET', url: '/defillama' });
  const impossible = await app.inject({ method: 'GET', url: '/defillama?date=2026-02-30' });
  expect(missing.statusCode).toBe(400);
  expect(impossible.statusCode).toBe(400);
});

test.each(['abc', '0', '01', '130x', '11155111', '1&chainIds=10', '1,1', '1,130x', ',1', '1,', '1,11155111', '99999999999999999999'])(
  '/defillama rejects invalid or unsupported chain scope %s', async (chainId) => {
    app = await buildApiServer();
    expect((await app.inject({ url: `/defillama?date=2026-08-03&chainIds=${chainId}` })).statusCode).toBe(400);
  },
);

test('/earnings/:appCode returns keyless per-appCode JSON, scoped + disclaimed, with no leak', async () => {
  app = await buildApiServer();
  // The mocked db returns [] for every query, so this exercises the route wiring +
  // the empty-integrator shape (all-zero, disclaimer intact, registered false).
  const res = await app.inject({ method: 'GET', url: '/earnings/acme-dapp' });
  expect(res.statusCode).toBe(200);
  const body = JSON.parse(res.body);
  expect(body.ok).toBe(true);
  expect(body.appCode).toBe('acme-dapp');
  expect(typeof body.disclaimer).toBe('string');
  expect(body.disclaimer).toContain('paid out by CoW under CoW terms; not guaranteed by Ophis');
  expect(body.sovereignChains).toEqual([10, 4663, 5042]);
  expect(body.routedVolumeUsd).toMatchObject({ total: 0, sovereign: 0, hosted: 0 });
  expect(body.ownFeeAccruedUsd).toMatchObject({ sovereignGuaranteed: 0, hostedAccrued: 0 });
  expect(body.referral.registered).toBe(false);
  expect(Array.isArray(body.byChain)).toBe(true);
  // Front-runner leak guard: no aggregate 30d / next-payout / current-cycle signals.
  const lower = res.body.toLowerCase();
  for (const forbidden of ['30d', 'nextpayout', 'next_batch', 'currentcycle', 'estimated']) {
    expect(lower).not.toContain(forbidden);
  }
});

test('/earnings/:appCode rejects an invalid appCode with 400', async () => {
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/earnings/AB' }); // too short + fails grammar after lowercasing
  expect(res.statusCode).toBe(400);
  expect(JSON.parse(res.body)).toMatchObject({ error: 'invalid appCode' });
});

test('/health exposes the fetcher + pipeline liveness fields', async () => {
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/health' });
  expect(res.statusCode).toBe(200);
  const body = JSON.parse(res.body);
  expect(body.ok).toBe(true);
  // Liveness heartbeats (values null under the mocked db; the KEYS must always be
  // present): last_fetch_attempt = any fetch run (incl. backfill);
  // last_pipeline_run_at = the nightly cron tick (survives redeploys);
  // last_batcher_run_at = the last first-of-month run (the monthly Safe batcher).
  expect(body).toHaveProperty('last_fetch');
  expect(body).toHaveProperty('last_fetch_attempt');
  expect(body).toHaveProperty('last_pipeline_run_at');
  expect(body).toHaveProperty('last_batcher_run_at');
  expect(body).toMatchObject({
    last_public_data_refresh_at: null,
    data_as_of: null,
    data_fresh: false,
    data_status: 'degraded',
    data_stale_reason: 'never_refreshed',
  });
  expect(body).toHaveProperty('pending_batches');
});

test.each(['/status', '/batches', '/batches/1'])(
  '%s requires configured admin auth',
  async (url) => {
    app = await buildApiServer();
    const res = await app.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toMatchObject({ error: 'admin auth not configured' });
  },
);

// Synthetic, zero-entropy placeholders built at runtime (never as a literal
// `Bearer <token>` string) so secret scanners don't flag them. Both are >=
// ADMIN_TOKEN_MIN_LEN (32) chars; the "wrong" one differs from the configured
// one so assertAdminAuth returns 401.
const TEST_ADMIN_TOKEN = 'x'.repeat(40);
const WRONG_ADMIN_TOKEN = 'y'.repeat(40);

test.each(['/status', '/batches', '/batches/1'])(
  '%s rejects missing and wrong admin bearer tokens',
  async (url) => {
    process.env.REBATE_INDEXER_ADMIN_TOKEN = TEST_ADMIN_TOKEN;
    app = await buildApiServer();

    const missing = await app.inject({ method: 'GET', url });
    expect(missing.statusCode).toBe(401);
    expect(JSON.parse(missing.body)).toMatchObject({ error: 'unauthorized' });

    const wrong = await app.inject({
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${WRONG_ADMIN_TOKEN}` },
    });
    expect(wrong.statusCode).toBe(401);
    expect(JSON.parse(wrong.body)).toMatchObject({ error: 'unauthorized' });
  },
);

test.each(['/status', '/batches', '/batches/1'])(
  '%s allows the exact configured admin bearer token',
  async (url) => {
    process.env.REBATE_INDEXER_ADMIN_TOKEN = TEST_ADMIN_TOKEN;
    app = await buildApiServer();

    const res = await app.inject({
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    });
    expect(res.statusCode).toBe(200);
  },
);

// CORS preflight regression guard. The signed POSTs (/partner, /ref/bind,
// /ref/codes) send content-type: application/json -> a non-safelisted header
// that forces a browser preflight. If the preflight response omits
// Allow-Methods / Allow-Headers, the browser blocks the real POST and the
// partner dashboard fails with an opaque network error. These tests lock in
// that the preflight echoes both for allowed origins (and nothing for others).
test.each(['/partner', '/ref/bind', '/ref/codes'])(
  'OPTIONS %s preflight from an allowed origin echoes Allow-Methods (POST) + Allow-Headers (content-type)',
  async (url) => {
    app = await buildApiServer();
    const res = await app.inject({
      method: 'OPTIONS',
      url,
      headers: {
        origin: 'https://swap.ophis.fi',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://swap.ophis.fi');
    expect(String(res.headers['access-control-allow-methods'])).toContain('POST');
    expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('content-type');
  },
);

test('OPTIONS preflight from a DISALLOWED origin sets no CORS headers', async () => {
  app = await buildApiServer();
  const res = await app.inject({
    method: 'OPTIONS',
    url: '/partner',
    headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
  });
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
  expect(res.headers['access-control-allow-methods']).toBeUndefined();
});

// /xp/:wallet — public per-wallet lifetime XP for the Cash Prize page.
test('/xp/:wallet returns 200 with xp 0 for an unknown wallet (never 404)', async () => {
  app = await buildApiServer();
  const res = await app.inject({
    method: 'GET',
    url: '/xp/0x04981fF1F1a901B0F5221af38E7Ee4ACa8353A27',
  });
  expect(res.statusCode).toBe(200);
  const body = JSON.parse(res.body);
  // Wallet is echoed lowercased; unknown wallet = zero progress, not an error.
  expect(body.wallet).toBe('0x04981ff1f1a901b0f5221af38e7ee4aca8353a27');
  expect(body.xp).toBe(0);
  expect(body.lifetimeVolumeUsd).toBe(0);
  expect(body.generatedAt).toBeDefined();
  // Lagging/cumulative invariant: same rule as /stats — no current-cycle
  // or payout-timing fields on this public surface.
  for (const key of Object.keys(body)) {
    expect(key).not.toMatch(/30d|payout|cycle/i);
  }
});


test('/tier/:wallet rejects new enrollments when the global admission queue is full', async () => {
  process.env.REBATE_ENROLLMENT_QUEUE_MAX = '0';
  app = await buildApiServer();
  const res = await app.inject({
    method: 'GET',
    url: '/tier/0x04981fF1F1a901B0F5221af38E7Ee4ACa8353A27',
  });
  expect(res.statusCode).toBe(429);
  expect(JSON.parse(res.body)).toMatchObject({ error: expect.stringContaining('enrollment queue is full') });
});

test('/tier/:wallet never enrolls an eth-flow router contract, even with the queue open', async () => {
  // Queue open (max unset -> mocked sql accepts). The canonical CoW eth-flow prod
  // router enrolled through this exact route is how its owner-scoped fetch began
  // mis-storing Ophis trades with wallet = the router (repair/routerTrades.ts).
  app = await buildApiServer();
  const res = await app.inject({
    method: 'GET',
    url: '/tier/0xba3cb449bd2b4adddbc894d8697f5170800eadec',
  });
  expect(res.statusCode).toBe(429);
  // A human wallet through the same open queue still enrolls fine.
  const human = await app.inject({
    method: 'GET',
    url: '/tier/0x04981fF1F1a901B0F5221af38E7Ee4ACa8353A27',
  });
  expect(human.statusCode).toBe(200);
});

test('/xp/:wallet rejects new enrollments when the global admission queue is full', async () => {
  process.env.REBATE_ENROLLMENT_QUEUE_MAX = '0';
  app = await buildApiServer();
  const res = await app.inject({
    method: 'GET',
    url: '/xp/0x04981fF1F1a901B0F5221af38E7Ee4ACa8353A27',
  });
  expect(res.statusCode).toBe(429);
  expect(JSON.parse(res.body)).toMatchObject({ error: expect.stringContaining('enrollment queue is full') });
});

test('/xp/:wallet rejects a malformed address with 400', async () => {
  app = await buildApiServer();
  const res = await app.inject({ method: 'GET', url: '/xp/not-a-wallet' });
  expect(res.statusCode).toBe(400);
  expect(JSON.parse(res.body)).toMatchObject({ error: 'invalid wallet address' });
});
