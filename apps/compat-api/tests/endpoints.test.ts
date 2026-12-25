import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOrder, NATIVE_TOKEN_SENTINEL } from '@ophis/sdk';
import { sha256, toBytes } from 'viem';

import { clearStatusCache, handleRequest, type Deps } from '../src/index.js';
import { mintPathId } from '../src/pathid.js';
import { clearPriceCache } from '../src/values.js';
import type { Env, PathIdPayload } from '../src/types.js';

const USER = '0x931e9f531cdd4835Def0dEDE1452BA8aFbe5ff9b';
const USDC_OP = '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85';
const USDC_ARC = '0x3600000000000000000000000000000000000000';
const EURC_ARC = '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1';
const WETH_OP = '0x4200000000000000000000000000000000000006';
const OTHER = '0x000000000000000000000000000000000000dEaD';
const UID = `0x${'12'.repeat(56)}`;

const NOW_MS = 1_800_000_000_000;
const NOW_S = NOW_MS / 1000;

const ENV: Env = { COMPAT_PATHID_KEY: 'test-key' };

/** Hand-authored upstream stubs shaped to the live Optimism orderbook responses. */
const liveQuoteBody = {
  quote: {
    sellToken: USDC_OP.toLowerCase(),
    buyToken: WETH_OP.toLowerCase(),
    receiver: USER.toLowerCase(),
    sellAmount: '999997740',
    buyAmount: '538126832449298940',
    validTo: NOW_S + 1200,
    appData: `0x${'00'.repeat(32)}`,
    feeAmount: '2260',
    gasAmount: '1217142',
    gasPrice: '1000346',
    kind: 'sell',
    partiallyFillable: false,
    signingScheme: 'eip712',
  },
  from: USER.toLowerCase(),
  expiration: new Date(NOW_MS + 90_000).toISOString(),
  id: 9858,
  verified: false,
};

interface StubOptions {
  enrollment?: () => Response;
  quote?: () => Response;
  orders?: (init?: RequestInit) => Response;
  orderByUid?: () => Response;
  trades?: () => Response;
  onRequest?: (url: string, init?: RequestInit) => void;
}

const stubFetch = (opts: StubOptions = {}): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    opts.onRequest?.(url, init);
    if (url.startsWith('https://rebates.ophis.fi/tier/')) return (opts.enrollment ?? (() => Response.json({})))();
    if (url.includes('/api/v1/quote')) {
      return (opts.quote ?? (() => Response.json(liveQuoteBody)))();
    }
    if (url.includes('/native_price')) {
      if (url.includes(USDC_ARC)) return Response.json({ price: 1e12 });
      if (url.toLowerCase().includes(EURC_ARC.toLowerCase())) return Response.json({ price: 1.069e12 });
      const price = url.toLowerCase().includes(USDC_OP.toLowerCase()) ? 538821428.2368592 : 1.0;
      return Response.json({ price });
    }
    if (url.endsWith('/api/v1/orders') && init?.method === 'POST') {
      return (opts.orders ?? (() => Response.json(UID)))(init);
    }
    if (url.includes('/api/v1/orders/')) {
      return (
        opts.orderByUid ??
        (() =>
          Response.json({
            status: 'fulfilled',
            executedSellAmount: '1000000000',
            executedBuyAmount: '538500000000000000',
          }))
      )();
    }
    if (url.includes('/api/v1/trades')) {
      return (opts.trades ?? (() => Response.json([{ txHash: '0xfeed', orderUid: UID }])))();
    }
    throw new Error(`unexpected upstream call: ${url}`);
  }) as typeof fetch;

// A controllable clock so the settlement long-poll can be tested without real
// waits: `sleep` advances the fake clock instead of blocking.
const deps = (fetchImpl: typeof fetch): Deps => {
  let clock = NOW_MS;
  return {
    fetchImpl,
    nowMs: () => clock,
    sleep: async (ms: number) => {
      clock += ms;
    },
  };
};

