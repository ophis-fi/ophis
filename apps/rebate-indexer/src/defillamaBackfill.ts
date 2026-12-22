import type { ISql } from 'postgres';
import { sql } from './db/index.js';
import { ACTIVE_PRODUCTION_CHAIN_IDS, PRODUCTION_CHAIN_IDS, RETIRED_CHAIN_IDS } from './stats-page.js';
import { DECODER_ETHFLOW_OWNERS } from './fetcher.js';
import { readPublicDataFreshness, unresolvedOnDay, type PublicDataSource } from './freshness.js';
import { ARC_CHAIN_ID } from './affiliate/rates.js';

const ROUTER_WALLETS: readonly string[] = Object.freeze([...DECODER_ETHFLOW_OWNERS]);

async function reportingIsReady(
  requestedChainIds?: readonly number[],
  reader: ISql = sql,
  certifiedDayEnd: string | null = null,
  reportingDate?: string,
): Promise<boolean> {
  const chainIds = requestedChainIds === undefined ? [...PRODUCTION_CHAIN_IDS] : [...requestedChainIds];
  if (!chainIds.length || new Set(chainIds).size !== chainIds.length
    || chainIds.some(id => !PRODUCTION_CHAIN_IDS.includes(id))) return false;
  const [row] = await reader<{ ready: boolean }[]>`
    WITH fill_counts AS (
      SELECT chain_id, trade_uid, COUNT(*)::int AS fill_count
      FROM defillama_fills
      WHERE chain_id = ANY(${chainIds})
      GROUP BY chain_id, trade_uid
    )
    SELECT
      EXISTS (SELECT 1 FROM defillama_reporting_state
        WHERE singleton = true
          AND (${!chainIds.includes(ARC_CHAIN_ID)} OR arc_reconciled_through_block IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM unresolved_app_data u WHERE chain_id = ANY(${chainIds}) AND ${unresolvedOnDay(reader, reportingDate)})
      AND NOT EXISTS (
        SELECT 1 FROM defillama_backfill_wallets q
        WHERE ${requestedChainIds === undefined} OR EXISTS (
          SELECT 1 FROM unnest(${chainIds}::int[]) c(chain_id)
          WHERE NOT EXISTS (
            SELECT 1 FROM wallet_chain_fetches f
            WHERE f.wallet = q.wallet AND f.chain_id = c.chain_id
              AND NOT f.failed AND f.last_success_at IS NOT NULL AND f.covered_through >= (
                SELECT backfill_started_at FROM defillama_reporting_state WHERE singleton = true
              )
            )
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM retired_chain_backfills r WHERE r.chain_id = ANY(${chainIds})
          AND NOT EXISTS (SELECT 1 FROM wallet_chain_fetches f
            WHERE f.wallet = r.wallet AND f.chain_id = r.chain_id AND NOT f.failed
              AND f.last_success_at IS NOT NULL AND f.covered_through >= r.required_through)
      )
      AND NOT EXISTS (
        SELECT 1 FROM defillama_fills
        WHERE chain_id = ANY(${chainIds})
          AND (${certifiedDayEnd}::timestamptz IS NULL OR settlement_timestamp < ${certifiedDayEnd}::timestamptz)
          AND (fee_verified = false
            OR assessed_fee_bps IS NULL
            OR (value_usd IS NULL AND (${reportingDate ?? null}::date IS NULL
              OR (settlement_timestamp AT TIME ZONE 'UTC')::date = ${reportingDate ?? null}::date))
            OR transaction_hash IS NULL
            OR user_address IS NULL
            OR ('0x' || encode(user_address, 'hex')) = ANY(${ROUTER_WALLETS}))
      )
      AND NOT EXISTS (
        SELECT 1
        FROM trades t
        LEFT JOIN fill_counts f
          ON f.chain_id = t.chain_id AND f.trade_uid = t.trade_uid
        WHERE t.chain_id = ANY(${chainIds})
          AND (${certifiedDayEnd}::timestamptz IS NULL OR t.block_timestamp < ${certifiedDayEnd}::timestamptz
            OR NOT t.fee_verified OR EXISTS (
              SELECT 1 FROM defillama_fills prior WHERE prior.chain_id = t.chain_id AND prior.trade_uid = t.trade_uid
                AND prior.settlement_timestamp < ${certifiedDayEnd}::timestamptz))
          -- Decoder discoveries deliberately leave the aggregate unverified.
          -- Once even one reporting fill exists, that UID still needs an exact
          -- completeness count so a missing older partial fill cannot disappear.
          AND (t.fee_verified = true OR COALESCE(f.fill_count, 0) > 0)
          AND (
            t.defillama_expected_fill_count IS NULL
            OR t.defillama_expected_fill_count <> COALESCE(f.fill_count, 0)
          )
      ) AS ready
  `;
  return row?.ready === true;
}

/**
 * Track completion for the active fetcher. Historical reports still validate every requested chain.
 */
export async function completeDefiLlamaBackfillIfReady(): Promise<boolean> {
  const ready = await reportingIsReady(ACTIVE_PRODUCTION_CHAIN_IDS);
  await sql`
    UPDATE defillama_reporting_state
    SET completed_at = CASE
      WHEN ${ready} THEN COALESCE(completed_at, now())
      ELSE NULL
    END
    WHERE singleton = true
  `;
  return ready;
}

