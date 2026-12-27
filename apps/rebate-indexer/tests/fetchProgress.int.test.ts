import { beforeAll, afterAll, beforeEach, afterEach, it, expect, vi } from 'vitest';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { startPg, stopPg } from './fixtures/pgContainer.js';
import { readFileSync } from 'node:fs';
import { keccak256, stringToHex } from 'viem';

const mocks = vi.hoisted(() => ({ trades: vi.fn(), order: vi.fn(), decoder: vi.fn() }));
vi.mock('../src/cow/onchain.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/cow/onchain.js')>(),
  runSettleDecoder: mocks.decoder,
}));
vi.mock('../src/cow/client.js', () => ({
  SUPPORTED_CHAIN_IDS: [100, 4663],
  listTrades: mocks.trades,
  getOrder: mocks.order,
  hasAccountOrders: vi.fn(async () => false),
}));

const owner = `0x${'aa'.repeat(20)}` as const;
const uid = `0x${'bb'.repeat(56)}` as const;
const token = `0x${'cc'.repeat(20)}`;
let pg: StartedPostgreSqlContainer;
let sql: typeof import('../src/db/index.js')['sql'];
let runFetcher: typeof import('../src/fetcher.js')['runFetcher'];

beforeAll(async () => {
  const started = await startPg();
  pg = started.container;
  process.env.DATABASE_URL = started.connectionUri;
  ({ sql } = await import('../src/db/index.js'));
  await (await import('../src/db/migrate.js')).runMigrations();
  ({ runFetcher } = await import('../src/fetcher.js'));
}, 60_000);

afterAll(async () => {
  await sql?.end();
  await stopPg(pg);
});

