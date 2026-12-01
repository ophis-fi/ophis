import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Contention model, as in pipelineLock.test.ts: `heldFor` is how many try-lock
// attempts are refused before the other holder releases. Here the other holder
// is the trade-rewards tick. It and the refresh poll are both armed at boot, on
// 5 and 10 minutes, so EVERY poll fires in the same instant as a reward tick,
// and the tick usually reaches the lock first: it goes straight to
// withPipelineLock, while refreshTick runs three queries before trying.
const state = vi.hoisted(() => ({ heldFor: 0, attempts: 0, recorded: [] as string[] }));

const NIGHTLY_KEY = '770045';

const release = vi.fn();
const lockSql = vi.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
  if (!strings.join('').includes('pg_try_advisory_lock')) return [];
  if (String(vals[0]) === NIGHTLY_KEY) return [{ locked: true }]; // no nightly run pending
  state.attempts += 1;
  return [{ locked: state.attempts > state.heldFor }];
});

const sql = Object.assign(
  vi.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
    const text = strings.join('');
    if (text.includes('INSERT INTO refresh_runs')) {
      state.recorded.push(String(vals[0]));
      return [];
    }
    if (text.includes('FROM refresh_runs')) return [{ due: true }]; // a refresh is due
    return []; // pipeline_runs: no nightly due
  }),
  { reserve: vi.fn(async () => Object.assign(lockSql, { release })) },
);

const runFetcher = vi.fn(async () => ({ inserted: 0 }));

vi.mock('../src/db/index.js', () => ({ sql }));
// The REAL withPipelineLock, so the test exercises the lock the two ticks share.
vi.mock('../src/fetcher.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/fetcher.js')>()),
  runFetcher,
}));
vi.mock('../src/pricer.js', () => ({ runPricer: vi.fn(async () => ({ priced: 0, failed: 0 })) }));
vi.mock('../src/scorer.js', () => ({ runScorer: vi.fn(async () => ({ wallet_count: 0 })) }));

const { refreshTick } = await import('../src/cron.js');

describe('refreshTick against the trade-rewards tick', () => {
  beforeEach(() => {
    state.heldFor = 0;
    state.attempts = 0;
    state.recorded = [];
    vi.clearAllMocks();
    vi.useFakeTimers();
    // The first poll refused on Cadia on 2026-12-01, about 11 hours before the
    // quiet window opens.
    vi.setSystemTime(new Date('2026-12-01T13:02:35Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The regression: measured on Cadia on 2026-12-01, nine polls in a row
  // (13:02 to 14:29 UTC) logged "intraday refresh skipped: pipeline busy", each
  // 0.3 s before a "trade rewards scheduler complete". The public data stayed
  // stale for more than two hours with nothing wrong except the timer phase.
  it('refreshes on the same poll once the reward tick releases the lock', async () => {
    state.heldFor = 1; // the reward tick holds the lock for the first attempt only

    const tick = refreshTick();
    await vi.advanceTimersByTimeAsync(5_000);
    await tick;

    expect(runFetcher).toHaveBeenCalledTimes(1);
    expect(state.recorded).toEqual(['2026-12-01T13:00:00.000Z']);
  });

  // A startup backfill or a nightly run holds the lock for many minutes. The
  // poll must still give up quickly and leave the next poll to try again.
  it('gives up after three attempts while a long run holds the lock', async () => {
    state.heldFor = Number.MAX_SAFE_INTEGER;

    const tick = refreshTick();
    await vi.advanceTimersByTimeAsync(60_000);
    await tick;

    expect(runFetcher).not.toHaveBeenCalled();
    expect(state.recorded).toEqual([]);
    expect(state.attempts).toBe(3);
  });

  // A retry is a new start. Two seconds before the quiet window opens the first
  // attempt is legal; five seconds later a refresh must not start, or a slow run
  // could still hold the pipeline lock when the nightly comes due.
  it('does not start a retry inside the quiet window before the nightly', async () => {
    vi.setSystemTime(new Date('2026-12-01T23:59:58Z'));
    state.heldFor = 1;

    const tick = refreshTick();
    await vi.advanceTimersByTimeAsync(5_000);
    await tick;

    expect(runFetcher).not.toHaveBeenCalled();
    expect(state.attempts).toBe(1);
  });
});
