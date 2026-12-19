/**
 * On-chain settle() decoder: a SUPPLEMENTAL trade source that discovers Ophis
 * settlements straight from the chain (allowlist-free getLogs on the immutable
 * GPv2Settlement Trade event), instead of the owner-scoped CoW orderbook API.
 *
 * Why it exists: the API fetcher finds trades by `owner` of TRACKED wallets only
 * (CoW lists a tracked wallet's own eth-flow orders under their on-chain sender),
 * so it MISSES every untracked trader, including native-ETH (eth-flow, owner = a
 * router contract) and contract-owner / EIP-1271 orders on hosted chains. The
 * decoder sees every settlement and recovers each trade's
 * appData hash from settle() calldata, then attributes it through the SAME
 * `attributeOrder` money-path the API fetcher uses, so guards are identical.
 *
 * Idempotent by construction: rows key on the Trade event's `orderUid` (byte-
 * identical to the API path's trade_uid PK), and upsert only backfills a NULL fee.
 * Safe to run alongside the API fetcher. Scoped per chain via SETTLE_DECODER_CHAINS
 * (default OFF). Base (8453) first; the API fetcher keeps running on all chains.
 */
import { decodeFunctionData, type PublicClient } from 'viem';
import { setTimeout as sleep } from 'node:timers/promises';
import { TRADE_EVENT, SETTLE_FN, settlementAddressFor } from './settleAbi.js';
import { getRpcClient } from '../rpc/client.js';
import { orderbookBase, getOrder } from './client.js';
import { ARC_CHAIN_ID } from '../affiliate/rates.js';
import { RETIRED_CHAIN_IDS } from '../stats-page.js';
import { resolveAppData } from './appDataResolver.js';
import { attributeOrder, DECODER_ETHFLOW_OWNERS, type PendingTrade, type PendingDefiLlamaFill } from '../fetcher.js';
import { logger } from '../logger.js';

const log = logger.child({ module: 'settle-decoder' });

// Minimal postgres-js tagged-template shape for the cursor reads/writes.
type SqlTag = <T = Record<string, unknown>>(strings: TemplateStringsArray, ...args: unknown[]) => Promise<T[]>;

export interface SettleDecoderDeps {
  sql: SqlTag;
  upsertTrades: (rows: PendingTrade[]) => Promise<number>;
  reportProgress?: (chainId: number, complete: boolean, coveredThrough?: Date) => Promise<void>;
  /**
   * Optional settlement-fill persistence (defillama_fills). The decoder is the
   * ONLY source that sees UNTRACKED wallets' hosted-chain native-ETH (shared
   * eth-flow) fills: the owner-scoped API fetch lists a tracked wallet's own ones
   * under their on-chain sender, and cannot enumerate the shared router's entire
   * CoW traffic for anyone else. Persisting each Trade event here
   * preserves the per-fill data (block, logIndex, per-fill amounts, settlement
   * time) that cannot be reconstructed later without a chain re-scan. Fee fields
   * mirror the trade row's post-gate values, so in DISCOVERY mode the fills are
   * fee_verified=false and computeDefiLlamaDay EXCLUDES them, the same ToB-B1
   * posture as the trade rows: nothing is publicly reported from decoder fees
   * until on-chain fee verification lands, but the data is ready to upgrade.
   */
  appendDefillamaFills?: (fills: PendingDefiLlamaFill[]) => Promise<void>;
}

// Decoded GPv2Settlement Trade event log (args fully decoded since `event` is passed).
interface TradeLog {
  args: {
    owner: `0x${string}`;
    sellToken: `0x${string}`;
    buyToken: `0x${string}`;
    sellAmount: bigint;
    buyAmount: bigint;
    feeAmount: bigint;
    orderUid: `0x${string}`;
  };
  transactionHash: `0x${string}`;
  blockNumber: bigint;
  logIndex: number;
}

// The GPv2Trade.Data fields the decoder needs from settle() calldata.
interface CalldataTrade {
  sellTokenIndex: bigint;
  buyTokenIndex: bigint;
  receiver: `0x${string}`;
  appData: `0x${string}`;
}

const CONFIRMATIONS = BigInt(process.env.SETTLE_CONFIRMATIONS ?? 8);
const DEFAULT_WINDOW = BigInt(process.env.SETTLE_SCAN_WINDOW ?? 2000);