beforeEach(async () => {
  mocks.decoder.mockReset().mockResolvedValue(0);
  await sql`TRUNCATE wallet_scan_windows, tracked_wallets, trades, defillama_fills, defillama_backfill_wallets, non_ophis_orders, unresolved_app_data, chain_source_fetches, chain_scan_coverage, retired_chain_backfills CASCADE`;
  await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${owner.slice(2)}, 'hex'))`;
  mocks.trades.mockReset().mockImplementation(async ({ chainId, owner: account }) => {
    if (chainId === 4663) throw new Error('Robinhood orderbook unavailable');
    if (account !== owner) return [];
    return [{ blockNumber: 100, logIndex: 1, orderUid: uid, owner, sellToken: token, buyToken: token,
      sellAmount: '1000000', buyAmount: '1000000', txHash: `0x${'dd'.repeat(32)}` }];
  });
  mocks.order.mockReset().mockResolvedValue({
    uid, owner, creationDate: new Date().toISOString(), status: 'fulfilled',
    executedSellAmount: '1000000', executedBuyAmount: '1000000',
    fullAppData: JSON.stringify({ appCode: 'ophis', metadata: { partnerFee: {
      recipient: '0x858f0F5eE954846D47155F5203c04aF1819eCeF8', volumeBps: 1,
    } } }),
  });
});

const deps = { getSettlementTimestamp: async () => new Date() };
afterEach(() => vi.unstubAllEnvs());

it('records success independently and retries only the failed chain within a boundary', async () => {
  const boundary = new Date(Date.now() - 1_000);
  expect((await runFetcher(deps, { staleBefore: boundary })).inserted).toBe(1);
  const first = await sql`SELECT chain_id, last_success_at, covered_through, failed FROM wallet_chain_fetches ORDER BY chain_id`;
  expect(first.map(r => [r.chain_id, r.failed])).toEqual([[100, false], [4663, true]]);
  expect(first[0]!.last_success_at).not.toBeNull();
  expect(first[1]!.last_success_at).toBeNull();
  expect(first[0]!.covered_through).not.toBeNull();
  expect(new Date(first[0]!.covered_through).getTime()).toBeLessThanOrEqual(new Date(first[0]!.last_success_at).getTime());
  expect(first[1]!.covered_through).toBeNull();
  expect((await runFetcher(deps, { staleBefore: boundary })).inserted).toBe(0);
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 100)).toHaveLength(1);
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 4663 && p.owner === owner)).toHaveLength(2);
  await (await import('../src/scorer.js')).runScorer();
  const coverage = await (await import('../src/freshness.js')).readPublicDataFreshness(sql);
  expect(coverage.dataFresh).toBe(false);
  expect(coverage.dataSources?.find(source => source.chainId === 4663)?.status).toBe('unavailable');
});

it('retries every unresolved order independently and protects verified coverage until all fills return', async () => {
  const { readPublicDataFreshness } = await import('../src/freshness.js');
  const { isDefiLlamaBackfillComplete } = await import('../src/defillamaBackfill.js');
  const source = async () => (await readPublicDataFreshness(sql)).dataSources!.find(s => s.chainId === 100)!;
  const [trade] = await mocks.trades({ chainId: 100, owner });
  const order = await mocks.order();
  const other = `0x${'ef'.repeat(56)}`;
  const good = `0x${'fa'.repeat(56)}`;
  const router = '0xba3cb449bd2b4adddbc894d8697f5170800eadec';
  const both = [{ ...trade, owner: router }, { ...trade, owner: router, logIndex: 2 }];
  const unrelated = { ...trade, orderUid: other, logIndex: 3 };
  const valid = { ...trade, orderUid: good, logIndex: 4 };
  mocks.trades.mockResolvedValue([]);
  await runFetcher(deps);
  const before = await source();
  expect(before.status).toBe('fresh');

  mocks.trades.mockImplementation(async ({ chainId, orderUid }) =>
    chainId === 100 && !orderUid ? [...both, unrelated, valid] : []);
  mocks.order.mockImplementation(async (_, id) => ({ ...order, uid: id, fullAppData: id === good ? order.fullAppData : null }));
  expect((await runFetcher(deps, { staleBefore: new Date() })).inserted).toBe(1);
  const partial = await source();
  expect(partial).toMatchObject({ status: 'partial', failedWallets: 0, unresolvedOrders: 2, coveredThrough: before.coveredThrough });
  expect(Date.parse(partial.scannedThrough!)).toBeGreaterThan(Date.parse(before.coveredThrough!));
  expect(await sql`SELECT * FROM unresolved_app_data`).toHaveLength(3);
  expect(await sql`SELECT * FROM non_ophis_orders`).toHaveLength(0);
  expect(await sql`SELECT * FROM tracked_wallets WHERE last_fetched IS NOT NULL`).toHaveLength(1);
  await sql`UPDATE trades SET value_usd = 1, defillama_expected_fill_count = 1`;
  await sql`UPDATE defillama_fills SET value_usd = 1, assessed_fee_bps = 1`;
  expect(await isDefiLlamaBackfillComplete([100])).toBe(false);
  expect(await isDefiLlamaBackfillComplete([1])).toBe(true);

  // The freshly scanned owner is skipped. Empty exact lookups cannot erase the evidence.
  mocks.trades.mockClear();
  expect((await runFetcher(deps)).owners).toBe(0);
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 100).map(([p]) => p.orderUid).sort()).toEqual([uid, other]);
  expect((await source()).unresolvedOrders).toBe(2);
  mocks.trades.mockImplementation(async ({ orderUid }) => orderUid === uid ? both.slice(0, 1) : orderUid === other ? [unrelated] : []);
  mocks.order.mockImplementation(async (_, id) => {
    const fullAppData = id === other ? JSON.stringify({ appCode: 'other' }) : order.fullAppData;
    return { ...order, uid: id, owner: id === uid ? router : owner, onchainUser: owner,
      fullAppData, appData: keccak256(stringToHex(fullAppData)) };
  });
  await runFetcher(deps);
  expect((await source()).unresolvedOrders).toBe(1);
  expect(await sql`SELECT * FROM trades`).toHaveLength(1);
  expect(await sql`SELECT * FROM non_ophis_orders WHERE trade_uid = decode(${other.slice(2)}, 'hex')`).toHaveLength(1);
  mocks.trades.mockImplementation(async ({ orderUid }) => orderUid === uid ? [...both, unrelated] : []);
  await runFetcher(deps);
  expect((await source()).unresolvedOrders).toBe(1);
  mocks.trades.mockImplementation(async ({ orderUid }) => orderUid === uid ? both : []);
  for (const [appData, onchainUser] of [
    ['invalid', owner], ['0x' + '99'.repeat(32), owner], [keccak256(stringToHex(order.fullAppData)), null],
  ]) {
    mocks.order.mockResolvedValueOnce({ ...order, owner: router, appData, onchainUser });
    await runFetcher(deps);
    expect((await source()).unresolvedOrders).toBe(1);
    expect(await sql`SELECT * FROM trades`).toHaveLength(1);
  }
  await runFetcher(deps);
  expect(await sql`SELECT * FROM unresolved_app_data`).toHaveLength(0);
  expect(await sql`SELECT * FROM trades WHERE wallet = decode(${owner.slice(2)}, 'hex')`).toHaveLength(2);
  expect(await sql`SELECT * FROM trades`).toHaveLength(2);
  expect(await sql`SELECT * FROM defillama_fills`).toHaveLength(3);
  await sql`UPDATE trades SET value_usd = 1, defillama_expected_fill_count = 2 WHERE trade_uid = decode(${uid.slice(2)}, 'hex')`;
  await sql`UPDATE defillama_fills SET value_usd = 1, assessed_fee_bps = 1`;
  expect(await source()).toMatchObject({ status: 'fresh', unresolvedOrders: 0, coveredThrough: partial.scannedThrough });
  expect(await isDefiLlamaBackfillComplete([100])).toBe(true);
});

it('limits dashboard exceptions to reviewed fills and keeps the original coverage proof', async () => {
  vi.stubEnv('REBATES_REFRESH_MINUTES', '60');
  vi.stubEnv('SETTLE_DECODER_CHAINS', '');
  const { readPublicDataFreshness, recordCompletedCoverage } = await import('../src/freshness.js');
  const { isDefiLlamaBackfillComplete } = await import('../src/defillamaBackfill.js');
  const ink = async (mode: 'dashboard' | 'completed-scan' | 'current-sources' = 'dashboard') =>
    (await readPublicDataFreshness(sql, Date.now(), mode)).dataSources!.find(s => s.chainId === 57073)!;
  await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
    VALUES (decode(${owner.slice(2)}, 'hex'), 57073, now(), now())`;
  await sql`INSERT INTO chain_scan_coverage VALUES (57073, now() - interval '1 day')`;
  const before = await ink();
  expect(before.status).toBe('stale');
  await sql`INSERT INTO unresolved_app_data (chain_id, trade_uid, block_number, log_index, dashboard_excluded_at)
    VALUES (57073, decode(${uid.slice(2)}, 'hex'), 1, 2, now()), (57073, decode(${'ef'.repeat(56)}, 'hex'), 2, 28, now())`;
  await recordCompletedCoverage(sql, new Date().toISOString());
  expect(await ink()).toMatchObject({ status: 'fresh', unresolvedOrders: 0, excludedOrders: 2,
    coveredThrough: before.coveredThrough, scannedThrough: before.scannedThrough });
  expect(await ink('completed-scan')).toMatchObject({ status: 'partial', unresolvedOrders: 2 });
  expect(await ink('current-sources')).toMatchObject({ status: 'partial', unresolvedOrders: 2 });
  expect(await isDefiLlamaBackfillComplete([57073])).toBe(false);

  await sql`DELETE FROM chain_scan_coverage WHERE chain_id = 57073`;
  await recordCompletedCoverage(sql, new Date().toISOString());
  expect(await ink()).toMatchObject({ status: 'fresh', coveredThrough: null, scannedThrough: before.scannedThrough });
  expect(await ink('completed-scan')).toMatchObject({ status: 'partial', coveredThrough: null });
  await sql`UPDATE wallet_chain_fetches SET covered_through = NULL`;
  expect((await ink()).status).toBe('pending');
  await sql`UPDATE wallet_chain_fetches SET covered_through = now() - interval '3 hours'`;
  expect((await ink()).status).toBe('stale');
  await sql`UPDATE wallet_chain_fetches SET covered_through = now(), failed = true`;
  expect((await ink()).status).toBe('unavailable');
  await sql`UPDATE wallet_chain_fetches SET failed = false`;
  await sql`INSERT INTO unresolved_app_data (chain_id, trade_uid, block_number, log_index)
    VALUES (57073, decode(${uid.slice(2)}, 'hex'), 1, 3)`;
  expect(await ink()).toMatchObject({ status: 'partial', unresolvedOrders: 1, excludedOrders: 1 });
});

