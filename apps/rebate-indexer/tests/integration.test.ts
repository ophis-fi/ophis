import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { runMigrations } from '../src/db/migrate.js';
import { runScorer } from '../src/scorer.js';
import { startPg, stopPg } from './fixtures/pgContainer.js';

const COW = 'https://api.cow.fi';

const trade = (uid: string, owner: string, sellAmount = '1000000000000000000') => ({
  blockNumber: 35_000_000,
  logIndex: 1,
  orderUid: uid,
  owner,
  sellToken: '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1',
  buyToken:  '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83',
  sellAmount,
  buyAmount: '2500000000',
  txHash: '0x' + '11'.repeat(32),
});

let pg: StartedPostgreSqlContainer;
// Relative recent timestamp — the trade's block_timestamp comes from this and the
// `wallets` matview only counts trades within the last 30 days. A hardcoded date
// silently ages out of the window (it did, on 2026-05-31), so compute it from now.
const RECENT_ISO = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
const handlers = {
  trades: [] as any[],
  order: (uid: string) => ({
    uid,
    owner: '0x' + 'a'.repeat(40),
    sellToken: '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1',
    buyToken:  '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83',
    sellAmount: '1000000000000000000',
    buyAmount:  '2500000000',
    appData: '0xabc',
    // A legit Ophis order carries the partner fee, so it reads volume_fee_bps > 0 and counts
    // toward the trader-volume matview (which now excludes fee-less recognized orders).
    fullAppData: JSON.stringify({
      appCode: 'ophis',
      metadata: { partnerFee: { recipient: '0x858f0F5eE954846D47155F5203c04aF1819eCeF8', bps: 5 } },
    }),
    creationDate: RECENT_ISO,
    status: 'fulfilled',
    executedSellAmount: '1000000000000000000',
    executedBuyAmount: '2500000000',
  }),
};
const server = setupServer(
  // xdai (chainId=100) — the chain under test
  http.get(`${COW}/xdai/api/v2/trades`, () => HttpResponse.json(handlers.trades)),
  http.get(`${COW}/xdai/api/v1/orders/:uid`, ({ params }) => HttpResponse.json(handlers.order(params.uid as string))),
  // Pricer uses CoW's native_price oracle (native-wei per token ATOM). Pick values so
  // 1 WETH prices to $2500: usd = 1e18 * np(WETH) / np(USDC.e) / 10^6 = 1e18*2500/1e12/1e6.
  http.get(`${COW}/xdai/api/v1/token/:token/native_price`, ({ params }) => {
    const t = String(params.token).toLowerCase();
    if (t === '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1') return HttpResponse.json({ price: 2500 }); // WETH
    if (t === '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83') return HttpResponse.json({ price: 1_000_000_000_000 }); // USDC.e ref
    return new HttpResponse(null, { status: 404 }); // NoLiquidity for any other token
  }),
  // Catch-all: return empty trades for all other chains so the fetcher doesn't hit real network.
  http.get(`${COW}/:chain/api/v2/trades`, () => HttpResponse.json([])),
  http.get('*/api/v2/trades', () => HttpResponse.json([])), // sovereign host roots, including Arc
);

beforeAll(async () => {
  const { container, connectionUri } = await startPg();
  pg = container;
  process.env.DATABASE_URL = connectionUri;
  process.env.COW_API_BASE = COW;
  server.listen();
  await runMigrations();
}, 60_000);

afterAll(async () => {
  server.close();
  await stopPg(pg);
});

beforeEach(async () => {
  handlers.trades = [];
});

describe('full nightly cycle', () => {
  it('fetch → price → score → tier yields expected wallet rows', async () => {
    handlers.trades = [
      trade('0x' + '0a'.repeat(56), '0x' + 'a'.repeat(40)),
      trade('0x' + '0b'.repeat(56), '0x' + 'a'.repeat(40)),
      trade('0x' + '0c'.repeat(56), '0x' + 'b'.repeat(40)),
    ];
    const { runFetcher } = await import('../src/fetcher.js');
    const { runPricer } = await import('../src/pricer.js');
    const { getWalletStatus } = await import('../src/tierer.js');
    const { sql } = await import('../src/db/index.js');

    // Owner-centric fetch: register the wallets under test so runFetcher fetches them.
    for (const w of ['a'.repeat(40), 'b'.repeat(40)]) {
      await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${w}, 'hex')) ON CONFLICT (wallet) DO NOTHING`;
    }

    await runFetcher();
    await runPricer();
    await runScorer();

    // Each WETH trade is 1 WETH × 2500 USDC/WETH = $2500 USD.
    // Wallet A had 2 trades → $5000, Wallet B had 1 → $2500. Both are below the
    // $20k Bronze floor, so both map to the 'none' tier (no rebate weight).
    const a = await getWalletStatus(('0x' + 'a'.repeat(40)) as `0x${string}`);
    const b = await getWalletStatus(('0x' + 'b'.repeat(40)) as `0x${string}`);
    expect(a.tier.name).toBe('none');
    expect(a.volume_30d_usd).toBeCloseTo(5000, 0);
    expect(b.tier.name).toBe('none');
    expect(b.volume_30d_usd).toBeCloseTo(2500, 0);
    // Integration test: real Postgres container + msw HTTP + a 3-stage pipeline
    // (fetch/price/score). The default 5s vitest timeout is too tight under loaded
    // CI runners — and a timeout here leaves this test's async DB writes in flight,
    // which then race the pruneStaleWallets test's TRUNCATE (they share wallet 'b')
    // and flake it. 30s gives ample headroom.
  }, 30_000);

  it('replay idempotency: running fetcher twice produces identical DB state', async () => {
    handlers.trades = [trade('0x' + '0d'.repeat(56), '0x' + 'a'.repeat(40))];
    const { runFetcher } = await import('../src/fetcher.js');
    const { sql } = await import('../src/db/index.js');

    await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${'a'.repeat(40)}, 'hex')) ON CONFLICT (wallet) DO NOTHING`;
    await runFetcher();
    const snap1 = await sql`SELECT * FROM trades ORDER BY trade_uid`;
    await runFetcher();
    const snap2 = await sql`SELECT * FROM trades ORDER BY trade_uid`;
    expect(snap2.length).toBe(snap1.length);
    expect(snap2.map((r: any) => r.trade_uid.toString('hex')))
      .toEqual(snap1.map((r: any) => r.trade_uid.toString('hex')));
  }, 30_000); // integration: container + 2x fetcher — generous timeout (see above)
});