/**
 * MONEY-PATH SAFETY GATE (ToB B1/F2 + Codex 2026-06-25 money-path pass). The decoder
 * derives a trade's rebate `volume_fee_bps` from appData the trader fully controls
 * (content-addressed: the re-hash guard proves the doc matches the on-chain hash, but
 * the trader chose both), and it removes the API fetcher's owner-allowlist containment
 * — so a self-built "ophis"-tagged order could try to claim a fee it never paid.
 *
 * WHAT THIS GATE NOW RELIES ON (be honest — this is NOT a per-trade on-chain
 * fee-delta verification): CoW's Settlement contract ENFORCES the appData
 * `partnerFee` on-chain at settlement (empirically proven 2026-06-21: a live Gnosis
 * eth-flow trade retained exactly the 1 bp volume fee to the Ophis Safe), and CoW
 * auto-pays the recipient Safe. So an enforced flat-VOLUME fee cannot be forged.
 * The Codex 2026-06-25 pass closed the remaining gaps the volume-fee proof does NOT
 * cover: surplus/PriceImprovement decoder rows now credit 0 (not retail; they can't
 * be on-chain-verified by this volume indexer), partial fills use CoW's order total
 * (no undercount), and transient RPC failures abort the window (no silent skip).
 *
 * Still NOT done (why the flag stays false): a per-trade read of the actual ERC-20
 * fee delta the Settlement retained, as defence-in-depth against any path the
 * flat-volume enforcement argument does not cover. Flip to true ONLY in the PR that
 * either lands that per-trade fee-delta read OR records an explicit decision to rely
 * on CoW's on-chain fee-enforcement guarantee — with a fresh Codex money-path review.
 * See ~/ophis-bd/roadmap/DECODER-BUILD-SPEC.md and the ToB report.
 * Exported so a tripwire test fails if it is flipped without the matching review.
 */
export const FEE_VERIFICATION_IMPLEMENTED: boolean = false;

/**
 * DISCOVERY-ONLY mode (decoupled from FEE_VERIFICATION_IMPLEMENTED). When on, the
 * decoder CATALOGS the trades it finds (volume_fee_bps forced to 0, fee_verified
 * false) so they show in the public /stats counters and get picked up by the API
 * fetcher once their wallet is tracked — but credits NO rebate. Because a forced-0
 * row is excluded from every money path (the wallets matview, accrual > 0,
 * computeAffiliate > 0), discovery carries no fee-forgery surface and does NOT need
 * the on-chain fee verification the FEE-CREDITING path (FEE_VERIFICATION_IMPLEMENTED)
 * still requires.
 */
export function isDiscoveryOnly(): boolean {
  return process.env.SETTLE_DECODER_DISCOVERY_ONLY === 'true';
}

/** Chains the decoder runs on. Empty (the default) = OFF. */
export function settleDecoderChains(): number[] {
  return (process.env.SETTLE_DECODER_CHAINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0 && !RETIRED_CHAIN_IDS.includes(n));
}

/** Provider-advertised maximum block span, when the error exposes one. */
export function advertisedLogRangeLimit(err: unknown): bigint | null {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const match = msg.match(/limited to (?:a |an )?([\d,]+) (?:block )?range/);
  if (!match) return null;
  const limit = BigInt(match[1]!.replaceAll(',', ''));
  return limit > 0n ? limit : null;
}

export function isStrongRateLimitError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    message.includes('rate limit') ||
    message.includes('requests per second') ||
    message.includes('too many requests') ||
    message.includes('429')
  );
}

/** A provider "block range too large / too many results" error -> shrink + retry. */
export function isRangeError(err: unknown): boolean {
  if (isStrongRateLimitError(err)) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('-32602') ||
    msg.includes('-32614') ||
    msg.includes('block range') ||
    msg.includes('range too large') ||
    advertisedLogRangeLimit(err) !== null ||
    msg.includes('10000 results') ||
    msg.includes('query returned more than') ||
    msg.includes('response size') ||
    msg.includes('limit exceeded')
  );
}

async function readCursor(chainId: number, sql: SqlTag): Promise<bigint | null> {
  const rows = await sql<{ last_block: string }>`
    SELECT last_block FROM settle_scan_cursor WHERE chain_id = ${chainId}
  `;
  const row = rows[0];
  if (!row) return null;
  return BigInt(row.last_block as unknown as string);
}