it('retains a Sepolia retry without a trader even though reporting is disabled', async () => {
  const { fetchChainTrades } = await import('../src/fetcher.js');
  const [trade] = await mocks.trades({ chainId: 100, owner });
  const order = await mocks.order();
  const router = '0xba3cb449bd2b4adddbc894d8697f5170800eadec';
  mocks.trades.mockResolvedValue([{ ...trade, owner: router }]);
  const recovered = { ...order, owner: router, appData: keccak256(stringToHex(order.fullAppData)) };
  const retry = () => fetchChainTrades(11155111, { orderUid: uid, expectedFills: ['100:1'] }, { defillamaFills: [] });
  mocks.order.mockResolvedValue(recovered);
  await expect(retry()).rejects.toThrow('no attributable');
  mocks.order.mockResolvedValue({ ...recovered, status: 'open' });
  await expect(retry()).rejects.toThrow('no attributable');
  mocks.order.mockResolvedValue({ ...recovered, status: 'open', onchainUser: owner });
  await expect(retry()).resolves.toEqual([]);
  mocks.order.mockResolvedValue({ ...recovered, onchainUser: owner });
  await expect(retry()).resolves.toMatchObject([{ wallet: owner }]);
});

it('rotates the bounded retry queue even if the original wallet disappears', async () => {
  await sql`DELETE FROM tracked_wallets`;
  await sql`INSERT INTO unresolved_app_data (chain_id, trade_uid, block_number, log_index)
    SELECT 100, decode(lpad(to_hex(n), 112, '0'), 'hex'), n, 0 FROM generate_series(1, 26) n`;
  mocks.trades.mockResolvedValue([]);
  await runFetcher(deps);
  const attempts = () => mocks.trades.mock.calls.filter(([p]) => p.orderUid).map(([p]) => p.orderUid);
  expect(attempts()).toHaveLength(25);
  await runFetcher(deps);
  expect(new Set(attempts()).size).toBe(26);
  expect(await sql`SELECT * FROM unresolved_app_data`).toHaveLength(26);
});

it('counts actual inserts when a completed trade is encountered again', async () => {
  expect((await runFetcher(deps)).inserted).toBe(1);
  await sql`UPDATE wallet_chain_fetches SET last_success_at = NULL`;
  expect((await runFetcher(deps)).inserted).toBe(0);
  const [row] = await sql`SELECT count(*)::int AS count FROM trades`;
  expect(row!.count).toBe(1);
});

it('rebuilds recently fetched chains after replay clears their progress', async () => {
  expect((await runFetcher(deps)).inserted).toBe(1);
  await sql`TRUNCATE trades, defillama_fills, wallet_chain_fetches, chain_source_fetches RESTART IDENTITY CASCADE`;
  await sql`UPDATE tracked_wallets SET last_fetched = NULL`;
  expect((await runFetcher(deps)).inserted).toBe(1);
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 100)).toHaveLength(2);
});