const post = (path: string, body: unknown): Request =>
  new Request(`https://compat.ophis.fi${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const quoteBody = (overrides: Record<string, unknown> = {}) => ({
  chainId: 10,
  inputTokens: [{ tokenAddress: USDC_OP, amount: '1000000000' }],
  outputTokens: [{ tokenAddress: WETH_OP, proportion: 1 }],
  userAddr: USER,
  slippageLimitPercent: 0.3,
  ...overrides,
});

// 30 bips off the quoted out.
const EXPECTED_MIN_OUT = ((538126832449298940n * 9970n) / 10000n).toString();

beforeEach(() => {
  clearPriceCache();
  clearStatusCache();
});

describe('Arc (5042)', () => {
  const arc = quoteBody({
    chainId: 5042,
    inputTokens: [{ tokenAddress: USDC_ARC, amount: '1000000000' }],
    outputTokens: [{ tokenAddress: EURC_ARC, proportion: 1 }],
  });

  it('quotes ERC-20 USDC, assembles and relays to the Arc orderbook', async () => {
    const onRequest = vi.fn();
    const d = deps(stubFetch({
      onRequest,
      quote: () => Response.json({
        ...liveQuoteBody,
        quote: { ...liveQuoteBody.quote, sellToken: USDC_ARC, buyToken: EURC_ARC, buyAmount: '935000000' },
      }),
    }));
    const res = await handleRequest(post('/sor/quote/v3', arc), ENV, d);
    expect(res.status).toBe(200);
    const { pathId, ophis, partnerFeePercent, inValues } = (await res.json()) as Record<string, any>;
    expect(inValues).toEqual([1000]);
    expect(onRequest).toHaveBeenCalledWith('https://arc-mainnet.ophis.fi/api/v1/quote', expect.anything());
    expect(ophis.signing.domain).toMatchObject({
      chainId: 5042,
      verifyingContract: '0x78799F98276efba1EdeeD32eae03a3fd8Cdfec3A',
    });
    expect(partnerFeePercent).toBe(0.01);
    expect(ophis.order.buyAmount).toBe('932195000');
    const assembled = await handleRequest(post('/sor/assemble', { userAddr: USER, pathId }), ENV, d);
    expect(await assembled.json()).toMatchObject({ ophis: { order: ophis.order } });
    const submitted = await handleRequest(post('/sor/submit', {
      chainId: 5042,
      order: ophis.order,
      fullAppData: ophis.fullAppData,
      signature: '0xdeadbeef',
      from: USER,
    }), ENV, d);
    expect(await submitted.json()).toMatchObject({ orderUid: UID });
    expect(onRequest).toHaveBeenCalledWith('https://arc-mainnet.ophis.fi/api/v1/orders', expect.anything());
  });

  it.each([NATIVE_TOKEN_SENTINEL, `0x${'0'.repeat(40)}`])(
    'rejects native input %s before requesting a quote without an owner',
    async (tokenAddress) => {
      const onRequest = vi.fn();
      const request = { ...arc, userAddr: undefined, inputTokens: [{ tokenAddress, amount: '1000000' }] };
      const res = await handleRequest(post('/sor/quote/v3', request), ENV, deps(stubFetch({ onRequest })));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
      expect(onRequest).not.toHaveBeenCalled();
    },
  );
});

describe('POST /sor/quote/v3', () => {
  it.each([
    ['increased gross input', { sellAmount: '999999997740' }],
    ['decreased gross input', { sellAmount: '999997739' }],
    ['changed fee', { feeAmount: '2261' }],
    ['different sell token', { sellToken: OTHER }],
    ['different buy token', { buyToken: OTHER }],
    ['missing sell token', { sellToken: undefined }],
    ['missing buy token', { buyToken: undefined }],
    ['fractional expiry', { validTo: NOW_S + 0.5 }],
    ['invalid expiry', { validTo: null }],
  ])('rejects an upstream quote with %s before returning a signable draft', async (_label, quote) => {
    const orders = vi.fn(() => Response.json(UID));
    const res = await handleRequest(post('/sor/quote/v3', quoteBody()), ENV, deps(stubFetch({
      quote: () => Response.json({ ...liveQuoteBody, quote: { ...liveQuoteBody.quote, ...quote } }),
      orders,
    })));
    const body = await res.json() as Record<string, any>;
    expect(res.status).toBe(503);
    expect(body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(body.pathId).toBeUndefined();
    expect(body.ophis).toBeUndefined();
    expect(orders).not.toHaveBeenCalled();
  });

  it('rejects a null upstream quote response as unavailable', async () => {
    const res = await handleRequest(post('/sor/quote/v3', quoteBody()), ENV,
      deps(stubFetch({ quote: () => Response.json(null) })));
    expect(res.status).toBe(503);
    expect((await res.json() as any).error.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('answers the full compat surface with an assemblable draft', async () => {
    const res = await handleRequest(post('/sor/quote/v3', quoteBody()), ENV, deps(stubFetch()));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-trace-id')).toBeTruthy();
    const body = (await res.json()) as Record<string, any>;

    // Odos-shaped field surface
    expect(body.inTokens).toEqual([USDC_OP]);
    expect(body.outTokens).toEqual([WETH_OP]);
    expect(body.inAmounts).toEqual(['1000000000']); // 999997740 + 2260
    expect(body.outAmounts).toEqual(['538126832449298940']);
    expect(body.gasEstimate).toBe(0);
    expect(body.gasEstimateValue).toBe(0);
    expect(body.priceImpact).toBeNull();
    expect(body.percentDiff).toBe(0);
    expect(body.permit2Message).toBeNull();
    expect(body.pathViz).toBeNull();
    expect(body.partnerFeePercent).toBe(0.01); // 1 bp sovereign base on chain 10
    expect(body.pathId).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(body.blockNumber).toBe(0);
    expect(body.inValues[0]).toBeCloseTo(0.5388, 3);
    expect(body.outValues[0]).toBeCloseTo(0.53813, 4);
    expect(body.netOutValue).toBe(body.outValues[0]);

    // ophis block: draft + envelope + async semantics
    expect(body.ophis.settlementModel).toBe('batch-auction-async');
    expect(body.ophis.expectedSettlementSeconds).toBe(24); // configured/derived baseline
    expect(body.ophis.valueCurrency).toBe('native');
    expect(body.ophis.assemblable).toBe(true);
    expect(body.ophis.quoteId).toBe(9858);
    expect(body.ophis.orderbookUrl).toBe('https://optimism-mainnet.ophis.fi');
    expect(body.ophis.order.receiver).toBe(USER);
    expect(body.ophis.order.sellAmount).toBe('1000000000');
    expect(body.ophis.order.buyAmount).toBe(EXPECTED_MIN_OUT);
    expect(body.ophis.order.feeAmount).toBe('0');
    expect(body.ophis.signing.primaryType).toBe('Order');
    expect(body.ophis.signing.domain.chainId).toBe(10);
    expect(body.ophis.fullAppData).toContain('"appCode":"ophis"');
    expect(body.ophis.executionCost).toEqual({
      gasAmount: '1217142',
      gasPriceWei: '1000346',
      feeAmount: '2260',
    });
    const warningCodes = body.ophis.warnings.map((w: { code: string }) => w.code);
    expect(warningCodes).toContain('GASLESS_SETTLEMENT');
    expect(warningCodes).toContain('BLOCK_NUMBER_UNAVAILABLE');
  });

  it('embeds the referral mapping in appData', async () => {
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralCode: 777 })),
      ENV,
      deps(stubFetch()),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.ophis.fullAppData).toContain('"ophisReferrer":{"code":"odos777"}');
    expect(body.ophis.fullAppData).toContain('"ophisSource":{"app":"compat"}');
  });

  it('quotes without userAddr but is not assemblable', async () => {
    const body = quoteBody();
    delete (body as Record<string, unknown>).userAddr;
    const res = await handleRequest(post('/sor/quote/v3', body), ENV, deps(stubFetch()));
    const parsed = (await res.json()) as Record<string, any>;
    expect(res.status).toBe(200);
    expect(parsed.pathId).toBeNull();
    expect(parsed.ophis.assemblable).toBe(false);
    expect(parsed.ophis.order).toBeNull();
    const codes = parsed.ophis.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('NOT_ASSEMBLABLE_NO_USER');
  });

  it('surfaces the error envelope with string + numeric codes', async () => {
    const res = await handleRequest(
      post(
        '/sor/quote/v3',
        quoteBody({
          inputTokens: [
            { tokenAddress: USDC_OP, amount: '1' },
            { tokenAddress: OTHER, amount: '1' },
          ],
        }),
      ),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, any>;
    expect(body.traceId).toBeTruthy();
    expect(body.error.code).toBe('MULTI_TOKEN_UNSUPPORTED');
    expect(body.error.numericCode).toBe(4901);
    expect(body.error.docs).toBe('https://docs.ophis.fi/partners/#http-quote-api');
  });

  it('passes unroutable through as NO_ROUTE (an answer, 404)', async () => {
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody()),
      ENV,
      deps(
        stubFetch({
          quote: () =>
            Response.json(
              { errorType: 'NoLiquidity', description: 'no route found' },
              { status: 404 },
            ),
        }),
      ),
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('NO_ROUTE');
    expect(body.error.numericCode).toBe(2000);
    expect(body.error.upstream.errorType).toBe('NoLiquidity');
  });

  it('maps upstream 5xx to a retryable 503', async () => {
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody()),
      ENV,
      deps(
        stubFetch({
          quote: () => Response.json({ errorType: 'InternalServerError' }, { status: 500 }),
        }),
      ),
    );
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('1');
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('maps a non-JSON 200 upstream body to a retryable 503, not a 500', async () => {
    // Same fault class as valid-JSON-wrong-shape (broken upstream), so the
    // integrator gets identical "retry" guidance instead of "our bug".
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody()),
      ENV,
      deps(
        stubFetch({
          quote: () => new Response('<html>502 Bad Gateway</html>', { status: 200 }),
        }),
      ),
    );
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('1');
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('times out a stalled upstream body after successful headers', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      expect(milliseconds).toBe(10_000);
      return deadline.signal;
    });
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    const fetchImpl: typeof fetch = async (_input, init) => new Response(new ReadableStream({
      start(controller) {
        stream = controller;
        const signal = init?.signal;
        signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        setTimeout(() => deadline.abort(new DOMException('Timed out', 'TimeoutError')), 0);
      },
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        handleRequest(post('/sor/quote/v3', quoteBody()), ENV, deps(fetchImpl)),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('stalled body ignored timeout')), 250); }),
      ]);
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('1');
      const body = await res.json() as { error: { code: string } };
      expect(body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      stream?.error(new Error('test cleanup'));
      timeout.mockRestore();
    }
  });

  it('rejects unsupported chains listing the enabled set', async () => {
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ chainId: 1 })),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('UNSUPPORTED_CHAIN');
    expect(body.error.message).toContain('10, 4663, 5042');
  });

  it('rejects the retired Unichain (130) as unsupported', async () => {
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ chainId: 130 })),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('UNSUPPORTED_CHAIN');
    expect(body.error.message).toContain('10, 4663, 5042');
  });

  it('fails loudly when the pathId key is missing and a draft is needed', async () => {
    const res = await handleRequest(post('/sor/quote/v3', quoteBody()), {}, deps(stubFetch()));
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('CONFIG_MISSING');
  });
});

describe('referralFee -> partnerFee mapping', () => {
  const PARTNER = OTHER; // a valid, checksummed recipient address
  const feeEnv: Env = { COMPAT_PATHID_KEY: 'test-key', COMPAT_PARTNER_FEE_ENABLED: 'true' };

  it('rejects a non-zero referralFee while the program is disabled (default)', async () => {
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralFee: 0.001, referralFeeRecipient: PARTNER })),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('PARTNER_FEE_UNAVAILABLE');
    expect(body.error.numericCode).toBe(4902);
  });

  it('maps referralFee 0.001 to a 10 bps partnerFee entry when enabled', async () => {
    let quoteAppData: string | undefined;
    const impl = stubFetch({
      onRequest: (url, init) => {
        if (url.includes('/api/v1/quote') && init?.method === 'POST') {
          quoteAppData = (JSON.parse(String(init.body)) as { appData: string }).appData;
        }
      },
    });
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralFee: 0.001, referralFeeRecipient: PARTNER })),
      feeEnv,
      deps(impl),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    // metadata.partnerFee is now an array: Ophis base (1 bp) + partner (10 bps).
    // Keys are deterministically sorted, so recipient precedes volumeBps.
    expect(body.ophis.fullAppData).toContain('"partnerFee":[');
    expect(body.ophis.fullAppData).toContain(`"recipient":"${PARTNER}","volumeBps":10`);
    // The quote request carried the same appData the draft signs.
    expect(quoteAppData).toBe(body.ophis.fullAppData);
    // partnerFeePercent reflects total embedded volume bps: 1 + 10 = 11 bps.
    expect(body.partnerFeePercent).toBe(0.11);
    const codes = body.ophis.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('PARTNER_FEE_MAPPED');
  });

  it('rejects a mapped fee above the 90 bps program cap (never a silent clamp)', async () => {
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralFee: 0.01, referralFeeRecipient: PARTNER })),
      feeEnv,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('PARTNER_FEE_CAP_EXCEEDED');
    expect(body.error.numericCode).toBe(4915);
  });

  it('rejects a fee too small to represent (sub-1-bps) and a missing recipient', async () => {
    const tiny = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralFee: 0.00004, referralFeeRecipient: PARTNER })),
      feeEnv,
      deps(stubFetch()),
    );
    expect(tiny.status).toBe(400);
    expect(((await tiny.json()) as Record<string, any>).error.code).toBe('INVALID_REQUEST');

    const noRecipient = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralFee: 0.001 })),
      feeEnv,
      deps(stubFetch()),
    );
    expect(noRecipient.status).toBe(400);
    expect(((await noRecipient.json()) as Record<string, any>).error.code).toBe('INVALID_ADDRESS');
  });

  it('carries the mapped fee through the quote -> assemble round-trip', async () => {
    const quoteRes = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralFee: 0.001, referralFeeRecipient: PARTNER })),
      feeEnv,
      deps(stubFetch()),
    );
    const quote = (await quoteRes.json()) as Record<string, any>;
    const assembleRes = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId: quote.pathId }),
      feeEnv,
      deps(stubFetch()),
    );
    expect(assembleRes.status).toBe(200);
    const assembly = (await assembleRes.json()) as Record<string, any>;
    // The reassembled draft signs the same appData (partner fee included).
    expect(assembly.ophis.fullAppData).toBe(quote.ophis.fullAppData);
    expect(assembly.ophis.fullAppData).toContain(`"recipient":"${PARTNER}"`);
  });

  it('refuses to assemble a still-valid partner-fee pathId after the flag is turned off', async () => {
    // Mint while the program is enabled.
    const quoteRes = await handleRequest(
      post('/sor/quote/v3', quoteBody({ referralFee: 0.001, referralFeeRecipient: PARTNER })),
      feeEnv,
      deps(stubFetch()),
    );
    const quote = (await quoteRes.json()) as Record<string, any>;
    // Assemble after the master switch is flipped off (ENV has it disabled): the
    // pathId is still within its 60s window but its partner fee is now refused.
    const assembleRes = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId: quote.pathId }),
      ENV,
      deps(stubFetch()),
    );
    expect(assembleRes.status).toBe(400);
    expect(((await assembleRes.json()) as Record<string, any>).error.code).toBe(
      'PARTNER_FEE_UNAVAILABLE',
    );
  });
});

describe('pathViz flag wiring (#924)', () => {
  const FAKE_GRAPH = { schemaVersion: 1, nodes: [], links: [], solvers: [] };
  const quoteWithViz = () =>
    Response.json({ ...liveQuoteBody, pathViz: FAKE_GRAPH, pathVizImage: 'c3ZnLWJhc2U2NA==' });

  it('populates pathViz/pathVizImage when requested and the feature answers', async () => {
    let sentBody: Record<string, unknown> | undefined;
    const impl = stubFetch({
      quote: quoteWithViz,
      onRequest: (url, init) => {
        if (url.includes('/api/v1/quote') && init?.method === 'POST') {
          sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        }
      },
    });
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ pathViz: true, pathVizImage: true })),
      ENV,
      deps(impl),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(sentBody?.pathViz).toBe(true);
    expect(sentBody?.pathVizImage).toBe(true);
    expect(body.pathViz).toEqual(FAKE_GRAPH);
    expect(body.pathVizImage).toBe('c3ZnLWJhc2U2NA==');
    // No unavailable warning when the feature answered.
    const codes = body.ophis.warnings.map((w: { code: string }) => w.code);
    expect(codes).not.toContain('PATH_VIZ_UNAVAILABLE');
  });

  it('warns per missing artifact when the graph renders but the image degrades', async () => {
    // Graph present, image null: only the pathVizImage warning must fire, and the
    // graph is still returned. The old both-null check missed this partial case.
    const impl = stubFetch({
      quote: () => Response.json({ ...liveQuoteBody, pathViz: FAKE_GRAPH, pathVizImage: null }),
    });
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ pathViz: true, pathVizImage: true })),
      ENV,
      deps(impl),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.pathViz).toEqual(FAKE_GRAPH);
    expect(body.pathVizImage).toBeNull();
    const warns = body.ophis.warnings.filter(
      (w: { code: string }) => w.code === 'PATH_VIZ_UNAVAILABLE',
    );
    expect(warns).toHaveLength(1);
    expect(warns[0].message).toContain('pathVizImage');
  });

  it('does not warn about an artifact the caller did not request (image null but only graph asked)', async () => {
    const impl = stubFetch({
      quote: () => Response.json({ ...liveQuoteBody, pathViz: FAKE_GRAPH, pathVizImage: null }),
    });
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ pathViz: true })),
      ENV,
      deps(impl),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.pathViz).toEqual(FAKE_GRAPH);
    const codes = body.ophis.warnings.map((w: { code: string }) => w.code);
    expect(codes).not.toContain('PATH_VIZ_UNAVAILABLE');
  });

  it('degrades to null + warning when pathViz is requested but the feature is off', async () => {
    // Default stub omits pathViz (kill switch off / degraded).
    const res = await handleRequest(
      post('/sor/quote/v3', quoteBody({ pathViz: true })),
      ENV,
      deps(stubFetch()),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.pathViz).toBeNull();
    expect(body.pathVizImage).toBeNull();
    const codes = body.ophis.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('PATH_VIZ_UNAVAILABLE');
  });

  it('does not request pathViz when the caller did not ask (no wasted work, no warning)', async () => {
    let sentBody: Record<string, unknown> | undefined;
    const impl = stubFetch({
      onRequest: (url, init) => {
        if (url.includes('/api/v1/quote') && init?.method === 'POST') {
          sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        }
      },
    });
    const res = await handleRequest(post('/sor/quote/v3', quoteBody()), ENV, deps(impl));
    const body = (await res.json()) as Record<string, any>;
    expect(sentBody?.pathViz).toBeUndefined();
    expect(body.pathViz).toBeNull();
    const codes = body.ophis.warnings.map((w: { code: string }) => w.code);
    expect(codes).not.toContain('PATH_VIZ_UNAVAILABLE');
  });
});

describe('GET /sor/settlement/{chainId}/{orderUid} (Mode B1 long-poll)', () => {
  it('returns immediately when the order is already settled', async () => {
    const res = await handleRequest(
      new Request(`https://compat.ophis.fi/sor/settlement/10/${UID}`),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.settled).toBe(true);
    expect(body.terminal).toBe(true);
    expect(body.pending).toBe(false);
    expect(body.status).toBe('fulfilled');
    expect(body.txHash).toBe('0xfeed');
  });

  it('resolves once a pending order settles, within the bounded wait', async () => {
    let polls = 0;
    const impl = stubFetch({
      orderByUid: () =>
        Response.json({ status: 'open', executedSellAmount: '0', executedBuyAmount: '0' }),
      trades: () => {
        polls += 1;
        // No settlement trade on the first two polls, then one appears.
        return polls < 3 ? Response.json([]) : Response.json([{ txHash: '0xfeed', orderUid: UID }]);
      },
    });
    const res = await handleRequest(
      new Request(`https://compat.ophis.fi/sor/settlement/10/${UID}?waitSeconds=30`),
      ENV,
      deps(impl),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.settled).toBe(true);
    expect(body.txHash).toBe('0xfeed');
    expect(polls).toBe(3);
  });

  it('does not treat a partial fill of a partiallyFillable order as terminal', async () => {
    // A partiallyFillable order stays `open` after its first partial fill and is
    // still live. A trade alone must NOT stop the poll (the old trades.length>0
    // check would have returned terminal here and stopped early).
    const impl = stubFetch({
      orderByUid: () =>
        Response.json({
          status: 'open',
          partiallyFillable: true,
          executedSellAmount: '400000000',
          executedBuyAmount: '200000000000000000',
        }),
      trades: () => Response.json([{ txHash: '0xpartial', orderUid: UID }]),
    });
    const res = await handleRequest(
      new Request(`https://compat.ophis.fi/sor/settlement/10/${UID}?waitSeconds=5`),
      ENV,
      deps(impl),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.settled).toBe(false);
    expect(body.pending).toBe(true);
  });

  it('treats a fill-or-kill order with a trade as settled even before the status flips', async () => {
    // partiallyFillable false + a trade = fully done (covers the indexer-lag
    // window before status becomes `fulfilled`).
    const impl = stubFetch({
      orderByUid: () =>
        Response.json({
          status: 'open',
          partiallyFillable: false,
          executedSellAmount: '1000000000',
          executedBuyAmount: '538500000000000000',
        }),
      trades: () => Response.json([{ txHash: '0xfeed', orderUid: UID }]),
    });
    const res = await handleRequest(
      new Request(`https://compat.ophis.fi/sor/settlement/10/${UID}?waitSeconds=5`),
      ENV,
      deps(impl),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.settled).toBe(true);
    expect(body.txHash).toBe('0xfeed');
  });

  it('returns pending (bounded, no unbounded retry) when the wait elapses', async () => {
    const impl = stubFetch({
      orderByUid: () =>
        Response.json({ status: 'open', executedSellAmount: '0', executedBuyAmount: '0' }),
      trades: () => Response.json([]),
    });
    const res = await handleRequest(
      new Request(`https://compat.ophis.fi/sor/settlement/10/${UID}?waitSeconds=5`),
      ENV,
      deps(impl),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.settled).toBe(false);
    expect(body.pending).toBe(true);
    expect(body.ophis.pollAgainAfterSeconds).toBeGreaterThan(0);
  });

  it('rejects a malformed uid', async () => {
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/sor/settlement/10/0xbad'),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
  });
});