describe('executed volume and rebate eligibility', () => {
  it('credits 0.0189 USD instead of a capped oracle value and keeps the trade out of Platinum', async () => {
    const { sql } = await import('../src/db/index.js');
    const { runPricer } = await import('../src/pricer.js');
    const { getWalletStatus } = await import('../src/tierer.js');
    const { TRADE_REWARDS_MINIMUM_SWAP_USD } = await import('../src/tradeRewards/config.js');
    const wallet = Buffer.alloc(20, 0x7d);
    const uid = Buffer.alloc(56, 0x7d);
    await sql`
      INSERT INTO trades (trade_uid,chain_id,wallet,block_number,block_timestamp,sell_token,buy_token,
        sell_amount,buy_amount,app_code,fee_verified,volume_fee_bps)
      VALUES (${uid},1,${wallet},26631549,now(),decode('a5479b6b7aa8afdb5ed5fd90e79a9b869995786c','hex'),
        decode('dac17f958d2ee523a2206206994597c13d831ec7','hex'),2500000000000000000,18880,'ophis',true,1)
    `;
    await runPricer();
    await runScorer();
    const status = await getWalletStatus(`0x${wallet.toString('hex')}`);
    expect(status.trade_count_30d).toBe(1);
    expect(status.volume_30d_usd).toBe(0.0189);
    expect(status.tier.name).toBe('none');
    const eligible = await sql`SELECT 1 FROM trades WHERE trade_uid=${uid} AND value_usd >= ${TRADE_REWARDS_MINIMUM_SWAP_USD}`;
    expect(eligible).toHaveLength(0);
  }, 20_000);
});