it('rotates proven wallets by attempt age and preserves FIFO for unattempted wallets', async () => {
  await runFetcher(deps);
  const older = `0x${'11'.repeat(20)}`;
  const unproven = `0x${'22'.repeat(20)}`;
  const newcomer = `0x${'33'.repeat(20)}`;
  const retry = `0x${'44'.repeat(20)}`;
  await sql`INSERT INTO tracked_wallets (wallet, first_seen, last_registered_at, last_attempt_at)
    VALUES (decode(${older.slice(2)}, 'hex'), now() - interval '30 days', now() - interval '30 days', now() - interval '1 day'),
      (decode(${unproven.slice(2)}, 'hex'), now() - interval '1 day', now() - interval '1 day', NULL),
      (decode(${newcomer.slice(2)}, 'hex'), now(), now(), NULL),
      (decode(${retry.slice(2)}, 'hex'), now() - interval '2 days', now() - interval '2 days', now() - interval '2 hours')`;
  await sql`INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp,
      sell_token, buy_token, sell_amount, buy_amount, app_code)
    SELECT decode(${'99'.repeat(56)}, 'hex'), chain_id, decode(${older.slice(2)}, 'hex'), block_number,
      block_timestamp, sell_token, buy_token, sell_amount, buy_amount, app_code FROM trades LIMIT 1`;
  await sql`UPDATE wallet_chain_fetches SET last_success_at = now() - interval '1 day'`;
  mocks.trades.mockClear();
  await runFetcher(deps, { staleBefore: new Date() });
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 100).map(([p]) => p.owner))
    .toEqual([older, owner, unproven, retry, newcomer]);
});

it('excludes historical router enrollments before filling a bounded wallet batch', async () => {
  const router = '0x764fe4aa1ff493cf39931c7923c8ff5837596504';
  await sql`INSERT INTO tracked_wallets (wallet, first_seen)
    VALUES (decode(${router.slice(2)}, 'hex'), now() - interval '1 day')`;
  await sql`INSERT INTO tracked_wallets (wallet)
    SELECT decode(lpad(to_hex(n), 40, '0'), 'hex') FROM generate_series(1, 500) n`;
  mocks.trades.mockResolvedValue([]);
  const { walletScanCutoff } = await import('../src/fetcher.js');
  const cutoff = await walletScanCutoff();
  expect((await runFetcher(deps, { staleBefore: cutoff })).owners).toBe(500);
  expect((await runFetcher(deps, { staleBefore: cutoff })).owners).toBe(1);
  const [coverage] = await sql`SELECT count(DISTINCT wallet)::int AS wallets
    FROM wallet_chain_fetches WHERE chain_id = 100`;
  expect(coverage!.wallets).toBe(501);
  expect(mocks.trades.mock.calls.some(([request]) => request.owner === router)).toBe(false);
  const freshness = await (await import('../src/freshness.js')).readPublicDataFreshness(sql);
  expect(freshness.dataSources?.find(source => source.chainId === 100)?.status).toBe('fresh');
}, 20_000);

it('does not mistake exactly 500 wallets for overflow or revisit failed wallets in a backfill', async () => {
  await sql`INSERT INTO tracked_wallets (wallet)
    SELECT decode(lpad(to_hex(n), 40, '0'), 'hex') FROM generate_series(1, 499) n`;
  await sql`UPDATE tracked_wallets SET first_seen = now() - interval '1 minute'`;
  const { walletScanCutoff } = await import('../src/fetcher.js');
  const options = { staleBefore: await walletScanCutoff(), schedule: 'backfill' } as const;
  mocks.trades.mockImplementation(async ({ chainId, owner: account }) => {
    if (chainId === 4663 && account === owner) throw new Error('one wallet unavailable');
    return [];
  });
  expect(await runFetcher(deps, options)).toMatchObject({ owners: 500, more: false });
  expect(await sql`SELECT 1 FROM wallet_chain_fetches WHERE failed`).toHaveLength(1);
  expect(await runFetcher(deps, options)).toMatchObject({ owners: 0, more: false });
  expect(mocks.trades.mock.calls.filter(([p]) => p.owner === owner)).toHaveLength(2);
  expect(await sql`SELECT 1 FROM wallet_scan_windows`).toHaveLength(0);
}, 20_000);

it('finishes a manual fetch when all 501 wallets fail on one chain', async () => {
  const { fetchWalletPages, DECODER_ETHFLOW_OWNERS } = await import('../src/fetcher.js');
  await sql`INSERT INTO tracked_wallets (wallet)
    SELECT decode(lpad(to_hex(n), 40, '0'), 'hex') FROM generate_series(1, 500) n`;
  mocks.trades.mockImplementation(async ({ chainId }) => {
    if (chainId === 4663) throw new Error('one chain unavailable');
    return [];
  });
  expect(await fetchWalletPages(deps)).toBe(0);
  expect(await sql`SELECT 1 FROM wallet_chain_fetches WHERE failed`).toHaveLength(501);
  const calls = mocks.trades.mock.calls.filter(([p]) => p.chainId === 4663 && !DECODER_ETHFLOW_OWNERS.has(p.owner));
  expect(calls).toHaveLength(501);
  expect(new Set(calls.map(([p]) => p.owner)).size).toBe(501);
}, 25_000);

it('uses one database clock even if the worker jumps across a refresh boundary', async () => {
  const { walletScanCutoff } = await import('../src/fetcher.js');
  const staleBefore = await walletScanCutoff();
  const clock = vi.spyOn(Date, 'now');
  try {
    clock.mockReturnValue(staleBefore.getTime() - 3_600_000);
    mocks.trades.mockResolvedValue([]);
    const options = { staleBefore, schedule: 'nightly' } as const;
    expect(await runFetcher(deps, options)).toMatchObject({ owners: 1, more: false, walletScanFailed: false });
    clock.mockReturnValue(staleBefore.getTime() + 3_600_000);
    expect(await runFetcher(deps, options)).toMatchObject({ owners: 0, more: false, walletScanFailed: false });
    expect(mocks.trades.mock.calls.filter(([p]) => p.owner === owner)).toHaveLength(2);
    // Losing an earlier page's proof must block payout even if the last page itself is clean.
    await sql`DELETE FROM wallet_chain_fetches WHERE chain_id = 100`;
    expect(await runFetcher(deps, options)).toMatchObject({ owners: 0, walletScanFailed: true });
  } finally { clock.mockRestore(); }
});

