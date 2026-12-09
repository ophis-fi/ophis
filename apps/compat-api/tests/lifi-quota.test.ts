import { expect, it, vi } from 'vitest';
import { LifiQuota } from '../src/lifi-quota.js';

it('allows 120 globally per clock second and does not reopen a window on restart', async () => {
  let saved: number | undefined;
  const put = vi.fn(async (_key: string, second: number) => { saved = second; });
  async function start() {
    let ready: Promise<void> | undefined;
    const state = {
      storage: { get: async () => saved, put },
      blockConcurrencyWhile: (init: () => Promise<void>) => { ready = init(); },
    };
    const quota = new LifiQuota(state as unknown as DurableObjectState);
    await ready;
    return quota;
  }
  const clock = vi.spyOn(Date, 'now').mockReturnValue(2000);
  try {
    const quota = await start();
    const results = await Promise.all(Array.from({ length: 121 }, () => quota.fetch()));
    expect(results.filter((r) => r.status === 204)).toHaveLength(120);
    expect(results.filter((r) => r.status === 429)).toHaveLength(1);
    const restarted = await start();
    expect((await restarted.fetch()).status).toBe(429);
    clock.mockReturnValue(3000);
    expect((await restarted.fetch()).status).toBe(204);
    expect(put).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});
