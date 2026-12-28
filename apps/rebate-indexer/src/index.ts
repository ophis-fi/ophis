import { runMigrations } from './db/migrate.js';
import { startSolanaReporting } from './solana/fills.js';
import { startApi } from './api.js';
import { startPartnerStatementSync } from './partnerFees/statementSync.js';
import { startCron } from './cron.js';
import { runFetcher, walletScanCutoff, withPipelineLock } from './fetcher.js';
import { runPricer } from './pricer.js';
import { runScorer } from './scorer.js';
import { logger } from './logger.js';
import { completeDefiLlamaBackfillIfReady } from './defillamaBackfill.js';
import { repairRouterTrades } from './repair/routerTrades.js';
import { runScheduledTradeRewards, startTradeRewardsScheduler } from './tradeRewards/scheduler.js';

async function main() {
  await runMigrations();
  await startApi();
  startCron();
  startPartnerStatementSync();
  startSolanaReporting();
  logger.info('rebate-indexer ready');

  // Initial backfill so freshly-deployed / newly-seeded tracked wallets populate
  // within seconds rather than waiting for the 02:00 UTC nightly tick.
  // Non-blocking; failures are logged and never crash startup.
  //
  // Pricer + scorer run UNCONDITIONALLY (not only when this run inserted): a
  // prior run may have inserted a trade but failed to price it (transient CoW
  // outage) or left the matview stale — gating on `inserted > 0` would mean a
  // restart could never heal that. Both are cheap no-ops when there's nothing
  // pending (pricer scans `value_usd IS NULL`; scorer just refreshes the view).
  let cutoff: Date | undefined;
  void (async function initialBackfill() {
    let ran = false;
    try {
      ran = await withPipelineLock(async () => {
        let inserted = 0;
        let priced = { priced: 0, failed: 0 };
        // A retry after a repair failure must not fetch every wallet again.
        cutoff ??= await walletScanCutoff();
        const staleBefore = cutoff;
        // Migration 0024 can requeue more owners than runFetcher's bounded batch.
        // Drain successive successful batches now; a persistent failure remains
        // fail-closed through defillama_reporting_state instead of serving partial data.
        for (let i = 0; i < 100; i++) {
          const fetched = await runFetcher(undefined, { staleBefore, schedule: 'backfill' });
          inserted += fetched.inserted;
          const pass = await runPricer();
          priced = { priced: priced.priced + pass.priced, failed: priced.failed + pass.failed };
          await completeDefiLlamaBackfillIfReady();
          if (!fetched.more) break;
          if (i === 99) throw new Error('startup backfill hit guard limit, scoring deferred');
        }
        // A migration can requeue eth-flow routers. runFetcher intentionally
        // filters every router out before its owner loop, so those queue rows can
        // never delete themselves and the DefiLlama readiness gate stays closed.
        // The nightly pipeline already performs this repair; startup must do the
        // same so a recovery deploy converges immediately instead of waiting for
        // the next 02:00 UTC tick.
        const routerRepair = await repairRouterTrades();
        if (routerRepair.scanned > 0 || routerRepair.dequeued > 0) {
          logger.info(routerRepair, 'startup router repair complete');
        }
        // Archive reconciliation stays in the nightly pipeline: restarting must
        // not monopolize the refresh lock or repeat full-history RPC scans.
        await completeDefiLlamaBackfillIfReady();
        const scored = await runScorer();
        logger.info({ inserted, priced, scored }, 'initial backfill complete');
      });
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : err }, 'initial backfill failed');
    }
    // A restart between pages must repair attribution before any reward pass.
    if (!ran) {
      logger.info('startup recovery and rewards deferred for five minutes');
      setTimeout(() => { void initialBackfill(); }, 5 * 60_000);
      return;
    }
    startTradeRewardsScheduler();
    if (process.env.REBATE_DEFER_STARTUP_REWARDS !== 'true') {
      await runScheduledTradeRewards('startup').catch((err) => logger.error({ err }, 'startup rewards failed'));
    }
  })();
}

main().catch((err) => {
  logger.fatal({ err }, 'startup failed');
  process.exit(1);
});