it('resumes 1,001 wallets across polls without moving the boundary or admitting late arrivals', async () => {
  const { withPipelineLock } = await import('../src/fetcher.js');
  const { recordRefreshRun } = await import('../src/cron.js');
  const cutoff = new Date(Date.now() - 3_600_000);
  await sql`INSERT INTO tracked_wallets (wallet)
    SELECT decode(lpad(to_hex(n), 40, '0'), 'hex') FROM generate_series(1, 1000) n`;
  mocks.trades.mockResolvedValue([]);
  const first = await runFetcher(deps, { staleBefore: cutoff, schedule: 'intraday' });
  expect(first).toMatchObject({ owners: 500, more: true, servicedBoundary: cutoff });
  expect(await sql`SELECT * FROM chain_scan_coverage`).toHaveLength(0);
  const spend = vi.fn(async () => {});
  expect(await withPipelineLock(spend)).toBe(false);
  expect(spend).not.toHaveBeenCalled();
  expect(await withPipelineLock(async () => {}, { resumeIntraday: true })).toBe(true);
  await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${'bb'.repeat(20)}, 'hex'))`;
  const next = { staleBefore: new Date(), schedule: 'intraday' } as const;
  expect(await runFetcher(deps, next)).toMatchObject({ owners: 500, more: true, servicedBoundary: cutoff });
  const last = await runFetcher(deps, next);
  expect(last).toMatchObject({ owners: 1, more: false, servicedBoundary: cutoff });
  const wallets = mocks.trades.mock.calls.filter(([p]) => p.chainId === 100).map(([p]) => p.owner);
  expect(wallets).toHaveLength(1001);
  expect(new Set(wallets).size).toBe(1001);
  expect(wallets).not.toContain('0x' + 'bb'.repeat(20));
  await recordRefreshRun(last.servicedBoundary!);
  expect(await sql`SELECT * FROM wallet_scan_windows`).toHaveLength(0);
  expect(await withPipelineLock(spend)).toBe(true);
  expect(new Date((await sql`SELECT serviced_boundary::text FROM refresh_runs ORDER BY id DESC LIMIT 1`)[0]!.serviced_boundary)).toEqual(cutoff);
  expect((await runFetcher(deps, { staleBefore: cutoff, schedule: 'intraday' })).owners).toBe(1);
}, 30_000);

it('finishes the original nightly page after the next 02:00 boundary and leaves the new one due', async () => {
  const { recordPipelineRun, isNightlyDue } = await import('../src/cron.js');
  const first = new Date('2026-11-30T02:00:00Z');
  const next = new Date('2026-12-01T02:00:00Z');
  await sql`INSERT INTO tracked_wallets (wallet)
    SELECT decode(lpad(to_hex(n), 40, '0'), 'hex') FROM generate_series(1, 500) n`;
  mocks.trades.mockResolvedValue([]);
  expect(await runFetcher(deps, { staleBefore: first, schedule: 'nightly' })).toMatchObject({ owners: 500, more: true });
  const last = await runFetcher(deps, { staleBefore: next, schedule: 'nightly' });
  expect(last).toMatchObject({ owners: 1, more: false, servicedBoundary: first, walletScanFailed: false });
  await recordPipelineRun(false, last.servicedBoundary!);
  expect(await sql`SELECT * FROM wallet_scan_windows`).toHaveLength(0);
  expect(await isNightlyDue(next)).toBe(true);
}, 30_000);

it('prioritizes untouched owners, retains healthy coverage and retries only missing chains', async () => {
  const { recordPipelineRun } = await import('../src/cron.js');
  const { withPipelineLock } = await import('../src/fetcher.js');
  const boundary = new Date(Date.now() - 60_000);
  const options = { staleBefore: boundary, schedule: 'nightly' } as const;
  await sql`INSERT INTO tracked_wallets (wallet)
    SELECT decode(lpad(to_hex(n), 40, '0'), 'hex') FROM generate_series(1, 500) n`;
  mocks.trades.mockImplementation(async ({ chainId, owner: account }) => {
    if (chainId === 4663 && account === owner) throw new Error('one wallet unavailable');
    return [];
  });
  expect(await runFetcher(deps, options)).toMatchObject({ owners: 500, more: true });
  expect(await withPipelineLock(async () => {}, { resumeIntraday: true })).toBe(false);
  expect(await runFetcher(deps, options)).toMatchObject({ more: false, walletScanFailed: true });
  expect(await sql`SELECT 1 FROM wallet_scan_windows WHERE kind = 'nightly'`).toHaveLength(1);
  expect(await sql`SELECT chain_id FROM chain_scan_coverage`).toEqual([{ chain_id: 100 }]);
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 100)).toHaveLength(501);
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 4663 && p.owner === owner)).toHaveLength(2);
  mocks.trades.mockClear().mockResolvedValue([]);
  expect(await runFetcher(deps, options)).toMatchObject({ owners: 1, more: false, walletScanFailed: false });
  expect(mocks.trades.mock.calls.filter(([p]) => p.owner === owner).map(([p]) => p.chainId)).toEqual([4663]);
  await recordPipelineRun(false, boundary);
  expect(await sql`SELECT * FROM wallet_scan_windows`).toHaveLength(0);
}, 20_000);

it('stops at a bounded page when a full page of failed wallets remains after the last new owner', async () => {
  const options = { staleBefore: new Date(), schedule: 'nightly' } as const;
  await sql`INSERT INTO tracked_wallets (wallet)
    SELECT decode(lpad(to_hex(n), 40, '0'), 'hex') FROM generate_series(1, 500) n`;
  mocks.trades.mockResolvedValue([]);
  expect(await runFetcher(deps, options)).toMatchObject({ owners: 500, more: true });
  // Simulate a full page that persisted its failed chain status but could not move last_fetched.
  await sql`UPDATE wallet_chain_fetches SET failed = true WHERE chain_id = 4663`;
  await sql`UPDATE tracked_wallets SET last_fetched = NULL`;
  mocks.trades.mockClear();
  expect(await runFetcher(deps, options)).toMatchObject({ owners: 500, more: false });
  expect(await sql`SELECT 1 FROM wallet_chain_fetches WHERE failed`).toHaveLength(1);
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 100)).toHaveLength(1);
  expect(await sql`SELECT 1 FROM wallet_chain_fetches WHERE failed`).toHaveLength(1);
  expect(await sql`SELECT chain_id FROM chain_scan_coverage`).toEqual([{ chain_id: 100 }]);
}, 20_000);

it('resumes after the owner update is interrupted without replaying successful network reads', async () => {
  const options = { staleBefore: new Date(), schedule: 'nightly' } as const;
  mocks.trades.mockResolvedValue([]);
  await sql`ALTER TABLE tracked_wallets ADD CONSTRAINT simulate_interruption CHECK (last_fetched IS NULL)`;
  try {
    await expect(runFetcher(deps, options)).rejects.toThrow('simulate_interruption');
  } finally {
    await sql`ALTER TABLE tracked_wallets DROP CONSTRAINT simulate_interruption`;
  }
  expect(await sql`SELECT 1 FROM wallet_chain_fetches WHERE NOT failed`).toHaveLength(2);
  expect(await sql`SELECT 1 FROM wallet_scan_windows`).toHaveLength(1);
  expect(await runFetcher(deps, options)).toMatchObject({ owners: 1, more: false, walletScanFailed: false });
  expect(mocks.trades.mock.calls.filter(([p]) => p.owner === owner)).toHaveLength(2);
});

it('does not mistake lock contention for a completed scan with no eligible owners', async () => {
  const other = await sql.reserve();
  try {
    await other`SELECT pg_advisory_lock(770042)`;
    await expect(runFetcher(deps, { staleBefore: new Date(), schedule: 'nightly' })).rejects.toThrow('fetcher lock');
    expect(await sql`SELECT * FROM wallet_scan_windows`).toHaveLength(0);
  } finally {
    await other`SELECT pg_advisory_unlock(770042)`;
    other.release();
  }
});

it('reports a synthetic-owner failure even when the tracked wallet succeeds', async () => {
  mocks.trades.mockImplementation(async ({ chainId, owner: account }) => {
    if (chainId === 4663 && account !== owner) throw new Error('router metadata unavailable');
    return [];
  });
  expect((await runFetcher(deps, { schedule: 'nightly', staleBefore: new Date() })).walletScanFailed).toBe(true);
  const [tracked] = await sql`SELECT failed FROM wallet_chain_fetches WHERE chain_id = 4663`;
  const [synthetic] = await sql`SELECT failed FROM chain_source_fetches WHERE chain_id = 4663 AND source = 'ethflow'`;
  expect(tracked!.failed).toBe(false);
  expect(synthetic!.failed).toBe(true);
  await (await import('../src/scorer.js')).runScorer();
  const coverage = await (await import('../src/freshness.js')).readPublicDataFreshness(sql);
  expect(coverage.dataSources?.find(source => source.chainId === 4663)?.status).toBe('partial');
  expect(coverage.dataSources?.find(source => source.chainId === 4663)?.failedWallets).toBe(0);
  expect(coverage.dataFresh).toBe(false);
});

it('includes an incomplete configured decoder in chain coverage', async () => {
  vi.stubEnv('SETTLE_DECODER_CHAINS', '5042');
  await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at)
    VALUES (decode(${owner.slice(2)}, 'hex'), 5042, now())`;
  await sql`INSERT INTO chain_source_fetches (source, chain_id, failed) VALUES ('decoder', 5042, true)`;
  const coverage = await (await import('../src/freshness.js')).readPublicDataFreshness(sql);
  expect(coverage.dataSources?.find(source => source.chainId === 5042)?.status).toBe('partial');
  expect(coverage.dataSources?.find(source => source.chainId === 5042)?.failedWallets).toBe(0);
});

