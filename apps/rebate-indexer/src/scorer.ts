import { logger } from './logger.js';

const log = logger.child({ module: 'scorer' });

/**
 * Refresh the `wallets` materialized view. CONCURRENTLY allows reads from the
 * API server during refresh — required because the swap-page chip is a public-facing
 * read path. Needs the UNIQUE INDEX on wallets(wallet) created in 0000_init.sql.
 */
export async function runScorer(): Promise<{ wallet_count: number }> {
  // Import db lazily so this module can be loaded without DATABASE_URL set.
  const { sql } = await import('./db/index.js');
  const t0 = Date.now();
  // CONCURRENTLY requires the view to be populated first. Since 0011 recreates `wallets`
  // POPULATED, the steady-state first refresh is CONCURRENT. The non-concurrent branch
  // remains for the still-unpopulated case (e.g. a partially-migrated DB where 0000 ran
  // WITH NO DATA but 0011 has not yet applied).
  const seeded = await sql<{ is_populated: boolean }[]>`
    SELECT ispopulated AS is_populated FROM pg_matviews WHERE matviewname = 'wallets'
  `;
  const isPopulated = seeded[0]?.is_populated ?? false;
  if (isPopulated) {
    await sql.unsafe('REFRESH MATERIALIZED VIEW CONCURRENTLY wallets');
  } else {
    await sql.unsafe('REFRESH MATERIALIZED VIEW wallets');
  }
  const rows = await sql<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM wallets`;
  const count = rows[0]!.count;
  // Stamp publication only AFTER the materialized view refresh and its read both
  // succeed. This is the public-data heartbeat consumed by /health, /stats, and
  // /leaderboard; an HTTP-live process with a frozen view can no longer look fresh.
  await sql`
    UPDATE public_data_refresh_state
    SET refreshed_at = now()
    WHERE singleton = TRUE
  `;
  try {
    const { publishVerifiedDefiLlamaDays } = await import('./defillamaBackfill.js');
    await publishVerifiedDefiLlamaDays();
  } catch (err) {
    log.error({ err }, 'DefiLlama publication failed');
  }
  log.info({ wallet_count: count, ms: Date.now() - t0 }, 'wallets refreshed');
  return { wallet_count: count };
}