describe('pruneStaleWallets', () => {
  it('evicts only confirmed junk; keeps proven, recently-retried, and recent wallets', async () => {
    const { sql } = await import('../src/db/index.js');
    const { pruneStaleWallets } = await import('../src/fetcher.js');
    await sql`TRUNCATE wallet_chain_fetches, defillama_backfill_wallets, trades, tracked_wallets`;

    const proven = 'a'.repeat(40);
    // Proven wallet must have a row in `trades` so the prune never touches it.
    await sql`INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp, sell_token, buy_token, sell_amount, buy_amount, app_code)
      VALUES (decode(${'01'.repeat(56)}, 'hex'), 100, decode(${proven}, 'hex'), 1, now(), decode(${'11'.repeat(20)}, 'hex'), decode(${'22'.repeat(20)}, 'hex'), 1, 1, 'ophis')`;

    // first_seen / last_fetched / last_attempt_at chosen to hit every prune branch.
    await sql`INSERT INTO tracked_wallets (wallet, first_seen, last_fetched, last_attempt_at) VALUES
      (decode(${proven}, 'hex'),           now() - interval '40 days', now(),                       now()),                       -- proven -> KEEP
      (decode(${'b'.repeat(40)}, 'hex'),   now() - interval '8 days',  now() - interval '8 days',   now() - interval '8 days'),   -- fetched-empty 8d -> EVICT
      (decode(${'c'.repeat(40)}, 'hex'),   now() - interval '3 days',  now() - interval '3 days',   now() - interval '3 days'),   -- fetched-empty 3d -> KEEP
      (decode(${'d'.repeat(40)}, 'hex'),   now() - interval '40 days', NULL,                        now() - interval '31 days'),  -- attempted, never ok, 31d -> EVICT
      (decode(${'e'.repeat(40)}, 'hex'),   now() - interval '40 days', NULL,                        now() - interval '2 days'),   -- attempted 2d ago (retrying) -> KEEP (P2)
      (decode(${'f'.repeat(40)}, 'hex'),   now() - interval '31 days', NULL,                        NULL),                        -- never attempted 31d -> EVICT
      (decode(${'1a'.repeat(20)}, 'hex'),  now() - interval '3 days',  NULL,                        NULL),                        -- never attempted 3d -> KEEP
      (decode(${'2b'.repeat(20)}, 'hex'),  now() - interval '40 days', NULL,                        now() - interval '31 days')   -- queued backfill -> KEEP
    `;
    await sql`INSERT INTO defillama_backfill_wallets (wallet) VALUES (decode(${'2b'.repeat(20)}, 'hex'))`;
    await sql`UPDATE tracked_wallets SET last_registered_at = first_seen`;

    await pruneStaleWallets(async () => false, async () => false);
    const rows = await sql<{ w: string }[]>`SELECT encode(wallet, 'hex') AS w FROM tracked_wallets`;
    const survivors = new Set(rows.map((r) => r.w));

    expect(survivors.has('a'.repeat(40))).toBe(true);   // proven
    expect(survivors.has('c'.repeat(40))).toBe(true);   // fetched-empty 3d (< 7d)
    expect(survivors.has('e'.repeat(40))).toBe(true);   // recently retried (P2: a chain outage must not evict it)
    expect(survivors.has('1a'.repeat(20))).toBe(true);  // never attempted, only 3d old
    expect(survivors.has('2b'.repeat(20))).toBe(true);  // queued reporting work remains reachable despite age
    expect(survivors.has('b'.repeat(40))).toBe(false);  // fetched-empty 8d
    expect(survivors.has('d'.repeat(40))).toBe(false);  // attempted, never ok, 31d
    expect(survivors.has('f'.repeat(40))).toBe(false);  // never attempted, 31d

    await sql`TRUNCATE wallet_chain_fetches, defillama_backfill_wallets, trades, tracked_wallets`;
  }, 30_000); // integration: container + prune over a fixtured wallet set

  it('renews registration and preserves order history, failures, and concurrent enrollment', async () => {
    const { sql } = await import('../src/db/index.js');
    const { pruneStaleWallets } = await import('../src/fetcher.js');
    const { buildApiServer } = await import('../src/api.js');
    await sql`TRUNCATE wallet_chain_fetches, defillama_backfill_wallets, trades, tracked_wallets, pruned_wallets`;
    const wallets = ['31', '32', '33', '34', '35', '36', '37'].map((byte) => `0x${byte.repeat(20)}` as `0x${string}`);
    for (const wallet of wallets) {
      await sql`INSERT INTO tracked_wallets (wallet, first_seen, last_registered_at, last_fetched)
        VALUES (decode(${wallet.slice(2)}, 'hex'), now() - interval '40 days', now() - interval '40 days', now())`;
    }
    const app = await buildApiServer();
    try {
      expect((await app.inject({ method: 'GET', url: `/tier/${wallets[0]}` })).statusCode).toBe(200);
      const result = await pruneStaleWallets(async (_chainId, wallet) => {
        if (wallet === wallets[1]) return true; // pending OR terminal order awaiting indexing
        if (wallet === wallets[2]) throw new Error('orderbook unavailable');
        if (wallet === wallets[3]) {
          await sql`UPDATE tracked_wallets SET last_registered_at = now() WHERE wallet = decode(${wallet.slice(2)}, 'hex')`;
        }
        return false;
      }, async (_chainId, wallet) => {
        if (wallet === wallets[5]) return true; // aged Safe proposal; no child order yet
        if (wallet === wallets[6]) throw new Error('RPC unavailable');
        return false;
      });
      expect(result.pruned).toBe(1);
      const remaining = await sql<{ wallet: string; fifo_preserved: boolean }[]>`
        SELECT '0x' || encode(wallet, 'hex') AS wallet, first_seen < now() - interval '30 days' AS fifo_preserved FROM tracked_wallets`;
      expect(remaining.map((row) => row.wallet).sort()).toEqual(wallets.filter((_, i) => i !== 4));
      expect(remaining.every((row) => row.fifo_preserved)).toBe(true);
      const audit = await sql<{ wallet: string }[]>`SELECT '0x' || encode(wallet, 'hex') AS wallet FROM pruned_wallets`;
      expect(audit.map((row) => row.wallet)).toEqual([wallets[4]]);
    } finally {
      await app.close();
      await sql`TRUNCATE wallet_chain_fetches, defillama_backfill_wallets, trades, tracked_wallets, pruned_wallets`;
    }
  });
});