describe('POST /sor/assemble', () => {
  const mintedPathId = async (): Promise<string> => {
    const res = await handleRequest(post('/sor/quote/v3', quoteBody()), ENV, deps(stubFetch()));
    const body = (await res.json()) as Record<string, any>;
    return body.pathId as string;
  };

  it('rebuilds the draft from the pathId', async () => {
    const pathId = await mintedPathId();
    const res = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.transaction).toBeNull();
    expect(body.simulation).toBeNull();
    expect(body.inputTokens).toEqual([{ tokenAddress: USDC_OP, amount: '1000000000' }]);
    expect(body.outputTokens).toEqual([{ tokenAddress: WETH_OP, amount: '538126832449298940' }]);
    expect(body.ophis.order.buyAmount).toBe(EXPECTED_MIN_OUT);
    expect(body.ophis.order.receiver).toBe(USER);
    expect(body.ophis.receiverIsNotOwner).toBeUndefined();
  });

  it('honors a receiver override but flags it and keeps submit gated', async () => {
    const pathId = await mintedPathId();
    const res = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId, receiver: OTHER, simulate: true }),
      ENV,
      deps(stubFetch()),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.ophis.order.receiver.toLowerCase()).toBe(OTHER.toLowerCase());
    expect(body.ophis.receiverIsNotOwner).toBe(true);
    const codes = body.ophis.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('NON_OWNER_RECEIVER');
    expect(codes).toContain('SIMULATION_UNAVAILABLE');
  });

  it('rejects a mismatched user', async () => {
    const pathId = await mintedPathId();
    const res = await handleRequest(
      post('/sor/assemble', { userAddr: OTHER, pathId }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('USER_MISMATCH');
  });

  it('rejects expired pathIds with 410', async () => {
    const payload: PathIdPayload = {
      v: 1,
      cid: 10,
      usr: USER as PathIdPayload['usr'],
      st: USDC_OP as PathIdPayload['st'],
      bt: WETH_OP as PathIdPayload['bt'],
      ssa: '1000000000',
      sba: EXPECTED_MIN_OUT,
      qba: '538126832449298940',
      fee: '2260',
      slp: 30,
      ref: null,
      pf: null,
      qid: 9858,
      iat: NOW_S - 120,
      exp: NOW_S - 60,
    };
    const pathId = await mintPathId(payload, 'test-key');
    const res = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(410);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('PATH_ID_EXPIRED');
  });

  it('accepts pathIds signed with the previous key (rotation window)', async () => {
    const pathId = await mintedPathId();
    const rotated: Env = { COMPAT_PATHID_KEY: 'new-key', COMPAT_PATHID_KEY_PREVIOUS: 'test-key' };
    const res = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId }),
      rotated,
      deps(stubFetch()),
    );
    expect(res.status).toBe(200);
  });

  it('treats a previous-only key set as a misconfiguration (CONFIG_MISSING)', async () => {
    const pathId = await mintedPathId();
    // Current key unset, only the previous one present: a half-applied rotation.
    // It must fail as loudly as an unset key rather than quietly accept tokens.
    const halfRotated: Env = { COMPAT_PATHID_KEY_PREVIOUS: 'test-key' };
    const res = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId }),
      halfRotated,
      deps(stubFetch()),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('CONFIG_MISSING');
  });
});