async function writeCursor(chainId: number, block: bigint, sql: SqlTag): Promise<void> {
  await sql`
    INSERT INTO settle_scan_cursor (chain_id, last_block, updated_at)
    VALUES (${chainId}, ${block.toString()}, now())
    ON CONFLICT (chain_id) DO UPDATE SET last_block = EXCLUDED.last_block, updated_at = now()
  `;
}

/** The order's CoW-recorded executed totals (across ALL fills, surplus-inclusive). */
export interface OrderTotals {
  executedSell: bigint;
  executedBuy: bigint;
}

/**
 * Default order-total reader: CoW's executed amounts for an order UID. Used to
 * count a partially-fillable order's FULL settled volume (not just the one fill the
 * current Trade event carries), matching the API fetcher's order-total semantics so
 * the two sources stay idempotent on the shared `orderUid` PK. Returns null if CoW
 * has no executed amounts yet (caller keeps the per-fill event amount as a floor).
 */
async function defaultGetOrderTotals(chainId: number, uid: `0x${string}`): Promise<OrderTotals | null> {
  const order = await getOrder(chainId, uid);
  const sell = order.executedSellAmount;
  const buy = order.executedBuyAmount;
  if (sell == null || buy == null) return null;
  return { executedSell: BigInt(sell), executedBuy: BigInt(buy) };
}

/**
 * Decode every Trade event in one block window into attributed PendingTrade rows.
 * THROWS on any TRANSIENT RPC failure (settlement-tx fetch, app-data resolve, order
 * fetch, block fetch) so the caller does NOT advance the cursor over a window it
 * could not fully resolve (re-scanned next run, idempotent). Only a genuinely
 * undecodable settle() (a wrapper/router tx) is skipped, never an RPC error.
 * `getOrderTotals` is injectable for tests; it defaults to a CoW getOrder read.
 */