describe('wallets matview fee-gate', () => {
  it('excludes recognized trades that paid no Ophis fee (volume_fee_bps = 0); keeps NULL and positive', async () => {
    const { sql } = await import('../src/db/index.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    const wPos = 'a'.repeat(40); // volume_fee_bps = 5 -> counts
    const wNull = 'b'.repeat(40); // NULL (un-backfilled legacy / surplus-PI) -> counts, never under-count a legit un-priced trade
    const wZero = 'c'.repeat(40); // 0 (no Ophis fee, e.g. the 'ophis-fallback' / forged order) -> EXCLUDED
    const ins = (uid: string, w: string, feeBps: number | null) => sql`
      INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp, sell_token, buy_token, sell_amount, buy_amount, app_code, value_usd, volume_fee_bps)
      VALUES (decode(${uid.repeat(56)}, 'hex'), 100, decode(${w}, 'hex'), 1, ${RECENT_ISO}, decode(${'11'.repeat(20)}, 'hex'), decode(${'22'.repeat(20)}, 'hex'), 1, 1, 'ophis', 2500, ${feeBps})`;
    await ins('a1', wPos, 5);
    await ins('a2', wNull, null);
    await ins('a3', wZero, 0);
    await sql.unsafe('REFRESH MATERIALIZED VIEW wallets');
    const counted = new Set(
      (await sql<{ w: string }[]>`SELECT encode(wallet, 'hex') AS w FROM wallets`).map((r) => r.w),
    );
    expect(counted.has(wPos)).toBe(true); // positive fee counts
    expect(counted.has(wNull)).toBe(true); // NULL kept: a legit un-backfilled trade is never under-counted
    expect(counted.has(wZero)).toBe(false); // zero-fee recognized order excluded from the trader pool
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);
});

describe('discovery-only decoder (fee_verified upsert arms)', () => {
  it('API verified fee upgrades a decoder discovery row; a decoder write never downgrades a verified row; a verified own-fee fills a NULL own-fee (finding #4)', async () => {
    const { sql } = await import('../src/db/index.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    // MIRRORS the upsert in src/fetcher.ts (upsertTrades): UPGRADE-only via THREE disjoint
    // arms: (1) a still-NULL fee row -> a POSITIVE rate (self-heal), (2) a settle()
    // decoder DISCOVERY row (fee_verified=false) -> the API's verified fee, and (3) a
    // NULL own_fee_bps filled by a VERIFIED incoming own-fee (own-fee arm), which touches
    // ONLY the own-fee columns. A decoder write (excluded.fee_verified=false) satisfies no
    // arm, so it can only INSERT and never overwrites an existing row. Each column uses a
    // CASE so an arm only writes the columns it owns. Keep in sync with the fetcher.
    const upsert = (
      uid: string,
      w: string,
      fee: number | null,
      verified: boolean,
      ownBps: number | null = null,
      ownRecipHex: string | null = null,
    ) => sql`
      INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp, sell_token, buy_token, sell_amount, buy_amount, app_code, value_usd, volume_fee_bps, fee_verified, own_fee_bps, own_fee_recipient, own_fee_scanned_at)
      VALUES (decode(${uid.repeat(56)}, 'hex'), 100, decode(${w}, 'hex'), 1, ${RECENT_ISO}, decode(${'11'.repeat(20)}, 'hex'), decode(${'22'.repeat(20)}, 'hex'), 1, 1, 'ophis', 2500, ${fee}, ${verified}, ${ownBps}, ${ownRecipHex ? Buffer.from(ownRecipHex, 'hex') : null}, now())
      ON CONFLICT (trade_uid) DO UPDATE
        SET volume_fee_bps = CASE WHEN ((trades.volume_fee_bps IS NULL AND excluded.volume_fee_bps > 0) OR (trades.fee_verified = false AND excluded.fee_verified = true)) THEN excluded.volume_fee_bps ELSE trades.volume_fee_bps END,
            fee_verified = CASE WHEN ((trades.volume_fee_bps IS NULL AND excluded.volume_fee_bps > 0) OR (trades.fee_verified = false AND excluded.fee_verified = true)) THEN excluded.fee_verified ELSE trades.fee_verified END,
            own_fee_bps = CASE WHEN ((trades.volume_fee_bps IS NULL AND excluded.volume_fee_bps > 0) OR (trades.fee_verified = false AND excluded.fee_verified = true) OR (trades.own_fee_bps IS NULL AND excluded.own_fee_bps IS NOT NULL AND excluded.fee_verified = true)) THEN excluded.own_fee_bps ELSE trades.own_fee_bps END,
            own_fee_recipient = CASE WHEN ((trades.volume_fee_bps IS NULL AND excluded.volume_fee_bps > 0) OR (trades.fee_verified = false AND excluded.fee_verified = true) OR (trades.own_fee_bps IS NULL AND excluded.own_fee_bps IS NOT NULL AND excluded.fee_verified = true)) THEN excluded.own_fee_recipient ELSE trades.own_fee_recipient END,
            own_fee_scanned_at = CASE WHEN ((trades.volume_fee_bps IS NULL AND excluded.volume_fee_bps > 0) OR (trades.fee_verified = false AND excluded.fee_verified = true) OR (trades.own_fee_bps IS NULL AND excluded.own_fee_bps IS NOT NULL AND excluded.fee_verified = true)) THEN excluded.own_fee_scanned_at ELSE trades.own_fee_scanned_at END
        WHERE (trades.volume_fee_bps IS NULL AND excluded.volume_fee_bps > 0)
           OR (trades.fee_verified = false AND excluded.fee_verified = true)
           OR (trades.own_fee_bps IS NULL AND excluded.own_fee_bps IS NOT NULL AND excluded.fee_verified = true)`;
    const read = async (uid: string): Promise<{ fee: number | null; v: boolean; own: number | null; recip: string | null }> => {
      const [r] = await sql<{ fee: number | null; v: boolean; own: number | null; recip: string | null }[]>`
        SELECT volume_fee_bps AS fee, fee_verified AS v, own_fee_bps AS own, encode(own_fee_recipient, 'hex') AS recip FROM trades WHERE trade_uid = decode(${uid.repeat(56)}, 'hex')`;
      return { fee: r?.fee == null ? null : Number(r.fee), v: r?.v ?? false, own: r?.own == null ? null : Number(r.own), recip: r?.recip ?? null };
    };
    // decoder discovery first (0, unverified) -> API confirms (10, verified): UPGRADE
    await upsert('d1', 'a'.repeat(40), 0, false);
    await upsert('d1', 'a'.repeat(40), 10, true);
    expect(await read('d1')).toMatchObject({ fee: 10, v: true });
    // API confirmed first (10, verified) -> decoder (0, unverified): NO DOWNGRADE
    await upsert('d2', 'b'.repeat(40), 10, true);
    await upsert('d2', 'b'.repeat(40), 0, false);
    expect(await read('d2')).toMatchObject({ fee: 10, v: true });
    // existing NULL self-heal preserved: NULL -> positive upgrades; NULL + 0 stays NULL
    await upsert('d3', 'c'.repeat(40), null, true);
    await upsert('d3', 'c'.repeat(40), 10, true);
    expect((await read('d3')).fee).toBe(10);
    await upsert('d4', 'd'.repeat(40), null, true);
    await upsert('d4', 'd'.repeat(40), 0, true); // re-fetch yields 0 -> must NOT reclassify history
    expect((await read('d4')).fee).toBeNull();
    // finding #4: a verified row (fee set, own_fee_bps NULL) gets its own-fee filled by a
    // VERIFIED incoming own-fee, WITHOUT touching volume_fee_bps / fee_verified.
    const RECIP = 'c1'.repeat(20);
    await upsert('d6', '6'.repeat(40), 10, true); // verified, own NULL
    await upsert('d6', '6'.repeat(40), 10, true, 25, RECIP); // incoming decodes own-fee 25
    expect(await read('d6')).toEqual({ fee: 10, v: true, own: 25, recip: RECIP });
    // a DECODER (unverified) write carrying an own-fee must NOT fill it (own-fee arm
    // requires excluded.fee_verified = true).
    await upsert('d7', '7'.repeat(40), 10, true); // verified, own NULL
    await upsert('d7', '7'.repeat(40), 0, false, 25, RECIP); // decoder discovery w/ own-fee -> ignored
    expect(await read('d7')).toEqual({ fee: 10, v: true, own: null, recip: null });
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);

  it('the API upgrade of a decoder discovery row also moves wallet from receiver to the payer', async () => {
    // Decoder credits receiver (no onchainUser on-chain): for a bridged native-ETH
    // sell that is the bridge DEPOSIT address. When the payer later becomes tracked,
    // the API row for the same uid must carry identity along with fee_verified, or
    // the deposit becomes a verified, ticketable "trader" forever.
    const { runFetcher } = await import('../src/fetcher.js');
    const { sql } = await import('../src/db/index.js');
    const ROUTER = '0xba3cb449bd2b4adddbc894d8697f5170800eadec';
    const PAYER = '0x' + 'e'.repeat(40);
    const DEPOSIT = '0x' + 'd'.repeat(40);
    const uid = '0x' + '5e'.repeat(56);
    await sql`
      INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp, sell_token, buy_token, sell_amount, buy_amount, app_code, volume_fee_bps, fee_verified)
      VALUES (decode(${uid.slice(2)}, 'hex'), 100, decode(${DEPOSIT.slice(2)}, 'hex'), 1, ${RECENT_ISO},
              decode(${'6a023ccd1ff6f2045c3309768ead9e68f978f6e1'}, 'hex'), decode(${'ddafbb505ad214d7b80b1f830fccc89b60fb7a83'}, 'hex'),
              1000000000000000000, 2500000000, 'ophis', 0, false)`;
    await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${PAYER.slice(2)}, 'hex')) ON CONFLICT (wallet) DO NOTHING`;
    handlers.trades = [trade(uid, ROUTER)];
    const orig = handlers.order;
    handlers.order = (u: string) => ({ ...orig(u), owner: ROUTER, receiver: DEPOSIT, onchainUser: PAYER });
    try {
      await runFetcher();
    } finally {
      handlers.order = orig;
    }
    const [row] = await sql<{ w: string; v: boolean }[]>`
      SELECT encode(wallet, 'hex') AS w, fee_verified AS v FROM trades WHERE trade_uid = decode(${uid.slice(2)}, 'hex')`;
    expect(row!.v).toBe(true);
    expect(row!.w).toBe(PAYER.slice(2));
  }, 30_000);

  it('a discovery row (fee=0) is EXCLUDED from the wallets matview but COUNTED by the /stats query', async () => {
    const { sql } = await import('../src/db/index.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    const wDisc = 'e'.repeat(40);
    // a decoder discovery row: volume_fee_bps = 0, fee_verified = false
    await sql`
      INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp, sell_token, buy_token, sell_amount, buy_amount, app_code, value_usd, volume_fee_bps, fee_verified)
      VALUES (decode(${'d5'.repeat(56)}, 'hex'), 100, decode(${wDisc}, 'hex'), 1, ${RECENT_ISO}, decode(${'11'.repeat(20)}, 'hex'), decode(${'22'.repeat(20)}, 'hex'), 1, 1, 'ophis', 2500, 0, false)`;
    await sql.unsafe('REFRESH MATERIALIZED VIEW wallets');
    const [inMatview] = await sql<{ n: string }[]>`SELECT COUNT(*)::text AS n FROM wallets WHERE wallet = decode(${wDisc}, 'hex')`;
    expect(Number(inMatview?.n ?? '0')).toBe(0); // money path (tier/rank/pool) excludes it
    // mirrors api.ts:/stats (SUM(value_usd), COUNT(*) FROM trades, no fee filter)
    const [stats] = await sql<{ n: string; vol: string }[]>`SELECT COUNT(*)::text AS n, COALESCE(SUM(value_usd),0)::text AS vol FROM trades WHERE chain_id = 100`;
    expect(Number(stats?.n ?? '0')).toBe(1); // discovery visibility
    expect(Number(stats?.vol ?? '0')).toBe(2500);
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);
});

describe('migration 0011 wallets matview', () => {
  it('recreates the matview POPULATED so reads never hit an unpopulated view (upgrade safety)', async () => {
    // On an UPGRADE, index.ts serves the API (index.ts:11) BEFORE the async backfill reaches
    // runScorer (index.ts:31). If 0011 left wallets WITH NO DATA, every /tier and /status read in
    // that window would ERROR ("materialized view has not been populated"). So 0011 must populate
    // the view in-migration. Re-run the ACTUAL migration file and assert it ends up populated.
    const { sql } = await import('../src/db/index.js');
    const { readFileSync } = await import('node:fs');
    const migration = readFileSync(new URL('../migrations/0011_wallets_fee_gated.sql', import.meta.url), 'utf8');
    // Replay inside a transaction, exactly as the migration runner does (migrate.ts sql.begin).
    await sql.begin((tx) => tx.unsafe(migration));
    const [row] = await sql<{ is_populated: boolean }[]>`
      SELECT ispopulated AS is_populated FROM pg_matviews WHERE matviewname = 'wallets'`;
    expect(row?.is_populated).toBe(true); // populated at creation -> readable immediately, scorer refreshes CONCURRENTLY
    // A read must NOT throw (the WITH-NO-DATA bug raised "materialized view has not been populated").
    await expect(sql`SELECT COUNT(*)::int AS n FROM wallets`).resolves.toBeDefined();
  }, 30_000);
});

describe('GET /earnings/:appCode (getIntegratorEarnings)', () => {
  const OPHIS = '0x858f0F5eE954846D47155F5203c04aF1819eCeF8'; // the Ophis Safe (base fee)
  const RECIP_A = 'a1'.repeat(20); // verified production own-fee recipient (hex, no 0x)
  const RECIP_B = 'b2'.repeat(20); // unverified discovery own-fee recipient
  const RECIP_Z = 'cc'.repeat(20); // testnet own-fee recipient

  // Insert one trade with exactly the columns the earnings surface reads.
  const insertTrade = (
    sql: any,
    o: {
      uid: string; chain: number; code: string; feeBps: number | null; verified: boolean;
      volumeUsd: number; ownFeeBps: number | null; ownRecipHex: string | null; ts: string;
    },
  ) => sql`
    INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp, sell_token, buy_token, sell_amount, buy_amount, app_code, value_usd, volume_fee_bps, fee_verified, appdata_ref_code, own_fee_bps, own_fee_recipient)
    VALUES (decode(${o.uid.repeat(56)}, 'hex'), ${o.chain}, decode(${'ab'.repeat(20)}, 'hex'), 1, ${o.ts}, decode(${'11'.repeat(20)}, 'hex'), decode(${'22'.repeat(20)}, 'hex'), 1, 1, 'ophis', ${o.volumeUsd}, ${o.feeBps}, ${o.verified}, ${o.code}, ${o.ownFeeBps}, ${o.ownRecipHex ? Buffer.from(o.ownRecipHex, 'hex') : null})`;

  const OLDER = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
  const NEWER = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();

  it('excludes UNVERIFIED discovery rows (fee=0, fee_verified=false) that share the appCode tag', async () => {
    const { sql } = await import('../src/db/index.js');
    const { getIntegratorEarnings } = await import('../src/earnings.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    // Verified, fee-paying row -> counts. Discovery row (attacker-controllable appData
    // tag, forced to volume_fee_bps=0 + fee_verified=false) -> MUST NOT count, even
    // though it carries the same appdata_ref_code and a NEWER own-fee recipient.
    // 'mycode' must be a REGISTERED ref_code, or the ownership binding zeroes the surface.
    await sql`INSERT INTO ref_codes (code, referrer_wallet, kind, active) VALUES ('mycode', decode(${'ab'.repeat(20)}, 'hex'), 'regular', true) ON CONFLICT (code) DO NOTHING`;
    await insertTrade(sql, { uid: 'e1', chain: 100, code: 'mycode', feeBps: 10, verified: true, volumeUsd: 1000, ownFeeBps: 25, ownRecipHex: RECIP_A, ts: OLDER });
    await insertTrade(sql, { uid: 'e2', chain: 100, code: 'mycode', feeBps: 0, verified: false, volumeUsd: 9999, ownFeeBps: 50, ownRecipHex: RECIP_B, ts: NEWER });

    const e = await getIntegratorEarnings('mycode', new Date());
    expect(e.routedVolumeUsd.total).toBe(1000); // discovery 9999 excluded
    expect(e.byChain.find((c) => c.chainId === 100)!.trades).toBe(1);
    expect(e.ophisFeeAccruedUsd.total).toBe(1); // 1000 * 10 / 10_000, gross
    expect(e.ownFeeAccruedUsd.hostedAccrued).toBe(2.5); // 1000 * 25 / 10_000, gross (hosted own-fee is not haircut)
    // The recipient is the VERIFIED row's, never the newer unverified discovery row's.
    expect(e.ownFeeAccruedUsd.recipient).toBe(`0x${RECIP_A}`);
    await sql`DELETE FROM ref_codes WHERE code = 'mycode'`;
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);

  it('scopes the own-fee recipient lookup to production chains (a newer testnet row cannot set it)', async () => {
    const { sql } = await import('../src/db/index.js');
    const { getIntegratorEarnings } = await import('../src/earnings.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    // Production (Gnosis 100) row is OLDER; a verified Sepolia (11155111, testnet, not in
    // PRODUCTION_CHAIN_IDS) row is NEWER. The aggregate already filters to production, so
    // its recipient lookup must too, else the testnet recipient leaks as "where it paid out".
    // 'chaincode' must be a REGISTERED ref_code, or the ownership binding zeroes the surface.
    await sql`INSERT INTO ref_codes (code, referrer_wallet, kind, active) VALUES ('chaincode', decode(${'ab'.repeat(20)}, 'hex'), 'regular', true) ON CONFLICT (code) DO NOTHING`;
    await insertTrade(sql, { uid: 'c1', chain: 100, code: 'chaincode', feeBps: 10, verified: true, volumeUsd: 1000, ownFeeBps: 25, ownRecipHex: RECIP_A, ts: OLDER });
    await insertTrade(sql, { uid: 'c2', chain: 11155111, code: 'chaincode', feeBps: 10, verified: true, volumeUsd: 500, ownFeeBps: 25, ownRecipHex: RECIP_Z, ts: NEWER });

    const e = await getIntegratorEarnings('chaincode', new Date());
    expect(e.routedVolumeUsd.total).toBe(1000); // testnet 500 excluded from amounts
    expect(e.ownFeeAccruedUsd.recipient).toBe(`0x${RECIP_A}`); // NOT the newer testnet recipient
    await sql`DELETE FROM ref_codes WHERE code = 'chaincode'`;
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);

  it('returns all-zero for an UNREGISTERED appCode even with verified fee-paying trades (appData ownership binding)', async () => {
    const { sql } = await import('../src/db/index.js');
    const { getIntegratorEarnings } = await import('../src/earnings.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    // A verified, fee-paying production trade tagged with an appCode that is NOT a
    // registered ref_code. appdata_ref_code is attacker-controllable, so without the
    // ref_codes ownership binding this would report attacker-controlled volume / fee /
    // own-fee / recipient. The binding => empty (all-zero) response.
    await insertTrade(sql, { uid: 'da', chain: 100, code: 'ghostcode', feeBps: 10, verified: true, volumeUsd: 5000, ownFeeBps: 25, ownRecipHex: RECIP_A, ts: OLDER });

    const e = await getIntegratorEarnings('ghostcode', new Date());
    expect(e.routedVolumeUsd.total).toBe(0);
    expect(e.ophisFeeAccruedUsd.total).toBe(0);
    expect(e.ownFeeAccruedUsd.total).toBe(0);
    expect(e.ownFeeAccruedUsd.recipient).toBeNull();
    expect(e.byChain).toEqual([]);

    // Control: registering the SAME code surfaces the EXACT same trade, proving the
    // ownership binding (not some other filter) gated it.
    await sql`INSERT INTO ref_codes (code, referrer_wallet, kind, active) VALUES ('ghostcode', decode(${'ab'.repeat(20)}, 'hex'), 'regular', true) ON CONFLICT (code) DO NOTHING`;
    const e2 = await getIntegratorEarnings('ghostcode', new Date());
    expect(e2.routedVolumeUsd.total).toBe(5000);
    expect(e2.ownFeeAccruedUsd.recipient).toBe(`0x${RECIP_A}`);
    await sql`DELETE FROM ref_codes WHERE code = 'ghostcode'`;
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);

  it.each([100, 130])('backfills historical own fees on chain %s without rewriting the verified Ophis fee', async (chain) => {
    const { sql } = await import('../src/db/index.js');
    const { backfillOwnFee } = await import('../src/fetcher.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    const INTEGRATOR = 'c1'.repeat(20); // the integrator's stacked own-fee recipient
    // A verified, fee-paying row indexed BEFORE 0014: own_fee columns NULL.
    await insertTrade(sql, { uid: 'f1', chain, code: 'bfcode', feeBps: 10, verified: true, volumeUsd: 1000, ownFeeBps: null, ownRecipHex: null, ts: OLDER });
    // An unverified discovery row must NOT be picked up by the backfill (it re-enriches
    // via the fetcher's upsert arm 2, not here).
    await insertTrade(sql, { uid: 'f2', chain: 100, code: 'bfcode', feeBps: 0, verified: false, volumeUsd: 1000, ownFeeBps: null, ownRecipHex: null, ts: NEWER });

    if (chain === 130) {
      expect(await backfillOwnFee(500)).toEqual({ scanned: 0, updated: 0 });
      const [pending] = await sql<{ scanned: string | null }[]>`
        SELECT own_fee_scanned_at AS scanned FROM trades WHERE trade_uid = decode(${'f1'.repeat(56)}, 'hex')`;
      expect(pending?.scanned).toBeNull();
    }

    // Stub the order read: a stacked partnerFee array (Ophis base + the integrator's own
    // 25 bps entry). No network / msw needed.
    const res = await backfillOwnFee(500, {
      getOrder: async () => ({
        fullAppData: JSON.stringify({
          metadata: { partnerFee: [{ volumeBps: 5, recipient: OPHIS }, { volumeBps: 25, recipient: `0x${INTEGRATOR}` }] },
        }),
      }),
    });
    expect(res.updated).toBe(1); // only the verified NULL-own-fee row

    const [f1] = await sql<{ own_bps: number | null; own_recip: string | null; fee: number | null; v: boolean }[]>`
      SELECT own_fee_bps AS own_bps, encode(own_fee_recipient, 'hex') AS own_recip, volume_fee_bps AS fee, fee_verified AS v
      FROM trades WHERE trade_uid = decode(${'f1'.repeat(56)}, 'hex')`;
    expect(Number(f1?.own_bps)).toBe(25); // backfilled
    expect(f1?.own_recip).toBe(INTEGRATOR); // recipient backfilled
    expect(Number(f1?.fee)).toBe(10); // verified Ophis fee UNCHANGED
    expect(f1?.v).toBe(true); // fee_verified UNCHANGED (idempotence preserved)

    const [f2] = await sql<{ own_bps: number | null }[]>`
      SELECT own_fee_bps AS own_bps FROM trades WHERE trade_uid = decode(${'f2'.repeat(56)}, 'hex')`;
    expect(f2?.own_bps).toBeNull(); // discovery row untouched by the backfill
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);

  it('converges: a no-own-fee row is marked scanned once and never re-selected (finding #3)', async () => {
    const { sql } = await import('../src/db/index.js');
    const { backfillOwnFee } = await import('../src/fetcher.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    // A verified, fee-paying row carrying NO stacked own-fee, the vast-majority shape
    // that the old own_fee_bps IS NULL work-queue re-selected forever.
    await insertTrade(sql, { uid: 'a1', chain: 100, code: 'conv', feeBps: 10, verified: true, volumeUsd: 1000, ownFeeBps: null, ownRecipHex: null, ts: OLDER });

    // Run 1: the order carries only the Ophis base entry -> no own-fee decoded.
    const r1 = await backfillOwnFee(500, {
      getOrder: async () => ({ fullAppData: JSON.stringify({ metadata: { partnerFee: [{ volumeBps: 5, recipient: OPHIS }] } }) }),
    });
    expect(r1.scanned).toBe(1);
    expect(r1.updated).toBe(0); // no own-fee -> nothing written
    const [scan] = await sql<{ scanned: string | null; own: number | null }[]>`
      SELECT own_fee_scanned_at AS scanned, own_fee_bps AS own FROM trades WHERE trade_uid = decode(${'a1'.repeat(56)}, 'hex')`;
    expect(scan?.scanned).not.toBeNull(); // marked scanned despite finding no own-fee
    expect(scan?.own).toBeNull(); // own_fee_bps invariant: NULL stays NULL (never 0)

    // Run 2: even if the order NOW would decode an own-fee, the marked row must NOT be
    // re-selected: getOrder is never called and own_fee_bps stays NULL.
    let called = 0;
    const r2 = await backfillOwnFee(500, {
      getOrder: async () => {
        called++;
        return { fullAppData: JSON.stringify({ metadata: { partnerFee: [{ volumeBps: 5, recipient: OPHIS }, { volumeBps: 25, recipient: `0x${'c1'.repeat(20)}` }] } }) };
      },
    });
    expect(r2.scanned).toBe(0); // queue drained -> converged (no re-selection)
    expect(r2.updated).toBe(0);
    expect(called).toBe(0); // getOrder never invoked: proves the row was not re-selected
    const [after] = await sql<{ own: number | null }[]>`
      SELECT own_fee_bps AS own FROM trades WHERE trade_uid = decode(${'a1'.repeat(56)}, 'hex')`;
    expect(after?.own).toBeNull();
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);

  it('leaves a row UNSCANNED on a missing/unresolved fullAppData so a later read still backfills it (connector P2)', async () => {
    const { sql } = await import('../src/db/index.js');
    const { backfillOwnFee } = await import('../src/fetcher.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    const INTEGRATOR = 'e5'.repeat(20);
    await insertTrade(sql, { uid: 'a3', chain: 100, code: 'miss', feeBps: 10, verified: true, volumeUsd: 1000, ownFeeBps: null, ownRecipHex: null, ts: OLDER });

    // Run 1: the app-data resolver misses (null fullAppData). It must NOT be stamped
    // scanned, or a transient miss would permanently drop a row that may carry own-fee.
    const r1 = await backfillOwnFee(500, { getOrder: async () => ({ fullAppData: null }) });
    expect(r1.updated).toBe(0);
    const [s1] = await sql<{ scanned: string | null }[]>`
      SELECT own_fee_scanned_at AS scanned FROM trades WHERE trade_uid = decode(${'a3'.repeat(56)}, 'hex')`;
    expect(s1?.scanned).toBeNull(); // left unscanned to retry

    // Run 2: the appData now resolves with a stacked own-fee; the still-queued row is
    // re-selected and the own-fee is written.
    let called = 0;
    const r2 = await backfillOwnFee(500, {
      getOrder: async () => {
        called++;
        return { fullAppData: JSON.stringify({ metadata: { partnerFee: [{ volumeBps: 5, recipient: OPHIS }, { volumeBps: 25, recipient: `0x${INTEGRATOR}` }] } }) };
      },
    });
    expect(called).toBe(1); // re-selected, not dropped
    expect(r2.updated).toBe(1);
    const [aft] = await sql<{ own: number | null; scanned: string | null }[]>`
      SELECT own_fee_bps AS own, own_fee_scanned_at AS scanned FROM trades WHERE trade_uid = decode(${'a3'.repeat(56)}, 'hex')`;
    expect(aft?.own).toBe(25);
    expect(aft?.scanned).not.toBeNull(); // now conclusively scanned
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);

  it('scans a surplus-fee row (volume_fee_bps NULL) and writes its stacked own-fee (finding #4)', async () => {
    const { sql } = await import('../src/db/index.js');
    const { backfillOwnFee } = await import('../src/fetcher.js');
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
    const INTEGRATOR = 'd4'.repeat(20); // the integrator's stacked own-fee recipient
    // A verified pre-0014 row whose Ophis fee is Surplus/PI -> volume_fee_bps NULL. The
    // OLD backfill required volume_fee_bps IS NOT NULL and skipped it forever; it must now
    // be scanned and get its own-fee written, WITHOUT reclassifying volume_fee_bps.
    await insertTrade(sql, { uid: 'a2', chain: 100, code: 'surp', feeBps: null, verified: true, volumeUsd: 1000, ownFeeBps: null, ownRecipHex: null, ts: OLDER });

    const res = await backfillOwnFee(500, {
      getOrder: async () => ({
        fullAppData: JSON.stringify({
          metadata: { partnerFee: [{ surplusBps: 10, maxVolumeBps: 50, recipient: OPHIS }, { volumeBps: 30, recipient: `0x${INTEGRATOR}` }] },
        }),
      }),
    });
    expect(res.scanned).toBe(1);
    expect(res.updated).toBe(1); // own-fee written despite volume_fee_bps NULL

    const [row] = await sql<{ own: number | null; recip: string | null; fee: number | null; scanned: string | null }[]>`
      SELECT own_fee_bps AS own, encode(own_fee_recipient, 'hex') AS recip, volume_fee_bps AS fee, own_fee_scanned_at AS scanned
      FROM trades WHERE trade_uid = decode(${'a2'.repeat(56)}, 'hex')`;
    expect(Number(row?.own)).toBe(30); // stacked own-fee decoded + written
    expect(row?.recip).toBe(INTEGRATOR);
    expect(row?.fee).toBeNull(); // surplus/PI volume_fee_bps stays NULL (invariant kept)
    expect(row?.scanned).not.toBeNull(); // marked scanned
    await sql`TRUNCATE wallet_chain_fetches, trades, tracked_wallets`;
  }, 30_000);
});
