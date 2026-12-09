import { sha256, toBytes } from 'viem';
import { CompatError, type Env } from './types.js';

const LIMIT = 120;

/** One named object counts all LI.FI requests across chains, IPs and Cloudflare locations. */
export class LifiQuota {
  private second = -1;
  private used = LIMIT;

  constructor(private readonly state: DurableObjectState) {
    state.blockConcurrencyWhile(async () => {
      this.second = (await state.storage.get<number>('second')) ?? -1;
    });
  }

  async fetch(): Promise<Response> {
    const now = Math.floor(Date.now() / 1000);
    if (now > this.second) {
      this.second = now;
      this.used = 0;
      // Reserve the window once. A restart can only reduce the remaining allowance.
      await this.state.storage.put('second', now);
    }
    if (now !== this.second || this.used >= LIMIT) return new Response(null, { status: 429 });
    this.used++;
    return new Response(null, { status: 204 });
  }
}

export async function checkLifiQuota(key: string, env: Env): Promise<void> {
  if (!/^ophis_lifi_[a-f0-9]{64}$/.test(key) || sha256(toBytes(key)) !== env.LIFI_KEY_SHA256) {
    throw new CompatError('INVALID_API_KEY', 'Invalid partner API key.');
  }
  if (!env.LIFI_QUOTA) throw new CompatError('CONFIG_MISSING', 'Partner quota is unavailable.');
  const quota = env.LIFI_QUOTA.get(env.LIFI_QUOTA.idFromName('lifi'));
  const response = await quota.fetch('https://quota.internal/check').catch(() => undefined);
  if (response?.status === 429) {
    throw new CompatError('RATE_LIMITED', 'LI.FI quota of 120 requests per second exceeded.', {
      retryAfterSeconds: 1,
    });
  }
  if (response?.status !== 204) {
    throw new CompatError('UPSTREAM_UNAVAILABLE', 'Partner quota is unavailable.', { retryAfterSeconds: 1 });
  }
}