export async function decodeWindow(
  chainId: number,
  client: PublicClient,
  logs: TradeLog[],
  getOrderTotals: (chainId: number, uid: `0x${string}`) => Promise<OrderTotals | null> = defaultGetOrderTotals,
  discoveryOnly = false,
  fillSink?: PendingDefiLlamaFill[],
): Promise<PendingTrade[]> {
  // Per-fill reporting rows paired with their trade so the fee fields can mirror
  // the trade's FINAL values (the surplus->0 in-loop downgrade and the
  // discovery-mode downgrade below both mutate the trade after attribution).
  const fillPairs: {
    fill: Omit<PendingDefiLlamaFill, 'volumeFeeBps' | 'assessedFeeBps' | 'feeVerified'>;
    trade: PendingTrade;
  }[] = [];
  const rows: PendingTrade[] = [];
  const byTx = new Map<`0x${string}`, TradeLog[]>();
  for (const l of logs) {
    const arr = byTx.get(l.transactionHash) ?? [];
    arr.push(l);
    byTx.set(l.transactionHash, arr);
  }
  const blockTs = new Map<bigint, Date>();

  for (const [txHash, txLogs] of byTx) {
    // Fetch the settlement tx SEPARATELY from decoding it: a TRANSIENT RPC failure
    // here must ABORT the window (cursor not advanced -> re-scanned), NOT be swallowed
    // as a permanent skip the way an undecodable-settle() legitimately is.
    let tx: Awaited<ReturnType<PublicClient['getTransaction']>>;
    try {
      tx = await client.getTransaction({ hash: txHash });
    } catch (err) {
      log.warn({ chainId, txHash }, 'settle-decoder: getTransaction failed; aborting window (cursor not advanced)');
      throw err;
    }
    let tokens: readonly `0x${string}`[];
    let trades: readonly CalldataTrade[];
    try {
      const decoded = decodeFunctionData({ abi: [SETTLE_FN], data: tx.input });
      if (decoded.functionName !== 'settle') continue;
      const args = decoded.args as unknown as [readonly `0x${string}`[], readonly bigint[], readonly CalldataTrade[], unknown];
      tokens = args[0];
      trades = args[2];
    } catch {
      // Not a direct settle() tx (e.g. settled via a wrapper/router): skip the whole
      // settlement. Safe (drops, never mis-attributes); coverage note.
      log.debug({ chainId, txHash }, 'settle-decoder: tx not a decodable settle(); skipping');
      continue;
    }

    // Positional join: Nth Trade log (by logIndex) <-> Nth calldata trade.
    const ordered = [...txLogs].sort((a, b) => a.logIndex - b.logIndex);
    for (let i = 0; i < ordered.length; i++) {
      const lg = ordered[i];
      const ct = trades[i];
      if (!lg || !ct) continue; // more Trade logs than calldata trades (unexpected) -> drop, never guess
      const ev = lg.args;

      // ALIGNMENT GUARD: token-index cross-check validates the positional join.
      const sellTok = tokens[Number(ct.sellTokenIndex)];
      const buyTok = tokens[Number(ct.buyTokenIndex)];
      if (
        !sellTok ||
        !buyTok ||
        sellTok.toLowerCase() !== ev.sellToken.toLowerCase() ||
        buyTok.toLowerCase() !== ev.buyToken.toLowerCase()
      ) {
        log.warn({ chainId, txHash, i }, 'settle-decoder: trade alignment mismatch; dropping trade');
        continue; // drop THIS trade only
      }

      const fullAppData = await resolveAppData(chainId, ct.appData);
      if (fullAppData === null) continue; // unpinned / invalid / hash-mismatch -> drop
      let meta: unknown;
      try {
        meta = JSON.parse(fullAppData);
      } catch {
        continue;
      }

      let ts = blockTs.get(lg.blockNumber);
      if (!ts) {
        const block = await client.getBlock({ blockNumber: lg.blockNumber });
        ts = new Date(Number(block.timestamp) * 1000);
        blockTs.set(lg.blockNumber, ts);
      }

      const trade = attributeOrder(
        meta,
        {
          owner: ev.owner,
          // settle() calldata carries no onchainUser, so an eth-flow order here
          // falls back to receiver (ethFlowTrader). API-sourced rows for the same
          // uid win at insert; the receiver-only identity is a discovery-row limit.
          receiver: ct.receiver,
          sellToken: ev.sellToken,
          buyToken: ev.buyToken,
          executedSell: ev.sellAmount, // Trade event = actual settled fill (surplus-inclusive)
          executedBuy: ev.buyAmount,
          tradeUid: ev.orderUid,
          chainId,
          blockNumber: lg.blockNumber,
          blockTimestamp: ts,
        },
        DECODER_ETHFLOW_OWNERS, // recognise the shared canonical eth-flow contract too
      );
      if (!trade) continue;

      // #1 (Codex money-path 2026-06-25): the decoder is allowlist-free over
      // attacker-controlled appData. attributeOrder returns volumeFeeBps=null for a
      // surplus/PriceImprovement Ophis fee (the API path defers that to the retail
      // default via COALESCE, which is only safe behind the owner-allowlist). The
      // decoder cannot verify the actual surplus/PI fee on-chain, so an attacker could
      // tag a surplus fee to the Ophis Safe and engineer ~0 real surplus for full
      // retail weighting. Credit 0 (no creditable Ophis fee) instead of null->retail.
      if (trade.volumeFeeBps === null) trade.volumeFeeBps = 0;

      // #2 (Codex money-path 2026-06-25): the Trade event carries ONE fill's amount,
      // but a partially-fillable order settles across multiple events that all share
      // this orderUid (the trade_uid PK) and the backfill-only upsert keeps only the
      // first fill -> undercount. Use CoW's order TOTAL (across all fills) like the API
      // fetcher, so the same orderUid carries the same total from either source
      // (idempotent: no undercount, and no double-count vs the API path). A transient
      // getOrder failure aborts the window; a null/zero total keeps the per-fill floor.
      try {
        const totals = await getOrderTotals(chainId, ev.orderUid);
        if (totals && totals.executedSell > 0n) {
          trade.sellAmount = totals.executedSell;
          trade.buyAmount = totals.executedBuy;
        }
      } catch (err) {
        log.warn({ chainId, uid: ev.orderUid }, 'settle-decoder: getOrder failed; aborting window (cursor not advanced)');
        throw err;
      }

      rows.push(trade);
      if (fillSink) {
        // Structural fill data from the EVENT (per-fill amounts, NOT the order
        // totals the trade row was just upgraded to; partial fills settling on
        // different days must keep their own daily volume). Fee fields attach at
        // return time from the trade's final values.
        fillPairs.push({
          fill: {
            chainId,
            blockNumber: lg.blockNumber,
            logIndex: lg.logIndex,
            tradeUid: ev.orderUid as `0x${string}`,
            transactionHash: txHash,
            userAddress: trade.wallet,
            userSource: trade.walletSource ?? null,
            settlementTimestamp: ts,
            sellToken: ev.sellToken,
            sellAmount: ev.sellAmount,
            buyToken: ev.buyToken,
            buyAmount: ev.buyAmount,
          },
          trade,
        });
      }
    }
  }
  if (discoveryOnly) {
    // Catalog-only (DISCOVERY mode): never credit a decoder-derived fee. Force every
    // row to a provisional, non-creditable 0 + mark it unverified, so it appears in
    // /stats but is excluded from every money path (matview, accrual), and the API
    // fetcher can later replace it with the owner-allowlist-confirmed fee (fetcher.ts
    // upsert arm 2).
    for (const r of rows) {
      r.volumeFeeBps = 0;
      r.feeVerified = false;
    }
  }
  if (fillSink) {
    for (const { fill, trade } of fillPairs) {
      fillSink.push({
        ...fill,
        volumeFeeBps: trade.volumeFeeBps,
        assessedFeeBps: null,
        feeVerified: trade.feeVerified,
      });
    }
  }
  return rows;
}

