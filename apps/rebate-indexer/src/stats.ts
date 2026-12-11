import { SOLANA_MAINNET_ID } from './affiliate/rates.js';
import type { ISql, Sql } from 'postgres';
import { DECODER_ETHFLOW_OWNERS } from './fetcher.js';

// eth-flow ROUTER contracts (Ophis-dedicated OP/Unichain + canonical CoW prod/barn).
// A native-ETH order settles with owner = one of these, so a router can appear in
// `trades` (the canonical 0xba3c… did, mis-stored by the owner-scoped API fetch). It is
// NOT a person and must be excluded from the public distinct-trader count — while its
// trade rows still count toward volume/trades (they are real settled Ophis volume).
const ROUTER_WALLETS: readonly string[] = Object.freeze([...DECODER_ETHFLOW_OWNERS]);

/**
 * Public cumulative stats shape for GET /stats (JSON + the styled page). Lifetime,
 * lagging-only figures — never current-cycle 30d volume or next-payout timing.
 */
export interface PublicStatsData {
  totalVolumeUsd: number;
  totalTrades: number;
  distinctTraders: number;
  chainsActive: number;
  byChain: { chainId: number; volumeUsd: number; trades: number }[];
  /** Lifetime average over PRICED trades only (AVG ignores NULL value_usd); null until
   *  the first priced trade. */
  avgTradeUsd: number | null;
}

export interface DefiLlamaChainDay {
  chainId: number;
  volumeUsd: number;
  feesUsd: number;
  revenueUsd: number;
  supplySideRevenueUsd: number;
  trades: number;
  transactions: number;
  users: number;
}

/** Protocol-wide active users. Unlike per-chain counts, wallet distinctness is
 * evaluated across the complete selected chain set and is therefore not additive. */
export async function computeDefiLlamaDayUsers(
  sql: ISql,
  date: string,
  chainIds: number[],
): Promise<number> {
  const start = `${date}T00:00:00.000Z`;
  const endDate = new Date(start);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const [row] = await sql<{ users: string }[]>`
    SELECT COUNT(DISTINCT user_address) FILTER (
      WHERE ('0x' || encode(user_address, 'hex')) <> ALL(${ROUTER_WALLETS})
    )::text AS users
    FROM defillama_fills
    WHERE chain_id = ANY(${chainIds})
      AND settlement_timestamp >= ${start}
      AND settlement_timestamp < ${endDate.toISOString()}
      AND value_usd IS NOT NULL
      AND fee_verified = true
  `;
  return Number(row?.users ?? '0');
}

/** Daily, chain-level accounting for DefiLlama from settled, USD-priced trades. */
export async function computeDefiLlamaDay(
  sql: ISql,
  date: string,
  chainIds: number[],
  sovereignChainIds: number[],
  hostedKeepBps: number,
): Promise<DefiLlamaChainDay[]> {
  const start = `${date}T00:00:00.000Z`;
  const endDate = new Date(start);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const end = endDate.toISOString();

  const rows = await sql<{
    chain_id: number;
    volume_usd: string;
    fees_usd: string;
    revenue_usd: string;
    trades: string;
    transactions: string;
    users: string;
  }[]>`
    SELECT
      chain_id,
      COALESCE(SUM(value_usd), 0)::text AS volume_usd,
      COALESCE(SUM(value_usd * COALESCE(assessed_fee_bps, volume_fee_bps) / 10000)
        FILTER (WHERE COALESCE(assessed_fee_bps, volume_fee_bps) IS NOT NULL), 0)::text AS fees_usd,
      COALESCE(SUM(
        value_usd * COALESCE(assessed_fee_bps, volume_fee_bps) / 10000
        * CASE WHEN chain_id = ANY(${sovereignChainIds}) THEN 1 ELSE ${hostedKeepBps}::numeric / 10000 END
      ) FILTER (WHERE COALESCE(assessed_fee_bps, volume_fee_bps) IS NOT NULL), 0)::text AS revenue_usd,
      COUNT(*)::text AS trades,
      COUNT(DISTINCT transaction_hash)::text AS transactions,
      COUNT(DISTINCT user_address) FILTER (
        WHERE ('0x' || encode(user_address, 'hex')) <> ALL(${ROUTER_WALLETS})
      )::text AS users
    FROM defillama_fills
    WHERE chain_id = ANY(${chainIds})
      AND settlement_timestamp >= ${start}
      AND settlement_timestamp < ${end}
      AND value_usd IS NOT NULL
      AND fee_verified = true
    GROUP BY chain_id
    ORDER BY chain_id
  `;

  return rows.map((row) => {
    const feesUsd = Number(row.fees_usd);
    const revenueUsd = Number(row.revenue_usd);
    return {
      chainId: row.chain_id,
      volumeUsd: Number(row.volume_usd),
      feesUsd,
      revenueUsd,
      supplySideRevenueUsd: feesUsd - revenueUsd,
      trades: Number(row.trades),
      transactions: Number(row.transactions),
      users: Number(row.users),
    };
  });
}

