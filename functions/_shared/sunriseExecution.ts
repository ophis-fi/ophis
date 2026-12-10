import { readLimitedBody } from './readLimitedBody.ts';

export interface SunriseExecutionResult {
  status: 'confirmed' | 'check_receipt' | 'requote' | 'rejected' | 'contact_support';
  transaction: string;
  requestId?: string;
}

const retryDelay = 2000;
const maxAttempts = 5;

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) finish();
  });
}

function delayFor(response?: Response): number {
  const hint = response?.headers.get('retry-after');
  if (!hint) return retryDelay;
  const seconds = Number(hint);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(hint) - Date.now();
  return Number.isNaN(ms) ? retryDelay : Math.max(retryDelay, ms);
}

/** Server-side transport for a single previously verified wallet approval. */
export async function submitSunriseExecution(
  key: string,
  body: string,
  transaction: string,
  signal: AbortSignal,
): Promise<SunriseExecutionResult> {
  if (!key) throw Error('Sunrise API key missing');
  const until = Date.now() + 30_000;
  let ambiguous = false;
  let previousBadGateway = false;
  let requestId: string | undefined;
  const result = (status: SunriseExecutionResult['status']): SunriseExecutionResult => ({
    status,
    transaction,
    ...(requestId ? { requestId } : {}),
  });

  for (let attempt = 0; attempt < maxAttempts && !signal.aborted && Date.now() < until; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetch('https://api.sunrise.xyz/v1/execute', {
        method: 'POST',
        redirect: 'manual',
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(Math.max(1, Math.min(6000, until - Date.now()))),
        ]),
      });
      const id = response.headers.get('x-request-id');
      if (id && /^[\w.-]{1,128}$/.test(id)) requestId = id;
      if (response.status === 502 && previousBadGateway) return result('contact_support');
      previousBadGateway = response.status === 502;
      if (response.status === 410) return result('check_receipt');
      if ([400, 401, 403, 409, 422].includes(response.status)) {
        const payload = JSON.parse(await readLimitedBody(response, 64_000));
        const errorTx = payload?.error?.details?.txHash;
        if (
          ambiguous ||
          payload?.success !== false ||
          typeof payload.error?.code !== 'string' ||
          (errorTx && errorTx !== transaction)
        )
          return result('check_receipt');
        return result(response.status === 409 ? 'requote' : 'rejected');
      }
      if (response.ok) {
        const payload = JSON.parse(await readLimitedBody(response, 1_000_000));
        if (
          payload?.success !== true ||
          payload.data?.txHash !== transaction ||
          typeof payload.data.done !== 'boolean'
        )
          return result('check_receipt');
        if (payload.data.status === 'CONFIRMED') return result('confirmed');
        if (payload.data.status !== 'SUBMITTED' || payload.data.done)
          return result('check_receipt');
      } else if (response.status !== 429 && response.status < 500) {
        return result('check_receipt');
      }
      if (response.status !== 429) ambiguous = true;
    } catch {
      if (response && response.status >= 400 && response.status < 500 && response.status !== 429)
        return result('check_receipt');
      ambiguous = true;
      previousBadGateway = false;
    } finally {
      if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => undefined);
    }
    const delay = delayFor(response);
    if (attempt + 1 === maxAttempts || Date.now() + delay >= until || signal.aborted) break;
    await wait(delay, signal);
  }
  return result('check_receipt');
}