describe('POST /sor/swap/v3', () => {
  it('returns quote + assembly in one call', async () => {
    const res = await handleRequest(post('/sor/swap/v3', quoteBody()), ENV, deps(stubFetch()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.quote.inAmounts).toEqual(['1000000000']);
    expect(body.assembly.transaction).toBeNull();
    expect(body.assembly.ophis.order.buyAmount).toBe(EXPECTED_MIN_OUT);
  });

  it('requires userAddr', async () => {
    const body = quoteBody();
    delete (body as Record<string, unknown>).userAddr;
    const res = await handleRequest(post('/sor/swap/v3', body), ENV, deps(stubFetch()));
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('NOT_ASSEMBLABLE');
  });
});

describe('POST /sor/submit', () => {
  const draft = () =>
    buildOrder(
      {
        chainId: 10,
        owner: USER as `0x${string}`,
        sellToken: USDC_OP as `0x${string}`,
        buyToken: WETH_OP as `0x${string}`,
        sellAmount: '1000000000',
        buyAmount: EXPECTED_MIN_OUT,
        kind: 'sell',
        slippageBips: 30,
        source: 'compat',
      },
      NOW_S,
    );

  it('rejects native Arc output before relaying', async () => {
    const { order, fullAppData } = draft();
    const onRequest = vi.fn();
    const res = await handleRequest(
      post('/sor/submit', {
        chainId: 5042,
        order: { ...order, buyToken: NATIVE_TOKEN_SENTINEL },
        signature: '0xdeadbeef',
        from: USER,
        fullAppData,
      }),
      ENV,
      deps(stubFetch({ onRequest })),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
    expect(onRequest).not.toHaveBeenCalled();
  });

  it('re-validates and relays with quoteId', async () => {
    const built = draft();
    let posted: Record<string, unknown> | null = null;
    const res = await handleRequest(
      post('/sor/submit', {
        chainId: 10,
        order: built.order,
        signature: '0xdeadbeef',
        from: USER,
        fullAppData: built.fullAppData,
        quoteId: 9858,
      }),
      ENV,
      deps(
        stubFetch({
          orders: (init) => {
            posted = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return Response.json(UID);
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.orderUid).toBe(UID);
    expect(body.ophis.statusUrl).toBe(`/sor/order-status/10/${UID}`);
    expect(posted).not.toBeNull();
    expect(posted!.appData).toBe(built.fullAppData);
    expect(posted!.appDataHash).toBe(built.appDataHash);
    expect(posted!.quoteId).toBe(9858);
    expect(posted!.signingScheme).toBe('eip712');
  });

  it.each([200, 503])('enrolls the owner after acceptance and reports enrollment HTTP %s honestly', async (status) => {
    const built = draft();
    const calls: string[] = [];
    const res = await handleRequest(post('/sor/submit', {
      chainId: 10, order: built.order, signature: '0xdeadbeef', from: USER, fullAppData: built.fullAppData,
    }), ENV, deps(stubFetch({
      onRequest: (url) => calls.push(url),
      enrollment: () => Response.json({}, { status }),
    })));
    const result = await res.json() as { orderUid: string; enrollmentWarning?: string };
    expect(res.status).toBe(200);
    expect(result.orderUid).toBe(UID);
    expect(calls.at(-1)?.toLowerCase()).toBe(`https://rebates.ophis.fi/tier/${USER.toLowerCase()}`);
    expect(Boolean(result.enrollmentWarning)).toBe(status !== 200);
  });

  it('refuses a fullAppData that does not hash to order.appData', async () => {
    const built = draft();
    const res = await handleRequest(
      post('/sor/submit', {
        chainId: 10,
        order: built.order,
        signature: '0xdeadbeef',
        from: USER,
        fullAppData: '{"tampered":true}',
      }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('APP_DATA_MISMATCH');
  });

  it('refuses a non-owner receiver without the explicit ack', async () => {
    const built = buildOrder(
      {
        chainId: 10,
        owner: USER as `0x${string}`,
        sellToken: USDC_OP as `0x${string}`,
        buyToken: WETH_OP as `0x${string}`,
        sellAmount: '1000000000',
        buyAmount: EXPECTED_MIN_OUT,
        kind: 'sell',
        slippageBips: 30,
        source: 'compat',
        unsafeCustomReceiver: OTHER as `0x${string}`,
      },
      NOW_S,
    );
    const submitBody = {
      chainId: 10,
      order: built.order,
      signature: '0xdeadbeef',
      from: USER,
      fullAppData: built.fullAppData,
    };
    const refused = await handleRequest(post('/sor/submit', submitBody), ENV, deps(stubFetch()));
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as Record<string, any>).error.code).toBe(
      'RECEIVER_NOT_ACKNOWLEDGED',
    );

    const acked = await handleRequest(
      post('/sor/submit', { ...submitBody, acceptNonOwnerReceiver: true }),
      ENV,
      deps(stubFetch()),
    );
    expect(acked.status).toBe(200);
  });
});

describe('GET /sor/order-status/{chainId}/{orderUid}', () => {
  it('maps a stalled trades body to a retryable upstream error', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      expect(milliseconds).toBe(10_000);
      return deadline.signal;
    });
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    const regularFetch = stubFetch();
    const fetchImpl: typeof fetch = async (input, init) => {
      if (!String(input).includes('/api/v1/trades')) return regularFetch(input, init);
      return new Response(new ReadableStream({
        start(controller) {
          stream = controller;
          const signal = init?.signal;
          signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          setTimeout(() => deadline.abort(new DOMException('Timed out', 'TimeoutError')), 0);
        },
      }));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        handleRequest(new Request(`https://compat.ophis.fi/sor/order-status/10/${UID}`), ENV, deps(fetchImpl)),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('stalled body ignored timeout')), 250); }),
      ]);
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('1');
      const body = await res.json() as { error: { code: string } };
      expect(body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      stream?.error(new Error('test cleanup'));
      timeout.mockRestore();
    }
  });

  it('proxies order + trades and caches for 3 seconds', async () => {
    let orderFetches = 0;
    const impl = stubFetch({
      onRequest: (url) => {
        if (url.includes('/api/v1/orders/')) orderFetches += 1;
      },
    });
    const get = () =>
      handleRequest(
        new Request(`https://compat.ophis.fi/sor/order-status/10/${UID}`),
        ENV,
        deps(impl),
      );
    const first = (await (await get()).json()) as Record<string, any>;
    expect(first.status).toBe('fulfilled');
    expect(first.txHash).toBe('0xfeed');
    expect(first.executedSellAmount).toBe('1000000000');
    const second = (await (await get()).json()) as Record<string, any>;
    expect(second.cached).toBe(true);
    expect(orderFetches).toBe(1);
  });

  it('rejects malformed uids', async () => {
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/sor/order-status/10/0x1234'),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(400);
  });
});

