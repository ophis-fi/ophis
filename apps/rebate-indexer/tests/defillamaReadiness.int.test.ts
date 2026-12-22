import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { startPg, stopPg } from './fixtures/pgContainer.js';

let container: StartedPostgreSqlContainer;
let sql: any;
let isDefiLlamaBackfillComplete: typeof import('../src/defillamaBackfill.js')['isDefiLlamaBackfillComplete'];

const UID = '11'.repeat(56);
const WALLET = '22'.repeat(20);
const TOKEN = '33'.repeat(20);
const TX = '44'.repeat(32);
const AT = '2026-08-20T12:00:00.000Z';
const DECODER_UID = '66'.repeat(56);

beforeAll(async () => {
  const { container: c, connectionUri } = await startPg();
  container = c;
  process.env.DATABASE_URL = connectionUri;
  ({ sql } = await import('../src/db/index.js'));
  const { runMigrations } = await import('../src/db/migrate.js');
  await runMigrations();
  ({ isDefiLlamaBackfillComplete } = await import('../src/defillamaBackfill.js'));

  await sql`DELETE FROM defillama_backfill_wallets`;
  await sql`
    INSERT INTO trades (
      trade_uid, chain_id, wallet, block_number, block_timestamp,
      sell_token, buy_token, sell_amount, buy_amount, app_code, fee_verified,
      defillama_expected_fill_count, defillama_repair_checked_at)
    VALUES (
      decode(${UID}, 'hex'), 1, decode(${WALLET}, 'hex'), 10, ${AT},
      decode(${TOKEN}, 'hex'), decode(${TOKEN}, 'hex'), 100, 100, 'ophis', true,
      1, now())`;
  await sql`
    INSERT INTO defillama_fills (
      chain_id, block_number, log_index, trade_uid, transaction_hash, user_address,
      settlement_timestamp, sell_token, sell_amount, buy_token, buy_amount,
      volume_fee_bps, assessed_fee_bps, fee_verified, value_usd, priced_at)
    VALUES (
      1, 10, 1, decode(${UID}, 'hex'), decode(${TX}, 'hex'), decode(${WALLET}, 'hex'),
      ${AT}, decode(${TOKEN}, 'hex'), 100, decode(${TOKEN}, 'hex'), 100,
      1, NULL, true, 10, ${AT})`;
}, 180_000);

afterAll(async () => {
  await sql?.end?.({ timeout: 5 });
  await stopPg(container);
});