async function scanChain(chainId: number, deps: SettleDecoderDeps, discoveryOnly: boolean): Promise<{ inserted: number; complete: boolean; coveredThrough?: Date }> {
  // Misconfiguration guard: the resolver needs a CoW app_data endpoint for this
  // chain. A chain not served by the CoW API (a paused / sovereign-only chain) would
  // otherwise throw on every trade every run; skip it with one clear message.
  try {
    orderbookBase(chainId);
  } catch {
    log.error({ chainId }, 'settle-decoder: chain not served by the CoW app_data API; check SETTLE_DECODER_CHAINS');
    return { inserted: 0, complete: false };
  }

  const client = getRpcClient(chainId);
  // The GPv2Settlement to scan: the sovereign Ophis deployment on OP/Unichain, else
  // the canonical shared address. A hardcoded canonical address scanned the WRONG
  // contract on the sovereign chains and found zero Ophis trades there.
  const settlement = settlementAddressFor(chainId);
  // Reorg safety (ToB F3): read only up to the FINALIZED head. Base is an OP-stack L2
  // whose UNSAFE head can reorg for minutes, so a small fixed block lag (8 blocks ~16s)
  // is not enough for a money path. Finalized never reorgs, and a daily/monthly rebate
  // cron does not need the tip. Fall back to a confirmation lag only if a provider does
  // not serve the finalized tag.
  let safeHead: bigint;
  let safeHeadTimestamp: bigint | undefined;
  try {
    const finalized = await client.getBlock({ blockTag: 'finalized' });
    safeHead = finalized.number ?? 0n;
    safeHeadTimestamp = finalized.timestamp;
  } catch {
    safeHead = (await client.getBlockNumber()) - CONFIRMATIONS;
  }
  if (safeHead <= 0n) return { inserted: 0, complete: false };
  safeHeadTimestamp ??= (await client.getBlock({ blockNumber: safeHead })).timestamp;
  const coveredThrough = new Date(Number(safeHeadTimestamp) * 1_000);
  if (!Number.isFinite(coveredThrough.getTime())) throw new Error('invalid decoder coverage timestamp');

  let cursor = await readCursor(chainId, deps.sql);
  if (cursor === null) {
    const seed = process.env[`SETTLE_SCAN_START_BLOCK_${chainId}`];
    if (!seed) {
      log.warn({ chainId }, 'settle-decoder: no cursor and no SETTLE_SCAN_START_BLOCK; skipping chain');
      return { inserted: 0, complete: false };
    }
    cursor = BigInt(seed) - 1n; // so the first scanned block is exactly the seed
  }
  if (cursor >= safeHead) return { inserted: 0, complete: true, coveredThrough };

  let inserted = 0;
  // The live Arc RPC accepts 10k-block windows; the old 100-block cap could not catch up.
  const requestedWindow = chainId === ARC_CHAIN_ID ? BigInt(process.env.SETTLE_SCAN_WINDOW ?? 10_000) : DEFAULT_WINDOW;
  const maxWindow = chainId === ARC_CHAIN_ID && requestedWindow > 10_000n ? 10_000n : requestedWindow;
  let window = maxWindow;
  // shortcut: cap Arc at 3M blocks/run; increase only with RPC capacity if cursor lag grows.
  const maxWindows = chainId === ARC_CHAIN_ID ? 300 : Infinity;
  let windows = 0;
  let rateRetries = 0;
  let from = cursor + 1n;
  while (from <= safeHead && windows < maxWindows) {
    const to = from + window - 1n > safeHead ? safeHead : from + window - 1n;
    let logs: TradeLog[];
    if (chainId === ARC_CHAIN_ID) await sleep(1_000);
    try {
      logs = (await client.getLogs({
        address: settlement,
        event: TRADE_EVENT,
        fromBlock: from,
        toBlock: to,
      })) as unknown as TradeLog[];
      rateRetries = 0;
    } catch (err) {
      if (isStrongRateLimitError(err) && rateRetries < 2) {
        await sleep(2_000 * ++rateRetries);
        continue;
      }
      if (isRangeError(err) && window > 1n) {
        window >>= 1n;
        log.info({ chainId, window: window.toString() }, 'settle-decoder: window too large; halving');
        continue; // retry the SAME `from` with a smaller window
      }
      throw err; // genuine error -> abort chain (cursor not advanced -> re-scanned)
    }
    const fills: PendingDefiLlamaFill[] = [];
    const rows = await decodeWindow(chainId, client, logs, undefined, discoveryOnly, deps.appendDefillamaFills ? fills : undefined);
    if (rows.length > 0) inserted += await deps.upsertTrades(rows);
    // Persist fills BEFORE the cursor advances: a crash in between re-scans the
    // window and the (chain, block, logIndex, uid)-keyed insert is idempotent.
    if (fills.length > 0) await deps.appendDefillamaFills!(fills);
    await writeCursor(chainId, to, deps.sql); // advance ONLY after the window's rows + fills persist
    windows += 1;
    from = to + 1n;
    if (window < maxWindow) window = maxWindow; // restore within the provider's cap
  }
  return { inserted, complete: from > safeHead, coveredThrough: from > safeHead ? coveredThrough : undefined };
}