it('records decoder completion after a null timestamp and preserves coverage on an incomplete retry', async () => {
  vi.stubEnv('SETTLE_DECODER_CHAINS', '5042');
  mocks.trades.mockResolvedValue([]);
  let coveredThrough: Date | undefined;
  mocks.decoder.mockImplementation(async ({ reportProgress }) => {
    await reportProgress(5042, coveredThrough !== undefined, coveredThrough);
    return 0;
  });
  await runFetcher(deps);
  const [initial] = await sql`SELECT * FROM chain_source_fetches WHERE source = 'decoder' AND chain_id = 5042`;
  expect(initial).toMatchObject({ failed: true, last_success_at: null, covered_through: null });

  coveredThrough = new Date('2026-11-09T07:00:00.000Z');
  await runFetcher(deps);
  const [complete] = await sql`SELECT * FROM chain_source_fetches WHERE source = 'decoder' AND chain_id = 5042`;
  expect(complete!.failed).toBe(false);
  expect(complete!.last_success_at).not.toBeNull();
  expect(new Date(complete!.covered_through)).toEqual(coveredThrough);

  coveredThrough = undefined;
  await runFetcher(deps);
  const [retry] = await sql`SELECT * FROM chain_source_fetches WHERE source = 'decoder' AND chain_id = 5042`;
  expect(retry).toMatchObject({ failed: true, last_success_at: complete!.last_success_at,
    covered_through: complete!.covered_through });

  coveredThrough = new Date('2026-11-09T08:00:00.000Z');
  await runFetcher(deps);
  const [recovered] = await sql`SELECT * FROM chain_source_fetches WHERE source = 'decoder' AND chain_id = 5042`;
  expect(recovered!.failed).toBe(false);
  expect(new Date(recovered!.covered_through)).toEqual(coveredThrough);
});