describe('worker plumbing', () => {
  it('serves /healthz without rate limiting', async () => {
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/healthz'),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.status).toBe('ok');
    expect(body.chains).toEqual([10, 4663, 5042]);
  });

  it('applies the per-IP rate limit on /sor/*', async () => {
    const env: Env = { ...ENV, COMPAT_RATE_LIMIT: { limit: async () => ({ success: false }) } };
    const res = await handleRequest(post('/sor/quote/v3', quoteBody()), env, deps(stubFetch()));
    expect(res.status).toBe(429);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('RATE_LIMITED');
  });

  it('authenticates the LI.FI key, shares one bucket across IPs, and keeps public limits separate', async () => {
    const key = 'ophis_lifi_' + '12'.repeat(32);
    const reserve = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const name = vi.fn().mockReturnValue('partner-id');
    const publicLimit = vi.fn().mockResolvedValue({ success: false });
    const env: Env = {
      ...ENV, LIFI_KEY_SHA256: sha256(toBytes(key)),
      LIFI_QUOTA: { idFromName: name, get: () => ({ fetch: reserve }) } as unknown as DurableObjectNamespace,
      COMPAT_RATE_LIMIT: { limit: publicLimit },
    };
    const request = (ip: string, value?: string) => {
      const req = post('/sor/quote/v3', quoteBody());
      req.headers.set('cf-connecting-ip', ip);
      if (value !== undefined) req.headers.set('x-ophis-api-key', value);
      return handleRequest(req, env, deps(stubFetch()));
    };
    expect((await request('192.0.2.1')).status).toBe(429);
    expect((await request('192.0.2.1', key.replace('12', '34'))).status).toBe(401);
    expect((await request('192.0.2.1', key)).status).toBe(200);
    reserve.mockResolvedValue(new Response(null, { status: 429 }));
    expect((await request('192.0.2.2', key)).headers.get('retry-after')).toBe('1');
    expect(name.mock.calls).toEqual([['lifi'], ['lifi']]);
    expect(publicLimit).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledTimes(2);
    reserve.mockRejectedValueOnce(new Error('quota unavailable'));
    const unavailable = await request('192.0.2.2', key);
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('retry-after')).toBe('1');
    expect(reserve).toHaveBeenCalledTimes(3);
  });

  it('caps the request body', async () => {
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/sor/quote/v3', {
        method: 'POST',
        body: `{"pad":"${'x'.repeat(70 * 1024)}"}`,
      }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(413);
  });

  it('rejects an over-cap Content-Length before buffering the body', async () => {
    // A truthful over-cap Content-Length must fail immediately; the body here is
    // small, so a 413 proves the header check fired before any read.
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/sor/quote/v3', {
        method: 'POST',
        headers: { 'content-length': String(70 * 1024) },
        body: '{}',
      }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(413);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('BODY_TOO_LARGE');
  });

  it('measures body size in bytes, not UTF-16 units', async () => {
    // Each of these emoji is 2 UTF-16 units but 4 UTF-8 bytes; ~48k of them is
    // under the cap by string length yet well over it in bytes.
    const multibyte = '\u{1F600}'.repeat(48 * 1024);
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/sor/quote/v3', {
        method: 'POST',
        body: `{"pad":"${multibyte}"}`,
      }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(413);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('BODY_TOO_LARGE');
  });

  it.each(['/sor/quote/v3', '/sor/assemble', '/sor/swap/v3', '/sor/submit'])(
    'cancels an oversized chunked body before reading the remainder on %s',
    async (path) => {
      let reads = 0;
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          reads++;
          if (reads === 1) controller.enqueue(new Uint8Array(64 * 1024 + 1));
          else controller.error(new Error('oversized body must not be drained'));
        },
        cancel() {
          cancelled = true;
          return new Promise<void>(() => {});
        },
      }, { highWaterMark: 0 });
      const res = await handleRequest(
        new Request(`https://compat.ophis.fi${path}`, {
          method: 'POST', body, duplex: 'half',
        } as RequestInit),
        ENV,
        deps(stubFetch({ onRequest: () => { throw new Error('must not call upstream'); } })),
      );
      expect(res.status).toBe(413);
      expect(cancelled).toBe(true);
      expect(reads).toBe(1);
      expect(body.locked).toBe(false);
    },
  );

  it('404s unknown routes with the endpoint list', async () => {
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/nope'),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('NOT_FOUND');
  });

  it('answers CORS preflights', async () => {
    const res = await handleRequest(
      new Request('https://compat.ophis.fi/sor/quote/v3', { method: 'OPTIONS' }),
      ENV,
      deps(stubFetch()),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });
});