describe('DefiLlama readiness', () => {
  it('stays closed until every production fill has an exact executed assessment', async () => {
    expect(await isDefiLlamaBackfillComplete()).toBe(false);
    await sql`UPDATE defillama_fills SET assessed_fee_bps = 1 WHERE chain_id = 1`;
    expect(await isDefiLlamaBackfillComplete()).toBe(false);
  });

  it('requires the Arc reconciliation acknowledgement even with complete known rows and an old completion timestamp', async () => {
    await sql`UPDATE defillama_reporting_state SET completed_at = now()`;
    expect(await isDefiLlamaBackfillComplete()).toBe(false);
    const { completeDefiLlamaBackfillIfReady } = await import('../src/defillamaBackfill.js');
    expect(await completeDefiLlamaBackfillIfReady()).toBe(false);
    await sql`UPDATE defillama_reporting_state SET arc_reconciled_through_block = 23345455`;
    expect(await isDefiLlamaBackfillComplete()).toBe(true);
    expect(await isDefiLlamaBackfillComplete([999999])).toBe(false);
    expect(await isDefiLlamaBackfillComplete([])).toBe(false);
    expect(await isDefiLlamaBackfillComplete([1, 1])).toBe(false);
  });

  it('ignores accidental testnet rows', async () => {
    await sql`
      INSERT INTO defillama_fills (
        chain_id, block_number, log_index, trade_uid, settlement_timestamp,
        sell_token, sell_amount, fee_verified)
      VALUES (
        11155111, 20, 1, decode(${'55'.repeat(56)}, 'hex'), ${AT},
        decode(${TOKEN}, 'hex'), 1, false)`;
    expect(await isDefiLlamaBackfillComplete()).toBe(true);
  });

  it('closes when the persisted expected fill count does not match the ledger', async () => {
    await sql`UPDATE trades SET defillama_expected_fill_count = 2 WHERE trade_uid = decode(${UID}, 'hex')`;
    expect(await isDefiLlamaBackfillComplete()).toBe(false);
  });

  it('requires a completeness audit for decoder-only aggregates with known fills', async () => {
    await sql`UPDATE trades SET defillama_expected_fill_count = 1 WHERE trade_uid = decode(${UID}, 'hex')`;
    await sql`
      INSERT INTO trades (
        trade_uid, chain_id, wallet, block_number, block_timestamp,
        sell_token, buy_token, sell_amount, buy_amount, app_code, fee_verified)
      VALUES (
        decode(${DECODER_UID}, 'hex'), 1, decode(${WALLET}, 'hex'), 30, ${AT},
        decode(${TOKEN}, 'hex'), decode(${TOKEN}, 'hex'), 100, 100, 'ophis', false)`;
    await sql`
      INSERT INTO defillama_fills (
        chain_id, block_number, log_index, trade_uid, transaction_hash, user_address,
        settlement_timestamp, sell_token, sell_amount, buy_token, buy_amount,
        volume_fee_bps, assessed_fee_bps, fee_verified, value_usd, priced_at)
      VALUES (
        1, 30, 1, decode(${DECODER_UID}, 'hex'), decode(${'77'.repeat(32)}, 'hex'),
        decode(${WALLET}, 'hex'), ${AT}, decode(${TOKEN}, 'hex'), 100,
        decode(${TOKEN}, 'hex'), 100, 1, 1, true, 10, ${AT})`;

    expect(await isDefiLlamaBackfillComplete()).toBe(false);
    await sql`
      UPDATE trades SET defillama_expected_fill_count = 1, defillama_repair_checked_at = now()
      WHERE trade_uid = decode(${DECODER_UID}, 'hex')`;
    expect(await isDefiLlamaBackfillComplete()).toBe(true);
  });

  it('serves a proved chain while Unichain remains incomplete, without opening global reporting', async () => {
    await sql`UPDATE defillama_reporting_state SET backfill_started_at = now(), arc_reconciled_through_block = NULL`;
    await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${WALLET}, 'hex')) ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO defillama_backfill_wallets (wallet) VALUES (decode(${WALLET}, 'hex'))`;
    await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
      SELECT wallet, 1, now(), now() FROM tracked_wallets`;
    await sql`INSERT INTO trades (
      trade_uid, chain_id, wallet, block_number, block_timestamp,
      sell_token, buy_token, sell_amount, buy_amount, app_code, fee_verified)
      VALUES (decode(${'88'.repeat(56)}, 'hex'), 130, decode(${WALLET}, 'hex'), 40, ${AT},
      decode(${TOKEN}, 'hex'), decode(${TOKEN}, 'hex'), 100, 100, 'ophis', true)`;
    await sql`INSERT INTO defillama_fills (
      chain_id, block_number, log_index, trade_uid, transaction_hash, user_address,
      settlement_timestamp, sell_token, sell_amount, fee_verified, value_usd)
      VALUES (130, 40, 1, decode(${'88'.repeat(56)}, 'hex'), decode(${TX}, 'hex'),
      decode(${WALLET}, 'hex'), ${AT}, decode(${TOKEN}, 'hex'), 100, true, 30)`;
    await sql`UPDATE trades SET value_usd = 10 WHERE chain_id = 1`;

    expect(await isDefiLlamaBackfillComplete([1])).toBe(true);
    expect(await isDefiLlamaBackfillComplete([130])).toBe(false);
    expect(await isDefiLlamaBackfillComplete([5042])).toBe(false);
    expect(await isDefiLlamaBackfillComplete()).toBe(false);

    const { buildApiServer } = await import('../src/api.js');
    const app = await buildApiServer();
    try {
      const response = await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ chainIds: [1], totals: { volumeUsd: 20, trades: 2, users: 1 } });
      expect(response.json().chains.map((c: { chainId: number }) => c.chainId)).toEqual([1]);
      // A price gap on another UTC date cannot change this day's inputs.
      const daily = (date: string) => app.inject({ url: `/defillama?date=${date}&chainIds=1` });
      await sql`INSERT INTO defillama_fills (chain_id,block_number,log_index,trade_uid,transaction_hash,user_address,
        settlement_timestamp,sell_token,sell_amount,fee_verified,assessed_fee_bps)
        VALUES (1,91,1,decode(${DECODER_UID},'hex'),decode(${TX},'hex'),decode(${WALLET},'hex'),
          '2026-08-19T23:59:59Z',decode(${TOKEN},'hex'),100,true,1)`;
      expect((await daily('2026-08-20')).statusCode).toBe(503); // fill count mismatch
      await sql`UPDATE trades SET defillama_expected_fill_count=2 WHERE trade_uid=decode(${DECODER_UID},'hex')`;
      expect((await daily('2026-08-19')).statusCode).toBe(503);
      expect((await daily('2026-08-20')).json().totals).toEqual(response.json().totals);
      expect(await isDefiLlamaBackfillComplete([1])).toBe(false);
      await sql`UPDATE trades SET value_usd=NULL WHERE trade_uid=decode(${DECODER_UID},'hex')`;
      expect((await daily('2026-08-20')).statusCode).toBe(503); // the order also settled on the 20th
      expect((await daily('2026-08-21')).statusCode).toBe(200); // neither fill belongs to the 21st
      await sql`UPDATE trades SET value_usd=10 WHERE trade_uid=decode(${DECODER_UID},'hex')`;
      await sql`DELETE FROM defillama_fills WHERE chain_id=1 AND block_number=91`;
      await sql`UPDATE trades SET defillama_expected_fill_count=1 WHERE trade_uid=decode(${DECODER_UID},'hex')`;
      await sql`INSERT INTO unresolved_app_data (chain_id,trade_uid,block_number,log_index)
        VALUES (1,decode(${'aa'.repeat(56)},'hex'),92,1)`;
      expect((await daily('2026-08-20')).statusCode).toBe(503);
      await sql`UPDATE unresolved_app_data SET single_fill_at='2026-08-21T00:00:00Z' WHERE chain_id=1`;
      expect((await daily('2026-08-21')).statusCode).toBe(503);
      expect((await daily('2026-08-20')).json().totals).toEqual(response.json().totals);
      expect(await isDefiLlamaBackfillComplete([1])).toBe(false);
      await sql`DELETE FROM unresolved_app_data WHERE chain_id=1`;
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=130' })).statusCode).toBe(503);
      expect((await app.inject({ url: '/defillama?date=2026-08-20' })).statusCode).toBe(503);
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=56' })).statusCode).toBe(503);
      const future = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
      expect((await app.inject({ url: `/defillama?date=${future}&chainIds=1` })).statusCode).toBe(503);
      await sql`DELETE FROM defillama_backfill_wallets`;
      await sql`UPDATE wallet_chain_fetches SET covered_through = NULL WHERE chain_id = 1`;
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1' })).statusCode).toBe(503);
      await sql`UPDATE wallet_chain_fetches SET covered_through = '2026-08-20T23:59:59Z' WHERE chain_id = 1`;
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1' })).statusCode).toBe(503);
      await sql`UPDATE wallet_chain_fetches SET covered_through = '2026-08-21T00:00:00Z' WHERE chain_id = 1`;
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1' })).statusCode).toBe(200);
      await sql`INSERT INTO defillama_backfill_wallets (wallet) VALUES (decode(${WALLET}, 'hex'))`;
      await sql`UPDATE wallet_chain_fetches SET last_success_at = now() - interval '27 hours' WHERE chain_id = 1`;
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1' })).statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });

  it('requires post-backfill success for each queued wallet on the requested chain', async () => {
    await sql`UPDATE wallet_chain_fetches SET covered_through = now() - interval '27 hours' WHERE chain_id = 1`;
    expect(await isDefiLlamaBackfillComplete([1])).toBe(false);
    await sql`UPDATE wallet_chain_fetches SET last_success_at = now(), failed = true WHERE chain_id = 1`;
    expect(await isDefiLlamaBackfillComplete([1])).toBe(false);
    await sql`UPDATE wallet_chain_fetches SET failed = false, last_success_at = NULL WHERE chain_id = 1`;
    expect(await isDefiLlamaBackfillComplete([1])).toBe(false);
    await sql`UPDATE wallet_chain_fetches SET last_success_at = now(), covered_through = now() WHERE chain_id = 1`;
    expect(await isDefiLlamaBackfillComplete([1])).toBe(true);
    await sql`UPDATE defillama_fills SET assessed_fee_bps = NULL WHERE chain_id = 1 AND block_number = 10`;
    expect(await isDefiLlamaBackfillComplete([1])).toBe(false);
    await sql`UPDATE defillama_fills SET assessed_fee_bps = 1 WHERE chain_id = 1 AND block_number = 10`;
    await sql`UPDATE trades SET defillama_expected_fill_count = 2 WHERE chain_id = 1 AND block_number = 10`;
    expect(await isDefiLlamaBackfillComplete([1])).toBe(false);
    await sql`UPDATE trades SET defillama_expected_fill_count = 1 WHERE chain_id = 1 AND block_number = 10`;
    const { completeDefiLlamaBackfillIfReady } = await import('../src/defillamaBackfill.js');
    expect(await completeDefiLlamaBackfillIfReady()).toBe(false);
    const [state] = await sql`SELECT completed_at FROM defillama_reporting_state`;
    expect(state.completed_at).toBeNull();
    expect((await sql`SELECT count(*)::int AS n FROM defillama_backfill_wallets`)[0].n).toBe(1);
  });

  it('deduplicates users over the explicit reporting set and requires every selected chain', async () => {
    const otherUid = '99'.repeat(56);
    await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
      SELECT wallet, 56, now(), now() FROM tracked_wallets`;
    await sql`INSERT INTO trades (
      trade_uid, chain_id, wallet, block_number, block_timestamp,
      sell_token, buy_token, sell_amount, buy_amount, app_code, fee_verified, value_usd, defillama_expected_fill_count)
      VALUES (decode(${otherUid}, 'hex'), 56, decode(${WALLET}, 'hex'), 50, ${AT},
      decode(${TOKEN}, 'hex'), decode(${TOKEN}, 'hex'), 100, 100, 'ophis', true, 30, 1)`;
    await sql`INSERT INTO defillama_fills (
      chain_id, block_number, log_index, trade_uid, transaction_hash, user_address, settlement_timestamp,
      sell_token, sell_amount, buy_token, buy_amount, fee_verified, assessed_fee_bps, value_usd)
      VALUES (56, 50, 1, decode(${otherUid}, 'hex'), decode(${'aa'.repeat(32)}, 'hex'), decode(${WALLET}, 'hex'), ${AT},
      decode(${TOKEN}, 'hex'), 100, decode(${TOKEN}, 'hex'), 100, true, 1, 30)`;
    expect(await isDefiLlamaBackfillComplete([1, 56])).toBe(true);
    expect(await isDefiLlamaBackfillComplete([1, 130])).toBe(false);
    const { buildApiServer } = await import('../src/api.js');
    const app = await buildApiServer();
    try {
      const response = await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1,56' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ chainIds: [1, 56], totals: { volumeUsd: 50, trades: 3, users: 1 } });
      expect(response.json().chains.map((c: { chainId: number }) => c.chainId)).toEqual([1, 56]);
      const solanaDay = () => app.inject({ url: '/defillama?date=2026-08-20&chainIds=-1' });
      expect((await solanaDay()).statusCode).toBe(503);
      await sql`UPDATE solana_fill_sync SET covered_block_timestamp = '2026-08-21T00:00:00Z', checked_at = now()`;
      expect((await solanaDay()).json()).toMatchObject({ chainIds: [-1], chains: [], totals: { trades: 0, feesUsd: 0 } });
      await sql`INSERT INTO solana_settled_fills (tx_signature,instruction_index,order_uid,slot,block_timestamp,wallet,
        sell_mint,buy_mint,sell_atoms,buy_atoms,value_usd,protocol_fee_usd)
        SELECT decode(repeat('01',64),'hex'),i,decode(repeat('02',32),'hex'),123,${AT},
          decode(repeat('03',32),'hex'),decode(repeat('04',32),'hex'),decode(repeat('05',32),'hex'),1,1,7,0.02
        FROM generate_series(0,1) i`;
      const mixed = await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1,56,-1' });
      expect(mixed.json()).toMatchObject({ totals: { volumeUsd: 64, trades: 5, users: 2 },
        chains: expect.arrayContaining([{ chainId: -1, volumeUsd: 14, feesUsd: 0.04, revenueUsd: 0.04,
          supplySideRevenueUsd: 0, trades: 2, transactions: 1, users: 1 }]) });
      await sql`UPDATE solana_settled_fills SET protocol_fee_usd = NULL WHERE instruction_index = 1`;
      expect((await solanaDay()).json()).toMatchObject({ totals: { volumeUsd: 14, feesUsd: null, revenueUsd: null, users: 1 } });
      await sql`UPDATE solana_settled_fills SET value_usd = NULL WHERE instruction_index = 1`;
      expect((await solanaDay()).statusCode).toBe(503);
      await sql`DELETE FROM solana_settled_fills`;
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1,130' })).statusCode).toBe(503);
      await sql`UPDATE wallet_chain_fetches SET covered_through = NULL WHERE chain_id = 56`;
      expect((await app.inject({ url: '/defillama?date=2026-08-20&chainIds=1,56' })).statusCode).toBe(503);
    } finally { await app.close(); }
  });
  it('completes the active backfill independently of unverified archived fills', async () => {
    await sql`UPDATE defillama_reporting_state SET arc_reconciled_through_block = 23345455`;
    await sql`DELETE FROM defillama_backfill_wallets`;
    const { completeDefiLlamaBackfillIfReady } = await import('../src/defillamaBackfill.js');
    expect(await completeDefiLlamaBackfillIfReady()).toBe(true);
    expect(await isDefiLlamaBackfillComplete([130])).toBe(false);
    expect(await isDefiLlamaBackfillComplete()).toBe(false);
  });

  it('serves a verified retired chain only through its archived coverage date', async () => {
    await sql`UPDATE defillama_fills SET assessed_fee_bps = 1 WHERE chain_id = 130`;
    await sql`UPDATE trades SET defillama_expected_fill_count = 1, value_usd = 30 WHERE chain_id = 130`;
    await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
      SELECT wallet, 130, '2026-08-22', '2026-08-22' FROM tracked_wallets`;
    await sql`INSERT INTO chain_source_fetches (source, chain_id, last_success_at, covered_through)
      VALUES ('ethflow', 130, '2026-08-22', '2026-08-22')`;
    const app = await (await import('../src/api.js')).buildApiServer();
    try {
      expect((await app.inject({ url: '/defillama?date=2026-08-21&chainIds=130' })).statusCode).toBe(200);
      expect((await app.inject({ url: '/defillama?date=2026-08-22&chainIds=130' })).statusCode).toBe(503);
    } finally { await app.close(); }
  });

  it('keeps verified closed days available across enrollment and new orders, and rejects changed or unproved data', async () => {
    const scope = [137, 8453];
    const date = '2026-08-20';
    for (const id of scope) {
      await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
        SELECT wallet, ${id}, now(), now() FROM tracked_wallets`;
      await sql`INSERT INTO defillama_fills (chain_id, block_number, log_index, trade_uid, transaction_hash,
        user_address, settlement_timestamp, sell_token, sell_amount, fee_verified, assessed_fee_bps, value_usd)
        VALUES (${id}, 42, 0, decode(${UID}, 'hex'), decode(${TX}, 'hex'), decode(${WALLET}, 'hex'),
          ${AT}, decode(${TOKEN}, 'hex'), 10, true, 1, 25)`;
    }
    await sql`INSERT INTO chain_scan_coverage (chain_id, covered_through)
      SELECT unnest(${scope}::int[]), now() - interval '1 minute'`;
    const { publishVerifiedDefiLlamaDays } = await import('../src/defillamaBackfill.js');
    await publishVerifiedDefiLlamaDays();
    expect(await sql`SELECT chain_id FROM defillama_verified_days WHERE chain_id = ANY(${scope})`).toHaveLength(2);
    await sql`INSERT INTO tracked_wallets (wallet) VALUES (decode(${'ab'.repeat(20)}, 'hex'))`;
    const app = await (await import('../src/api.js')).buildApiServer();
    const request = (day = date, ids = '137,8453') => app.inject({ url: `/defillama?date=${day}&chainIds=${ids}` });
    try {
      const verified = await request();
      expect(verified.headers['cache-control']).toBe('no-store');
      expect(verified.json()).toMatchObject({ verifiedThrough: expect.any(String),
        totals: { users: 1, transactions: 2, trades: 2, volumeUsd: 50, feesUsd: 0.005 } });
      // Only chain 137 needs the snapshot. Chain 8453 must cover the new wallet itself.
      await sql`UPDATE defillama_verified_days SET covered_through = now() - interval '27 hours' WHERE chain_id = 8453`;
      expect((await request()).statusCode).toBe(503);
      await sql`INSERT INTO wallet_chain_fetches (wallet, chain_id, last_success_at, covered_through)
        VALUES (decode(${'ab'.repeat(20)}, 'hex'), 8453, now(), now())`;
      const mixed = await request();
      expect(mixed.headers['cache-control']).toBe('no-store');
      expect(mixed.json()).toMatchObject({ verifiedThrough: expect.any(String), totals: verified.json().totals });
      await sql`UPDATE wallet_chain_fetches SET failed = true WHERE chain_id = 8453`;
      expect((await request()).statusCode).toBe(503);
      await sql`UPDATE wallet_chain_fetches SET failed = false WHERE chain_id = 8453`;
      await sql`UPDATE defillama_fills SET value_usd = NULL WHERE chain_id = 8453`;
      expect((await request()).statusCode).toBe(503);
      await sql`UPDATE defillama_fills SET value_usd = 25 WHERE chain_id = 8453`;
      await sql`DELETE FROM wallet_chain_fetches WHERE chain_id = 8453 AND wallet = decode(${'ab'.repeat(20)}, 'hex')`;
      await sql`UPDATE defillama_verified_days v SET covered_through = c.covered_through
        FROM chain_scan_coverage c WHERE c.chain_id = v.chain_id AND v.chain_id = 8453`;
      const lagged = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
      await sql`UPDATE wallet_chain_fetches SET covered_through = ${lagged} WHERE chain_id = 137`;
      expect((await request()).json().verifiedThrough).toBe(lagged);
      await sql`UPDATE wallet_chain_fetches SET covered_through = now() - interval '27 hours' WHERE chain_id = 137`;
      expect((await request()).statusCode).toBe(503);
      await sql`UPDATE wallet_chain_fetches SET covered_through = now() WHERE chain_id = 137`;
      await sql`INSERT INTO trades (trade_uid, chain_id, wallet, block_number, block_timestamp, sell_token, buy_token,
        sell_amount, buy_amount, app_code, fee_verified, value_usd)
        VALUES (decode(${'f1'.repeat(56)}, 'hex'), 137, decode(${WALLET}, 'hex'), 99, now(), decode(${TOKEN}, 'hex'),
          decode(${TOKEN}, 'hex'), 1, 1, 'ophis', true, NULL)`;
      expect((await request()).statusCode).toBe(200);
      expect((await request('2026-08-19')).json()).toMatchObject({ totals: { trades: 0, volumeUsd: 0 } });
      expect((await request('2099-01-01')).statusCode).toBe(503);
      expect((await request(date, '137,56')).statusCode).toBe(503);
      await sql`UPDATE trades SET block_timestamp = ${AT} WHERE chain_id = 137`;
      expect((await request()).statusCode).toBe(503);
      await sql`UPDATE trades SET block_timestamp = now() WHERE chain_id = 137`;
      await sql`UPDATE defillama_fills SET value_usd = 26 WHERE chain_id = 137`;
      expect((await request()).statusCode).toBe(503);
      expect((await request(date, '8453')).statusCode).toBe(200);
      await sql`INSERT INTO unresolved_app_data (chain_id, trade_uid, block_number, log_index)
        VALUES (8453, decode(${DECODER_UID}, 'hex'), 7, 1)`;
      expect((await request(date, '8453')).statusCode).toBe(503);
      await sql`UPDATE unresolved_app_data SET single_fill_at = '2026-08-19T23:59:59Z' WHERE chain_id = 8453`;
      expect((await request(date, '8453')).json().verifiedThrough).toBeTruthy();
      expect((await request('2026-08-19', '8453')).statusCode).toBe(503);
      await sql`INSERT INTO defillama_fills (chain_id, block_number, log_index, trade_uid, transaction_hash,
        user_address, settlement_timestamp, sell_token, sell_amount, fee_verified, assessed_fee_bps)
        VALUES (8453, 43, 0, decode(${UID}, 'hex'), decode(${TX}, 'hex'), decode(${WALLET}, 'hex'),
          '2026-08-18T23:59:59Z', decode(${TOKEN}, 'hex'), 10, true, 1)`;
      expect((await request(date, '8453')).json().verifiedThrough).toBeTruthy();
      expect((await request('2026-08-18', '8453')).statusCode).toBe(503);
      await sql`DELETE FROM defillama_fills WHERE chain_id = 8453 AND block_number = 43`;
      await sql`DELETE FROM unresolved_app_data WHERE chain_id = 8453`;
      expect((await request(date, '8453')).statusCode).toBe(200);
      await sql`UPDATE wallet_chain_fetches SET failed = true WHERE chain_id = 8453`;
      expect((await request(date, '8453')).statusCode).toBe(503);
      await sql`UPDATE wallet_chain_fetches SET failed = false WHERE chain_id = 8453`;
      await sql`UPDATE defillama_verified_days SET covered_through = now() - interval '27 hours' WHERE chain_id = 8453`;
      expect((await request(date, '8453')).statusCode).toBe(503);
      await sql`TRUNCATE chain_scan_coverage CASCADE`;
      expect(await sql`SELECT chain_id FROM defillama_verified_days`).toHaveLength(0);
    } finally { await app.close(); }
  });

});
