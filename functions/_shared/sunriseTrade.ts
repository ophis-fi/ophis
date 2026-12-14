import { TOKEN_2022_PROGRAM_ADDRESS } from '../../packages/solana-sdk/src/tokens.ts';
import {
  restoreSunriseSubmission,
  sealSunriseApproval,
} from '../../packages/solana-sdk/src/sunrise-approval.ts';
import {
  reviewSunriseTerms,
  type SunriseTerms,
} from '../../packages/solana-sdk/src/sunrise-terms.ts';
import { readLimitedBody } from './readLimitedBody.ts';
import { submitSunriseExecution } from './sunriseExecution.ts';

export function tradeEnabled(secret?: string): secret is string {
  return !!secret && /^[0-9a-f]{64}$/.test(secret);
}

function approvalKey(secret: string) {
  if (!tradeEnabled(secret)) throw Error('Trading disabled');
  const bytes = Uint8Array.from(secret.match(/../g)!, (pair) => parseInt(pair, 16));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// Bind the stock conversion to finalized mint data independent of the quote provider.
async function stockMultiplier(mint: string): Promise<number> {
  const response = await fetch('https://solana-rpc.publicnode.com', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(3000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getAccountInfo',
      params: [mint, { encoding: 'jsonParsed', commitment: 'finalized' }],
    }),
  });
  if (!response.ok) throw Error('Mint unavailable');
  const rpc = JSON.parse(await readLimitedBody(response, 64000));
  const value = rpc?.result?.value;
  const parsed = value?.data?.parsed;
  const info = parsed?.info;
  if (
    rpc?.id !== 1 ||
    rpc.error ||
    value?.owner !== TOKEN_2022_PROGRAM_ADDRESS ||
    value.executable !== false ||
    parsed?.type !== 'mint' ||
    info?.isInitialized !== true ||
    info.decimals !== 6 ||
    !Array.isArray(info.extensions)
  )
    throw Error('Unexpected stock mint');
  const scales = info.extensions.filter(
    (e: { extension?: string }) => e?.extension === 'scaledUiAmountConfig',
  );
  const state = scales[0]?.state;
  if (
    scales.length !== 1 ||
    (typeof state?.multiplier !== 'string' && typeof state?.multiplier !== 'number') ||
    state.multiplier !== state.newMultiplier ||
    !/^[12](?:\.\d+)?$/.test(String(state.multiplier))
  )
    throw Error('Unverified or changing stock multiplier');
  return Number(state.multiplier);
}

export async function prepareStockOrder(
  secret: string,
  terms: Omit<SunriseTerms, 'multiplier'>,
  inputMint: string,
  outputMint: string,
  q: Record<string, unknown>,
) {
  const { quoteId, providerRequestId, unsignedTransaction, expiresAt, routeName } = q;
  if (
    typeof quoteId !== 'string' ||
    typeof providerRequestId !== 'string' ||
    typeof unsignedTransaction !== 'string' ||
    typeof expiresAt !== 'string' ||
    routeName !== 'rfq-fill' ||
    q.slippageBps !== 0
  )
    throw Error('Unsupported RFQ');
  const quote = { quoteId, providerRequestId, unsignedTransaction, expiresAt, routeName };
  const multiplier = await stockMultiplier(terms.mint);
  const ticket = await sealSunriseApproval(
    await approvalKey(secret),
    { trader: terms.trader, inputMint, outputMint, inputAmount: terms.fromAmount, quote },
    async (order) => {
      await reviewSunriseTerms(order.quote, { ...terms, multiplier });
      return true;
    },
  );
  return { quote, ticket, multiplier, fromAmount: terms.fromAmount, toAmount: terms.toAmount };
}

export async function executeStockOrder(request: Request, apiKey: string, secret: string) {
  const body = JSON.parse(await readLimitedBody(request, 20000));
  if (
    !body ||
    Object.keys(body).length !== 3 ||
    typeof body.trader !== 'string' ||
    typeof body.ticket !== 'string' ||
    typeof body.signedTransaction !== 'string' ||
    body.signedTransaction.length > 5464
  )
    throw Error('Invalid submission');
  const bytes = atob(body.signedTransaction);
  if (btoa(bytes) !== body.signedTransaction) throw Error('Invalid encoding');
  const verified = await restoreSunriseSubmission({
    key: await approvalKey(secret),
    ticket: body.ticket,
    trader: body.trader,
    walletPacket: Uint8Array.from(bytes, (c) => c.charCodeAt(0)),
    // The browser persists the public transaction signature before this request.
    remember: () => {},
    send: (payload, signature) =>
      submitSunriseExecution(apiKey, payload, signature, request.signal),
  });
  return verified.submit();
}