/** Solana uses finalized program fills and 32-byte wallets in a separate ledger. */
export async function computeDefiLlamaSolanaDay(sql: Sql, start: Date, end: Date) {
  const [day] = await sql<{
    volume: string; fees: string | null; trades: number; transactions: number; users: number;
  }[]>`
    SELECT coalesce(sum(value_usd), 0)::text AS volume,
      CASE WHEN count(protocol_fee_usd) = count(*) THEN coalesce(sum(protocol_fee_usd), 0)::text END AS fees,
      count(*)::int AS trades, count(DISTINCT tx_signature)::int AS transactions, count(DISTINCT wallet)::int AS users
    FROM solana_settled_fills
    WHERE block_timestamp >= ${start.toISOString()} AND block_timestamp < ${end.toISOString()}
    HAVING count(value_usd) = count(*) AND EXISTS (
      SELECT 1 FROM solana_fill_sync WHERE singleton AND covered_block_timestamp >= ${end.toISOString()}
        AND checked_at >= now() - interval '26 hours'
    )`;
  if (!day) return undefined;
  const fees = day.fees === null ? null : Number(day.fees);
  return { chainId: SOLANA_MAINNET_ID, volumeUsd: Number(day.volume), feesUsd: fees, revenueUsd: fees,
    supplySideRevenueUsd: 0, trades: day.trades, transactions: day.transactions, users: day.users };
}

/**
 * Compute the public cumulative stats from the indexed `trades` table, restricted to
 * the given production chain ids (testnet dust never inflates the figures).
 */
export async function computePublicStats(sql: Sql, chainIds: number[]): Promise<PublicStatsData> {
  const rows = await sql<{ chain_id: number | null; vol: string | null; trades: string; traders: string; chains: string; avg_trade: string | null }[]>`
    WITH public_trades AS (
      SELECT t.chain_id, t.value_usd, COALESCE(payer.wallet, t.wallet) AS trader_wallet
      FROM trades t
      -- Reward-backed aggregates can retain an old recipient. Reporting uses
      -- the unambiguous settlement payer without rewriting reward history.
      LEFT JOIN LATERAL (
        SELECT decode(min(encode(f.user_address, 'hex')), 'hex') AS wallet
        FROM defillama_fills f
        WHERE f.chain_id = t.chain_id AND f.trade_uid = t.trade_uid
          AND f.fee_verified = true
          AND f.transaction_hash IS NOT NULL
          AND octet_length(f.user_address) = 20
          AND f.user_address <> decode(repeat('00', 20), 'hex')
          AND ('0x' || encode(f.user_address, 'hex')) <> ALL(${ROUTER_WALLETS})
        HAVING count(DISTINCT f.user_address) = 1
      ) payer ON true
      WHERE t.chain_id = ANY(${chainIds})
      UNION ALL
      SELECT ${SOLANA_MAINNET_ID}::int, value_usd, wallet FROM solana_settled_fills
      WHERE ${chainIds.includes(SOLANA_MAINNET_ID)}
    )
    SELECT chain_id,
      COALESCE(SUM(value_usd), 0)::text        AS vol,
      COUNT(*)::text                           AS trades,
      -- distinct HUMANS: exclude eth-flow routers (never a person). Volume/trades
      -- above still include the router rows (real settled Ophis volume).
      COUNT(DISTINCT trader_wallet) FILTER (
        WHERE ('0x' || encode(trader_wallet, 'hex')) <> ALL(${ROUTER_WALLETS})
      )::text                                  AS traders,
      COUNT(DISTINCT chain_id)::text           AS chains,
      ROUND(AVG(value_usd)::numeric, 2)::text  AS avg_trade
    FROM public_trades
    GROUP BY GROUPING SETS ((), (chain_id))
    ORDER BY SUM(value_usd) DESC NULLS LAST, COUNT(*) DESC
  `;
  const t = rows.find(row => row.chain_id === null);
  return {
    totalVolumeUsd: Number(t?.vol ?? '0'),
    totalTrades: Number(t?.trades ?? '0'),
    distinctTraders: Number(t?.traders ?? '0'),
    chainsActive: Number(t?.chains ?? '0'),
    byChain: rows.flatMap(r => r.chain_id === null ? [] :
      [{ chainId: r.chain_id, volumeUsd: Number(r.vol ?? '0'), trades: Number(r.trades) }]),
    avgTradeUsd: t?.avg_trade != null ? Number(t.avg_trade) : null,
  };
}