it('refetches a cached chain after the wallet is requeued at a newer repair boundary', async () => {
  const boundary = new Date(Date.now() - 1_000);
  await runFetcher(deps, { staleBefore: boundary });
  await sql`UPDATE defillama_reporting_state SET backfill_started_at = now()`;
  await sql`INSERT INTO defillama_backfill_wallets (wallet) VALUES (decode(${owner.slice(2)}, 'hex'))`;
  await runFetcher(deps, { staleBefore: boundary });
  expect(mocks.trades.mock.calls.filter(([p]) => p.chainId === 100 && p.owner === owner)).toHaveLength(2);
  expect((await sql`SELECT count(*)::int AS n FROM defillama_backfill_wallets`)[0]!.n).toBe(1);
});

it('does not dequeue a wallet until all production chain pairs cover the repair boundary', async () => {
  const boundary = new Date(Date.now() - 1_000);
  await sql`UPDATE defillama_reporting_state SET backfill_started_at = now()`;
  await sql`INSERT INTO defillama_backfill_wallets (wallet) VALUES (decode(${owner.slice(2)}, 'hex'))`;
  await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
    SELECT decode(${owner.slice(2)}, 'hex'), c, now(), now() FROM unnest(ARRAY[100,4663]) c`;
  await runFetcher(deps, { staleBefore: boundary });
  expect((await sql`SELECT count(*)::int AS n FROM defillama_backfill_wallets`)[0]!.n).toBe(1);
  const { ACTIVE_PRODUCTION_CHAIN_IDS } = await import('../src/stats-page.js');
  await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
    SELECT decode(${owner.slice(2)}, 'hex'), c, now(), now() FROM unnest(${[...ACTIVE_PRODUCTION_CHAIN_IDS]}::int[]) c
    ON CONFLICT (wallet, chain_id) DO UPDATE SET last_success_at = now(), covered_through = now(), failed = false`;
  await runFetcher(deps, { staleBefore: boundary });
  expect((await sql`SELECT count(*)::int AS n FROM defillama_backfill_wallets`)[0]!.n).toBe(0);
  const { isDefiLlamaBackfillComplete } = await import('../src/defillamaBackfill.js');
  expect(await isDefiLlamaBackfillComplete([130])).toBe(false);
  const archived = await sql`SELECT chain_id FROM retired_chain_backfills ORDER BY chain_id`;
  expect(archived.map(row => row.chain_id)).toEqual([130, 59144]);
  expect(await isDefiLlamaBackfillComplete([59144])).toBe(false);
  await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
    VALUES (decode(${owner.slice(2)}, 'hex'), 130, now(), now())`;
  expect(await isDefiLlamaBackfillComplete([130])).toBe(true);
});

it('requires Arc discovery coverage even when the decoder flag is absent', async () => {
  vi.stubEnv('SETTLE_DECODER_CHAINS', '');
  await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
    VALUES (decode(${owner.slice(2)}, 'hex'), 5042, now(), now())`;
  await sql`INSERT INTO chain_source_fetches (source, chain_id, last_success_at, covered_through)
    VALUES ('ethflow', 5042, now(), now())`;
  const { readPublicDataFreshness } = await import('../src/freshness.js');
  expect((await readPublicDataFreshness(sql)).dataSources?.find(s => s.chainId === 5042)?.status).toBe('pending');
  await sql`INSERT INTO chain_source_fetches (source, chain_id, last_success_at, covered_through)
    VALUES ('decoder', 5042, now(), now())`;
  const { recordCompletedCoverage } = await import('../src/freshness.js');
  const [scan] = await sql`SELECT now()::text AS cutoff`;
  await recordCompletedCoverage(sql, scan!.cutoff);
  const proof = (await readPublicDataFreshness(sql)).dataSources?.find(s => s.chainId === 5042);
  expect(proof?.status).toBe('fresh');
  await sql`UPDATE chain_source_fetches SET covered_through = NULL WHERE source = 'decoder'`;
  expect((await readPublicDataFreshness(sql)).dataSources?.find(s => s.chainId === 5042)).toMatchObject({
    status: 'pending', coveredThrough: proof!.coveredThrough, incompleteSources: ['decoder'],
  });
});