/**
 * Run the decoder for every configured chain. Called inside runFetcher's advisory
 * lock so cursor bookkeeping + upserts share one critical section. Per-chain errors
 * are logged and isolated (one bad chain never blocks the others).
 */
export async function runSettleDecoder(deps: SettleDecoderDeps): Promise<number> {
  const chains = settleDecoderChains();
  if (chains.length === 0) return 0;
  const discoveryOnly = isDiscoveryOnly();
  // Money-path safety gate. The FEE-CREDITING decoder stays HARD-DISABLED until on-chain
  // fee verification exists (FEE_VERIFICATION_IMPLEMENTED) — that path credits
  // volume_fee_bps from trader-controlled appData and would be a forgery surface (ToB
  // B1). DISCOVERY-only is allowed through: it forces volume_fee_bps=0 + fee_verified
  // false, which credits nothing (every money gate excludes 0), so it carries no
  // forgery surface. Without either flag, setting SETTLE_DECODER_CHAINS is a no-op.
  if (!FEE_VERIFICATION_IMPLEMENTED && !discoveryOnly) {
    for (const chainId of chains) await deps.reportProgress?.(chainId, false);
    log.error(
      { chains },
      'settle-decoder: HARD-DISABLED pending on-chain fee verification (ToB B1); not writing. Set SETTLE_DECODER_DISCOVERY_ONLY=true for catalog-only. See DECODER-BUILD-SPEC.md',
    );
    return 0;
  }
  if (discoveryOnly) {
    log.info({ chains }, 'settle-decoder: DISCOVERY-ONLY — cataloging trades at volume_fee_bps=0 (no rebate credit)');
  }
  let inserted = 0;
  for (const chainId of chains) {
    try {
      const { inserted: n, complete, coveredThrough } = await scanChain(chainId, deps, discoveryOnly);
      await deps.reportProgress?.(chainId, complete, coveredThrough);
      if (n > 0) log.info({ chainId, inserted: n }, 'settle-decoder: chain scan complete');
      inserted += n;
    } catch (err) {
      await deps.reportProgress?.(chainId, false);
      log.error({ err, chainId }, 'settle-decoder: chain scan failed');
    }
  }
  return inserted;
}