/** Scoped reads never change global completion or dequeue another chain's work. */
export async function isDefiLlamaBackfillComplete(chainIds?: readonly number[], reader: ISql = sql, reportingDate?: string): Promise<boolean> {
  return reportingIsReady(chainIds, reader, null, chainIds?.length ? reportingDate : undefined);
}

export function sourceCoversDay(source: PublicDataSource | undefined, dayEnd: number): source is PublicDataSource & { coveredThrough: string } {
  return !!source && (source.status === 'fresh' || source.status === 'stale')
    && !!source.lastSuccessAt && (RETIRED_CHAIN_IDS.includes(source.chainId)
      || Date.parse(source.lastSuccessAt) >= Date.now() - 26 * 60 * 60_000)
    && !!source.coveredThrough && Date.parse(source.coveredThrough) >= dayEnd;
}

/** Publish only from a completed source scan and a fully audited ledger in the same DB snapshot. */
export async function publishVerifiedDefiLlamaDays(): Promise<void> {
  await sql.begin('isolation level repeatable read', async (tx) => {
    const candidates = await tx<{ chain_id: number; covered_through: string }[]>`
      SELECT chain_id, covered_through::text FROM chain_scan_coverage c
      WHERE chain_id = ANY(${[...ACTIVE_PRODUCTION_CHAIN_IDS]})
        AND covered_through BETWEEN now() - interval '26 hours' AND now()
      ORDER BY c.covered_through DESC`;
    if (!candidates.length) return;
    const enrolledThrough = candidates[0]!.covered_through;
    const { dataSources } = await readPublicDataFreshness(tx, Date.now(), 'current-sources', { enrolledThrough });
    for (const { chain_id, covered_through } of candidates) {
      if (!sourceCoversDay(dataSources?.find(s => s.chainId === chain_id), Date.parse(covered_through))
        || !await reportingIsReady([chain_id], tx)) continue;
      await tx`INSERT INTO defillama_verified_days (chain_id, covered_through, enrolled_through, revisions)
        SELECT ${chain_id}, ${covered_through}, ${enrolledThrough}, coalesce(jsonb_object_agg(day::text, revision), '{}'::jsonb)
        FROM defillama_day_revisions WHERE chain_id = ${chain_id}
          AND day < (${covered_through}::timestamptz AT TIME ZONE 'UTC')::date
        ON CONFLICT (chain_id) DO UPDATE SET covered_through = excluded.covered_through,
          enrolled_through = excluded.enrolled_through, revisions = excluded.revisions
        WHERE defillama_verified_days.covered_through <= excluded.covered_through`;
    }
  });
}

/** A later scan can be pending while the previously certified day's exact inputs still match. */
export async function verifiedDefiLlamaDay(reader: ISql, chainIds: number[], date: string): Promise<string | null> {
  // Some chains can prove the day from live data even when another needs a saved snapshot.
  const [row] = await reader<{ covered: string | null; cohort: string; live: number[] }[]>`
    SELECT min(v.covered_through)::text AS covered, max(v.enrolled_through)::text AS cohort,
      coalesce(array_agg(c.chain_id) FILTER (WHERE v.chain_id IS NULL), '{}'::int[]) AS live
    FROM unnest(${chainIds}::int[]) AS c(chain_id)
    LEFT JOIN defillama_verified_days v ON v.chain_id = c.chain_id
      AND v.covered_through >= now() - interval '26 hours'
      AND v.covered_through >= ((${date}::date + 1)::timestamp AT TIME ZONE 'UTC')
    LEFT JOIN defillama_day_revisions d ON d.chain_id = c.chain_id AND d.day = ${date}::date
    HAVING bool_and(v.chain_id IS NULL OR (v.revisions ->> ${date}) IS NOT DISTINCT FROM d.revision)
    `;
  if (!row?.covered) return null;
  const dayEnd = Date.parse(`${date}T00:00:00Z`) + 86_400_000;
  const end = new Date(dayEnd).toISOString();
  const reportingDate = chainIds.some(id => RETIRED_CHAIN_IDS.includes(id)) ? undefined : date;
  const saved = chainIds.filter(id => !row.live.includes(id));
  let verifiedThrough = Date.parse(row.covered);
  const groups = [
    { ids: saved, historical: { enrolledThrough: row.cohort, dayEnd: end } },
    { ids: row.live, historical: undefined },
  ];
  for (const { ids, historical } of groups) {
    if (!ids.length) continue;
    if (!await reportingIsReady(ids, reader, historical?.dayEnd ?? null, reportingDate)) return null;
    const { dataSources } = await readPublicDataFreshness(reader, Date.now(), 'current-sources', { ...historical, reportingDate });
    for (const id of ids) {
      const source = dataSources?.find(s => s.chainId === id);
      if (!sourceCoversDay(source, dayEnd)) return null;
      verifiedThrough = Math.min(verifiedThrough, Date.parse(source.coveredThrough));
    }
  }
  return verifiedThrough >= Date.now() - 26 * 60 * 60_000 ? new Date(verifiedThrough).toISOString() : null;
}