it('keeps a previously recorded decoder required after its configuration is removed', async () => {
  vi.stubEnv('SETTLE_DECODER_CHAINS', '');
  mocks.trades.mockResolvedValue([]);
  await runFetcher(deps);
  const { readPublicDataFreshness } = await import('../src/freshness.js');
  expect((await readPublicDataFreshness(sql)).dataSources?.find(s => s.chainId === 100)?.status).toBe('fresh');
  await sql`INSERT INTO chain_source_fetches (source, chain_id, failed) VALUES ('decoder', 100, true)`;
  expect((await readPublicDataFreshness(sql)).dataSources?.find(s => s.chainId === 100)?.status).toBe('partial');
});

it('a recent publication cannot make old or missing source coverage fresh', async () => {
  vi.stubEnv('REBATES_REFRESH_MINUTES', '60');
  await sql`INSERT INTO public_data_refresh_state (singleton, refreshed_at) VALUES (true, now())
    ON CONFLICT (singleton) DO UPDATE SET refreshed_at = now()`;
  await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
    VALUES (decode(${owner.slice(2)}, 'hex'), 100, now(), now() - INTERVAL '3 hours')`;
  const { readPublicDataFreshness } = await import('../src/freshness.js');
  const { recordCompletedCoverage } = await import('../src/freshness.js');
  const scan = async () => {
    const [row] = await sql`SELECT now()::text AS cutoff`;
    await recordCompletedCoverage(sql, row!.cutoff);
    return (await readPublicDataFreshness(sql)).dataSources?.find(s => s.chainId === 100)?.status;
  };
  expect(await scan()).toBe('stale');
  await sql`UPDATE wallet_chain_fetches SET covered_through = NULL WHERE chain_id = 100`;
  expect(await scan()).toBe('pending');
  await sql`UPDATE wallet_chain_fetches SET covered_through = now() WHERE chain_id = 100`;
  expect(await scan()).toBe('fresh');
});

it('seals the starting cohort and retains its proof during enrollment and failed retries', async () => {
  const newWallet = '22'.repeat(20);
  const { readPublicDataFreshness } = await import('../src/freshness.js');
  const source = async () => (await readPublicDataFreshness(sql)).dataSources!.find(s => s.chainId === 100)!;
  mocks.trades.mockImplementationOnce(async () => {
    await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${newWallet}, 'hex'))`;
    return [];
  }).mockResolvedValue([]);
  await runFetcher(deps);
  const first = await source();
  expect(first).toMatchObject({ status: 'pending', pendingWallets: 1 });
  expect(first.coveredThrough).toBeTruthy();
  mocks.trades.mockImplementation(async ({ owner: account, chainId }) => {
    if (account === '0x' + newWallet && chainId === 100) throw new Error('wallet fetch failed');
    return [];
  });
  await runFetcher(deps);
  expect(await source()).toMatchObject({ status: 'partial', coveredThrough: first.coveredThrough, failedWallets: 1 });
  mocks.trades.mockResolvedValue([]);
  await runFetcher(deps, { staleBefore: new Date() });
  const recovered = await source();
  expect(recovered.status).toBe('fresh');
  expect(Date.parse(recovered.coveredThrough!)).toBeGreaterThan(Date.parse(first.coveredThrough!));
  await sql`INSERT INTO chain_source_fetches (source, chain_id, failed) VALUES ('decoder', 130, true)`;
  const { dataSources } = await readPublicDataFreshness(sql);
  expect(dataSources).toHaveLength(12);
  expect(dataSources!.map(s => s.chainId)).not.toContain(59144);
  expect(dataSources!.map(s => s.chainId)).not.toContain(130);
});

it('retains decoder identities and invalidates coverage and cursors during a full replay', async () => {
  await sql`INSERT INTO chain_source_fetches (source, chain_id, last_success_at, covered_through)
    VALUES ('decoder', 100, now(), now())`;
  await sql`INSERT INTO settle_scan_cursor (chain_id, last_block) VALUES (100, 20)`;
  await sql`INSERT INTO chain_scan_coverage VALUES (100, now())`;
  await sql`INSERT INTO unresolved_app_data (chain_id, trade_uid, block_number, log_index)
    VALUES (100, decode(${uid.slice(2)}, 'hex'), 20, 1)`;
  await sql`INSERT INTO wallet_scan_windows VALUES ('intraday', now(), now())`;
  // Exercise the actual reset statements only, against this disposable database.
  const source = readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8');
  const reset = source.split("async ['replay-from-genesis']()", 2)[1]!.split('await fetchWalletPages()', 1)[0]!;
  expect(reset).toMatch(/await withPipelineLock\(async \(\) => \{[^}]*TRUNCATE rebate_batch_entries/);
  const statements = [...reset.matchAll(/await sql`([^`]+)`/g)];
  expect(statements.length).toBeGreaterThan(0);
  for (const [, statement] of statements) {
    expect(statement).not.toContain('${');
    await sql.unsafe(statement!);
  }
  expect(await sql`SELECT * FROM chain_scan_coverage`).toHaveLength(0);
  expect(await sql`SELECT * FROM wallet_scan_windows`).toHaveLength(0);
  expect(await sql`SELECT * FROM unresolved_app_data`).toHaveLength(1);
  const [decoder] = await sql`SELECT chain_id, last_success_at, covered_through, failed FROM chain_source_fetches`;
  expect(decoder).toMatchObject({ chain_id: 100, last_success_at: null, covered_through: null, failed: true });
  expect((await sql`SELECT count(*)::int AS n FROM settle_scan_cursor`)[0]!.n).toBe(0);
});
