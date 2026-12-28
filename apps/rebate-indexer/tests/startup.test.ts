import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(), price: vi.fn(), ready: vi.fn(), score: vi.fn(),
  repair: vi.fn(), archive: vi.fn(), statements: vi.fn(), rewards: vi.fn(), startRewards: vi.fn(), busy: false, released: false,
}));
vi.mock('../src/db/migrate.js', () => ({ runMigrations: vi.fn() }));
vi.mock('../src/api.js', () => ({ startApi: vi.fn() }));
vi.mock('../src/partnerFees/statementSync.js', () => ({ startPartnerStatementSync: mocks.statements }));
vi.mock('../src/cron.js', () => ({ startCron: vi.fn() }));
vi.mock('../src/fetcher.js', () => ({
  walletScanCutoff: async () => new Date(),
  runFetcher: mocks.fetch,
  withPipelineLock: async (fn: () => Promise<void>) => {
    if (mocks.busy) return false;
    await fn();
    mocks.released = true;
    return true;
  },
}));
vi.mock('../src/pricer.js', () => ({ runPricer: mocks.price }));
vi.mock('../src/scorer.js', () => ({ runScorer: mocks.score }));
vi.mock('../src/defillamaBackfill.js', () => ({ completeDefiLlamaBackfillIfReady: mocks.ready }));
vi.mock('../src/repair/routerTrades.js', () => ({ repairRouterTrades: mocks.repair }));
vi.mock('../src/repair/defillamaSettlement.js', () => ({ repairDefiLlamaSettlementIdentity: mocks.archive }));
vi.mock('../src/tradeRewards/scheduler.js', () => ({
  startTradeRewardsScheduler: mocks.startRewards, runScheduledTradeRewards: mocks.rewards,
}));
vi.mock('../src/logger.js', () => ({ logger: { info: vi.fn(), error: vi.fn(), fatal: vi.fn() } }));

describe('startup refresh', () => {
  it('retries a retained scan and repairs attribution before scheduling any rewards', async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    try {
      mocks.busy = true;
      mocks.rewards.mockResolvedValue(true);
      mocks.fetch.mockResolvedValue({ inserted: 0, more: false });
      mocks.price.mockResolvedValue({ priced: 0, failed: 0 });
      mocks.repair.mockRejectedValueOnce(new Error('repair unavailable')).mockResolvedValue({ scanned: 1, dequeued: 0 });
      await import('../src/index.js');
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.fetch).not.toHaveBeenCalled();
      mocks.busy = false;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(mocks.repair).toHaveBeenCalledOnce();
      expect(mocks.startRewards).not.toHaveBeenCalled();
      expect(mocks.rewards).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(mocks.repair).toHaveBeenCalledTimes(2);
      expect(mocks.fetch.mock.calls[1]![1].staleBefore).toBe(mocks.fetch.mock.calls[0]![1].staleBefore);
      expect(mocks.startRewards).toHaveBeenCalledOnce();
      expect(mocks.startRewards.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.score.mock.invocationCallOrder[0]!);
      expect(mocks.rewards).toHaveBeenCalledOnce();
    } finally {
      mocks.busy = false;
      vi.useRealTimers();
    }
  });

  it.each([false, true])('refreshes all batches without waiting for archive history (reporting ready: %s)', async (ready) => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.released = false;
    const started = Date.now();
    mocks.fetch.mockResolvedValueOnce({ owners: 500, inserted: 1, more: true }).mockResolvedValue({ owners: 500, inserted: 0, more: false });
    mocks.price.mockResolvedValue({ priced: 1, failed: 0 });
    mocks.ready.mockResolvedValue(ready);
    mocks.repair.mockResolvedValue({ scanned: 0, dequeued: 0 });
    mocks.archive.mockImplementation(() => new Promise(() => {}));
    mocks.rewards.mockImplementation(async () => { expect(mocks.released).toBe(true); });
    await import('../src/index.js');
    await vi.waitFor(() => expect(mocks.rewards).toHaveBeenCalledWith('startup'));
    expect(mocks.statements).toHaveBeenCalledOnce();
    expect(mocks.archive).not.toHaveBeenCalled();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    const cutoff = mocks.fetch.mock.calls[0]![1]?.staleBefore;
    expect(mocks.fetch.mock.calls[0]![1]?.schedule).toBe('backfill');
    expect(cutoff).toBeInstanceOf(Date);
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(started);
    expect(mocks.fetch.mock.calls[1]![1]?.staleBefore).toBe(cutoff);
    expect(mocks.price).toHaveBeenCalledTimes(2);
    expect(mocks.score).toHaveBeenCalledTimes(1);
  });
});