// Live read-only integration against the Optimism orderbook. Quotes and builds
// only; NEVER signs or submits. Run: COMPAT_LIVE=1 pnpm --filter @ophis/compat-api test
describe.runIf(process.env.COMPAT_LIVE === '1')('live Optimism integration (read-only)', () => {
  const liveDeps: Deps = {
    fetchImpl: (...args) => fetch(...args),
    nowMs: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
  const liveEnv: Env = { COMPAT_PATHID_KEY: 'live-integration-test-key' };

  it('quote -> assemble round-trip on chain 10', async () => {
    const quoteRes = await handleRequest(
      post('/sor/quote/v3', quoteBody({ slippageLimitPercent: 0.5 })),
      liveEnv,
      liveDeps,
    );
    expect(quoteRes.status).toBe(200);
    const quote = (await quoteRes.json()) as Record<string, any>;
    expect(quote.inAmounts[0]).toBe('1000000000');
    expect(BigInt(quote.outAmounts[0])).toBeGreaterThan(0n);
    expect(quote.ophis.assemblable).toBe(true);
    expect(quote.ophis.order.receiver).toBe(USER);
    expect(quote.ophis.signing.domain.verifyingContract).toBe(
      '0x310784c7FCE12d578dA6f53460777bAc9718B859',
    );
    expect(quote.partnerFeePercent).toBe(0.01);
    expect(quote.inValues[0]).toBeGreaterThan(0);

    const assembleRes = await handleRequest(
      post('/sor/assemble', { userAddr: USER, pathId: quote.pathId }),
      liveEnv,
      liveDeps,
    );
    expect(assembleRes.status).toBe(200);
    const assembly = (await assembleRes.json()) as Record<string, any>;
    expect(assembly.transaction).toBeNull();
    expect(assembly.ophis.order.sellAmount).toBe(quote.ophis.order.sellAmount);
    expect(assembly.ophis.order.buyAmount).toBe(quote.ophis.order.buyAmount);
  }, 30_000);

  it('order-status proxies a real settled order when one exists', async () => {
    // Look up any recent order by the test account; skip silently if none.
    const res = await fetch(
      `https://optimism-mainnet.ophis.fi/api/v1/account/${USER}/orders?limit=1`,
    );
    if (!res.ok) return;
    const orders = (await res.json()) as { uid?: string }[];
    if (!Array.isArray(orders) || orders.length === 0 || !orders[0]?.uid) return;
    const statusRes = await handleRequest(
      new Request(`https://compat.ophis.fi/sor/order-status/10/${orders[0].uid}`),
      liveEnv,
      liveDeps,
    );
    expect(statusRes.status).toBe(200);
    const body = (await statusRes.json()) as Record<string, any>;
    expect(typeof body.status).toBe('string');
  }, 30_000);
});
