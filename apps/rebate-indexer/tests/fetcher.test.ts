import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Scheduling is exercised with real timing in cow-requests.test.ts.
vi.mock('../src/cow/requests.js', () => ({
  readCow: async (_url: string, request: () => Promise<Response>, parse: (r: Response) => Promise<unknown>) => parse(await request()),
}));
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';

const COW_FAKE_BASE = 'https://api.cow.fi';

const sampleTrade = (uid: string, owner: string, sell = '1000000000000000000', buy = '2500000000') => ({
  blockNumber: 35_000_000,
  logIndex: 1,
  orderUid: uid,
  owner,
  sellToken: '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1',
  buyToken:  '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83',
  sellAmount: sell,
  buyAmount: buy,
  txHash: '0x' + '11'.repeat(32),
});

const sampleOrder = (uid: string, owner: string, appCode = 'ophis') => ({
  uid,
  owner,
  sellToken: '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1',
  buyToken:  '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83',
  sellAmount: '1000000000000000000',
  buyAmount: '2500000000',
  appData: '0xabc',
  fullAppData: JSON.stringify({ appCode, metadata: { partnerFee: { recipient: '0x858f0F5eE954846D47155F5203c04aF1819eCeF8' } } }),
  creationDate: '2026-05-01T12:00:00Z',
  status: 'fulfilled',
  executedSellAmount: '1000000000000000000',
  executedBuyAmount: '2500000000',
});

// Build an order whose appData carries an arbitrary structure (for widget / referrer cases).
const orderWithAppData = (uid: string, owner: string, appDataObj: object) => ({
  uid,
  owner,
  sellToken: '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1',
  buyToken:  '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83',
  sellAmount: '1000000000000000000',
  buyAmount: '2500000000',
  appData: '0xabc',
  fullAppData: JSON.stringify(appDataObj),
  creationDate: '2026-05-01T12:00:00Z',
  status: 'fulfilled',
  executedSellAmount: '1000000000000000000',
  executedBuyAmount: '2500000000',
});
// A real Ophis Volume partner fee: recipient = the Ophis Safe + a flat volume bps (reads as
// volumeFeeBps > 0), which the widget-fallback attribution now requires.
const OPHIS_FEE = { recipient: '0x858f0F5eE954846D47155F5203c04aF1819eCeF8', bps: 5 };

// Hoisted to the top level (vitest 4 warns — and will error in a future version —
// if vi.hoisted() is nested inside describe()). It still executes before imports.
const handlers = vi.hoisted(() => ({
  trades: vi.fn(),
  order: vi.fn(),
  blockTime: vi.fn(),
}));

describe('fetcher.fetchChainTrades', () => {
  const server = setupServer(
    http.get(`${COW_FAKE_BASE}/xdai/api/v2/trades`, () => HttpResponse.json(handlers.trades())),
    http.get(`${COW_FAKE_BASE}/xdai/api/v1/orders/:uid`, ({ params }) =>
      HttpResponse.json(handlers.order(params.uid))),
  );
  beforeEach(() => {
    process.env.COW_API_BASE = COW_FAKE_BASE;
    server.listen();
  });
  afterEach(() => {
    server.resetHandlers();
    server.close();
  });

  it('skips trades whose order has appCode != ophis/greg', async () => {
    const ophisUid = '0x' + '0a'.repeat(56);
    const otherUid = '0x' + '0b'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(ophisUid, '0xa'.padEnd(42, '0')), sampleTrade(otherUid, '0xb'.padEnd(42, '0'))]);
    handlers.order.mockImplementation((uid: string) => uid === ophisUid
      ? sampleOrder(ophisUid, '0xa'.padEnd(42, '0'), 'ophis')
      : sampleOrder(otherUid, '0xb'.padEnd(42, '0'), 'someoneelse'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, '0xa'.padEnd(42, '0') as `0x${string}`, {});
    expect(rows.map((r) => r.tradeUid)).toEqual([ophisUid]);
    expect(rows[0]!.appCode).toBe('ophis');
    // block_timestamp now comes from the order's creationDate.
    expect(rows[0]!.blockTimestamp.toISOString()).toBe('2026-05-01T12:00:00.000Z');
  });

  it('caches resolved unrelated orders and never looks up their settlement blocks', async () => {
    const uid = ('0x' + 'de'.repeat(56)) as `0x${string}`;
    const owner = ('0x' + 'aa'.repeat(20)) as `0x${string}`;
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockClear().mockReturnValue(sampleOrder(uid, owner, 'unrelated'));
    const cache = new Set<string>();
    const getSettlementTimestamp = vi.fn();
    const deps = {
      defillamaFills: [], getSettlementTimestamp,
      isNonOphisOrder: (_chainId: number, id: string) => cache.has(id),
      markNonOphisOrder: async (_chainId: number, id: string) => { cache.add(id); },
    };
    const { fetchChainTrades } = await import('../src/fetcher.js');
    await fetchChainTrades(100, owner, deps);
    await fetchChainTrades(100, owner, deps);
    expect(handlers.order).toHaveBeenCalledTimes(1);
    expect(getSettlementTimestamp).not.toHaveBeenCalled();
  });

  it('persists earlier trades when a later order lookup fails', async () => {
    const owner = ('0x' + 'ab'.repeat(20)) as `0x${string}`;
    const uid = '0x' + 'ed'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(uid, owner), sampleTrade('0x' + 'ef'.repeat(56), owner)]);
    handlers.order.mockImplementation((id: string) => {
      if (id !== uid) throw new Error('source failed');
      return sampleOrder(uid, owner);
    });
    const persistPage = vi.fn(async (_rows: import('../src/fetcher.js').PendingTrade[]) => {});
    const { fetchChainTrades } = await import('../src/fetcher.js');
    await expect(fetchChainTrades(100, owner, { persistPage })).rejects.toThrow();
    expect(persistPage).toHaveBeenCalledTimes(1);
    expect(persistPage.mock.calls[0]![0].map(r => r.tradeUid)).toEqual([uid]);
  });

  it.each([undefined, '{', '[]'])('keeps scanning past unresolved appData %s and retries it later', async (fullAppData) => {
    const owner = ('0x' + 'aa'.repeat(20)) as `0x${string}`;
    const badUid = '0x' + 'ec'.repeat(56);
    const goodUid = '0x' + 'ed'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(badUid, owner), sampleTrade(goodUid, owner)]);
    handlers.order.mockImplementation((uid: string) => ({
      ...sampleOrder(uid, owner, 'ophis'),
      ...(uid === badUid ? { fullAppData } : {}),
    }));
    const persistPage = vi.fn(async (_rows: import('../src/fetcher.js').PendingTrade[]) => {});
    const markNonOphisOrder = vi.fn();
    const { fetchChainTrades } = await import('../src/fetcher.js');
    await expect(fetchChainTrades(100, owner, { persistPage, markNonOphisOrder })).rejects.toThrow('unresolved');
    expect(persistPage.mock.calls[0]![0].map(row => row.tradeUid)).toEqual([goodUid]);
    expect(markNonOphisOrder).not.toHaveBeenCalled();
    handlers.order.mockImplementation((uid: string) => sampleOrder(uid, owner, 'ophis'));
    expect((await fetchChainTrades(100, owner, {})).map(row => row.tradeUid)).toEqual([badUid, goodUid]);
  });

  it.each([
    ['2023-08-04T15:38:55Z', false, true],
    ['2026-01-01T00:00:00Z', false, false],
    ['2023-08-04T15:38:55Z', true, false],
    ['invalid', false, false],
  ] as const)('checks the actual settlement before excluding an old order (%s, partial %s)', async (at, partiallyFillable, exclude) => {
    const owner = `0x${'ab'.repeat(20)}` as const;
    const uid = '0x' + 'ff'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue({ ...sampleOrder(uid, owner), creationDate: '2023-08-04T15:38:30Z',
      fullAppData: null, partiallyFillable });
    const markNonOphisOrder = vi.fn();
    const deferAppData = vi.fn();
    const getSettlementTimestamp = vi.fn(async () => new Date(at));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    expect(await fetchChainTrades(100, owner, { markNonOphisOrder, deferAppData, getSettlementTimestamp })).toEqual([]);
    if (!partiallyFillable) expect(getSettlementTimestamp).toHaveBeenCalledWith(100, 35_000_000n);
    expect(markNonOphisOrder).toHaveBeenCalledTimes(exclude ? 1 : 0);
    expect(deferAppData).toHaveBeenCalledTimes(exclude ? 0 : 1);
  });

  it.each([false, true, undefined])('dates only a confirmed single fill during metadata retry (partial %s)', async (partiallyFillable) => {
    const orderUid = ('0x' + 'da'.repeat(56)) as `0x${string}`;
    const owner = '0x' + 'aa'.repeat(20);
    const settled = new Date('2026-05-02T00:00:01Z');
    handlers.trades.mockReturnValue([sampleTrade(orderUid, owner)]);
    handlers.order.mockReturnValue({ ...sampleOrder(orderUid, owner), fullAppData: null, partiallyFillable });
    const deferAppData = vi.fn();
    const { fetchChainTrades } = await import('../src/fetcher.js');
    await expect(fetchChainTrades(100, { orderUid, expectedFills: ['35000000:1'] },
      { deferAppData, getSettlementTimestamp: async () => settled })).rejects.toThrow('Order appData unavailable');
    if (partiallyFillable === false) {
      expect(deferAppData).toHaveBeenCalledWith({ chainId: 100, tradeUid: orderUid, blockNumber: 35000000n, logIndex: 1 }, settled);
    } else expect(deferAppData).not.toHaveBeenCalled();
  });

  it.each(['0', '1'])('skips a legacy appData sentinel %s without blocking the chain', async (sentinel) => {
    const uid = '0x' + 'da'.repeat(56);
    const owner = ('0x' + 'aa'.repeat(20)) as `0x${string}`;
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue({ ...sampleOrder(uid, owner), fullAppData: null, appData: `0x${'0'.repeat(63)}${sentinel}` });
    const markNonOphisOrder = vi.fn();
    const { fetchChainTrades } = await import('../src/fetcher.js');
    expect(await fetchChainTrades(100, owner, { markNonOphisOrder })).toEqual([]);
    expect(markNonOphisOrder).toHaveBeenCalledWith(100, uid);
  });

  it('resolves missing fullAppData through another hash-verified CoW store', async () => {
    const uid = '0x' + 'db'.repeat(56);
    const owner = ('0x' + 'aa'.repeat(20)) as `0x${string}`;
    const order = sampleOrder(uid, owner);
    const { keccak256, stringToHex } = await import('viem');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue({ ...order, fullAppData: null, appData: keccak256(stringToHex(order.fullAppData)) });
    server.use(
      http.get(`${COW_FAKE_BASE}/xdai/api/v1/app_data/:hash`, () => new HttpResponse(null, { status: 404 })),
      http.get(`${COW_FAKE_BASE}/mainnet/api/v1/app_data/:hash`, () => HttpResponse.json({ fullAppData: order.fullAppData })),
    );
    const { fetchChainTrades } = await import('../src/fetcher.js');
    expect((await fetchChainTrades(100, owner, {})).map(row => row.tradeUid)).toEqual([uid]);
  });

  it('caps a post-cutover custom Ophis flat fee at the 1 bp affiliate base', async () => {
    const uid = '0x' + '7a'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue({
      ...orderWithAppData(uid, owner, { appCode: 'ophis', metadata: { partnerFee: OPHIS_FEE } }),
      creationDate: '2026-08-11T12:45:00.000Z',
    });

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows[0]?.volumeFeeBps).toBe(1);
    expect(rows[0]?.undecodedFeeFallbackBps).toBe(1);
  });

  it('preserves every partial fill with its settlement block timestamp for DefiLlama', async () => {
    const uid = '0x' + '0c'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([
      { ...sampleTrade(uid, owner, '400', '800'), blockNumber: 100, logIndex: 3 },
      { ...sampleTrade(uid, owner, '600', '1200'), blockNumber: 200, logIndex: 7 },
    ]);
    handlers.order.mockReturnValue({
      ...orderWithAppData(uid, owner, { appCode: 'ophis', metadata: { partnerFee: OPHIS_FEE } }),
      executedSellAmount: '1000',
      executedBuyAmount: '2000',
    });
    const defillamaFills: import('../src/fetcher.js').PendingDefiLlamaFill[] = [];
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {
      defillamaFills,
      hasDefiLlamaFill: async () => false,
      getSettlementTimestamp: async (_chainId, blockNumber) => new Date(Number(blockNumber) * 1000),
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]!.sellAmount).toBe(1000n); // rebate ledger remains one order-total row
    expect(defillamaFills).toMatchObject([
      { blockNumber: 100n, logIndex: 3, sellAmount: 400n, volumeFeeBps: 5, assessedFeeBps: null, feeVerified: true, userSource: 'owner' },
      { blockNumber: 200n, logIndex: 7, sellAmount: 600n, volumeFeeBps: 5, assessedFeeBps: null, feeVerified: true },
    ]);
    expect(defillamaFills.map((fill) => fill.settlementTimestamp.toISOString())).toEqual([
      '1970-01-01T00:01:40.000Z',
      '1970-01-01T00:03:20.000Z',
    ]);
  });

  it('persists an explicit assessed zero for verified zero-fee hosted fills', async () => {
    const uid = '0x' + '6a'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, { appCode: 'ophis', metadata: {} }));
    const defillamaFills: import('../src/fetcher.js').PendingDefiLlamaFill[] = [];
    const { fetchChainTrades } = await import('../src/fetcher.js');

    await fetchChainTrades(100, owner as `0x${string}`, {
      defillamaFills,
      hasDefiLlamaFill: async () => false,
      getSettlementTimestamp: async () => new Date('2026-08-26T22:32:23Z'),
    });

    expect(defillamaFills).toMatchObject([
      { volumeFeeBps: 0, assessedFeeBps: '0.00000000', feeVerified: true },
    ]);
  });

  it('keeps verified zero-base sovereign fills pending for improvement assessment', async () => {
    const { verifiedHostedZeroAssessment } = await import('../src/fetcher.js');
    expect(verifiedHostedZeroAssessment(100, 0)).toBe('0.00000000');
    expect(verifiedHostedZeroAssessment(10, 0)).toBeNull();
    expect(verifiedHostedZeroAssessment(130, 0)).toBeNull();
    expect(verifiedHostedZeroAssessment(4663, 0)).toBeNull();
  });

  it('records a settled reporting fill while its partially-fillable order remains open', async () => {
    const uid = '0x' + '0d'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([{ ...sampleTrade(uid, owner), blockNumber: 321, logIndex: 4 }]);
    handlers.order.mockReturnValue({
      ...orderWithAppData(uid, owner, { appCode: 'ophis', metadata: { partnerFee: OPHIS_FEE } }),
      status: 'open',
    });
    const defillamaFills: import('../src/fetcher.js').PendingDefiLlamaFill[] = [];
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {
      defillamaFills,
      hasDefiLlamaFill: async () => false,
      getSettlementTimestamp: async () => new Date('2026-08-01T12:00:00Z'),
    });

    expect(rows).toEqual([]); // aggregate rebate row remains terminal-only
    expect(defillamaFills).toHaveLength(1);
    expect(defillamaFills[0]).toMatchObject({ blockNumber: 321n, logIndex: 4, tradeUid: uid });
  });

  it('does not request a reporting timestamp for Sepolia fills', async () => {
    const uid = '0x' + '0e'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    const getSettlementTimestamp = vi.fn();
    const defillamaFills: import('../src/fetcher.js').PendingDefiLlamaFill[] = [];
    const { fetchChainTrades } = await import('../src/fetcher.js');
    // Use a dedicated Sepolia handler because the suite's default MSW routes Gnosis.
    server.use(
      http.get(`${COW_FAKE_BASE}/sepolia/api/v2/trades`, () => HttpResponse.json([sampleTrade(uid, owner)])),
      http.get(`${COW_FAKE_BASE}/sepolia/api/v1/orders/:uid`, () => HttpResponse.json(sampleOrder(uid, owner))),
    );
    await fetchChainTrades(11155111, owner as `0x${string}`, { defillamaFills, getSettlementTimestamp });

    expect(getSettlementTimestamp).not.toHaveBeenCalled();
    expect(defillamaFills).toEqual([]);
  });

  it('indexes Ophis orders regardless of appCode casing (case-insensitive; stores lowercase)', async () => {
    // Regression: the widget/MCP and the frontend fallback emit appCode 'Ophis' (capital). A
    // case-sensitive match would drop these orders and silently forfeit their rebates.
    const upperUid = '0x' + '1c'.repeat(56);
    const gregUid = '0x' + '1d'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(upperUid, owner), sampleTrade(gregUid, owner)]);
    handlers.order.mockImplementation((uid: string) => uid === upperUid
      ? sampleOrder(upperUid, owner, 'Ophis') // widget/MCP/frontend-fallback casing
      : sampleOrder(gregUid, owner, 'GREG'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows.map((r) => r.tradeUid).sort()).toEqual([upperUid, gregUid].sort());
    // stored normalized to lowercase so downstream grouping/typing stays consistent
    expect(rows.map((r) => r.appCode).sort()).toEqual(['greg', 'ophis']);
  });

  // ---- eth-flow attribution: owner = the Ophis eth-flow contract, real trader = receiver ----
  // Detection is owner-based (the Ophis eth-flow contract address), so it is chain-agnostic;
  // these run on the mocked chain-100 endpoints to validate the attribution logic.
  const OP_ETHFLOW = '0x764fe4aa1ff493cf39931c7923c8ff5837596504'; // Optimism Ophis eth-flow contract
  const orderWithReceiver = (uid: string, owner: string, receiver: string | null, appCode = 'ophis') => ({
    uid,
    owner,
    receiver,
    sellToken: '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1',
    buyToken: '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83',
    sellAmount: '1000000000000000000',
    buyAmount: '2500000000',
    appData: '0xabc',
    fullAppData: JSON.stringify({ appCode, metadata: { partnerFee: OPHIS_FEE } }),
    creationDate: '2026-05-01T12:00:00Z',
    status: 'fulfilled',
    executedSellAmount: '1000000000000000000',
    executedBuyAmount: '2500000000',
  });

  it('attributes an eth-flow trade (owner = the Ophis eth-flow contract) to the order receiver, not the contract', async () => {
    const uid = '0x' + 'e0'.repeat(56);
    const user = '0xc'.padEnd(42, '0'); // the real trader (eth-flow receiver)
    handlers.trades.mockReturnValue([sampleTrade(uid, OP_ETHFLOW)]);
    handlers.order.mockImplementation(() => orderWithReceiver(uid, OP_ETHFLOW, user, 'ophis'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, OP_ETHFLOW as `0x${string}`, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.wallet).toBe(user); // attributed to the receiver, NOT the eth-flow contract
    expect(rows[0]!.wallet).not.toBe(OP_ETHFLOW);
  });

  it('attributes a non-eth-flow trade to its on-chain owner (receiver ignored)', async () => {
    const uid = '0x' + 'e1'.repeat(56);
    const owner = '0xb'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockImplementation(() => orderWithReceiver(uid, owner, '0xc'.padEnd(42, '0'), 'ophis'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.wallet).toBe(owner); // a normal order keeps owner, ignores receiver
  });

  it('skips an eth-flow trade with no usable receiver rather than crediting the contract', async () => {
    const uid = '0x' + 'e2'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(uid, OP_ETHFLOW)]);
    handlers.order.mockImplementation(() => orderWithReceiver(uid, OP_ETHFLOW, null, 'ophis'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, OP_ETHFLOW as `0x${string}`, {});
    expect(rows).toHaveLength(0); // no usable receiver -> skipped, the contract is never credited
  });

  it('skips an eth-flow trade whose receiver is the zero address (same guard as repair/routerTrades)', async () => {
    const uid = '0x' + 'e5'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(uid, OP_ETHFLOW)]);
    handlers.order.mockImplementation(() => orderWithReceiver(uid, OP_ETHFLOW, '0x' + '00'.repeat(20), 'ophis'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, OP_ETHFLOW as `0x${string}`, {});
    expect(rows).toHaveLength(0);
  });

  it('skips an eth-flow trade whose receiver is itself an eth-flow contract (never re-credits the router)', async () => {
    const uid = '0x' + 'e3'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(uid, OP_ETHFLOW)]);
    // degenerate order with receiver == the eth-flow contract: must NOT attribute back to it
    handlers.order.mockImplementation(() => orderWithReceiver(uid, OP_ETHFLOW, OP_ETHFLOW, 'ophis'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, OP_ETHFLOW as `0x${string}`, {});
    expect(rows).toHaveLength(0);
  });

  it('attributes a shared canonical CoW eth-flow trade listed under the trader to the receiver at insert time', async () => {
    // CoW's GET /trades?owner=W lists eth-flow orders by their on-chain SENDER W, with the
    // payload owner = the SHARED canonical router. The API path therefore does see the
    // canonical contract as an owner; with the narrow Ophis-only owner set these rows were
    // stored with wallet = the router until the nightly repair (2026-09-08: three live rows,
    // $5.8k, credited to a contract for up to 24h). Rebate row AND DefiLlama fill must both
    // carry the receiver from the first insert.
    const CANONICAL = '0xba3cb449bd2b4adddbc894d8697f5170800eadec';
    const uid = '0x' + 'e4'.repeat(56);
    const user = '0xd'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, CANONICAL)]);
    handlers.order.mockImplementation(() => orderWithReceiver(uid, CANONICAL, user, 'ophis'));
    const defillamaFills: import('../src/fetcher.js').PendingDefiLlamaFill[] = [];

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, user as `0x${string}`, {
      defillamaFills,
      hasDefiLlamaFill: async () => false,
      getSettlementTimestamp: async () => new Date('2026-09-08T10:04:16Z'),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.wallet).toBe(user);
    expect(rows[0]!.wallet).not.toBe(CANONICAL);
    expect(defillamaFills).toMatchObject([{ userAddress: user, userSource: 'receiver' }]);
  });

  it('credits an eth-flow trade to onchainUser (the payer), not the receiver, when they differ', async () => {
    // A native-ETH sell routed to a bridge (e.g. NEAR intents) has receiver = the
    // bridge DEPOSIT address; CoW's onchainUser is the EOA that paid. Production
    // 2026-08-26: a $1,404 mainnet order was credited to the deposit address, which
    // then ranked #3 on the leaderboard and was issued the trade-reward ticket.
    const CANONICAL = '0xba3cb449bd2b4adddbc894d8697f5170800eadec';
    const uid = '0x' + 'e6'.repeat(56);
    const payer = '0xd'.padEnd(42, '0');
    const deposit = '0xe'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, CANONICAL)]);
    handlers.order.mockImplementation(() => ({ ...orderWithReceiver(uid, CANONICAL, deposit, 'ophis'), onchainUser: payer }));
    const defillamaFills: import('../src/fetcher.js').PendingDefiLlamaFill[] = [];

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, payer as `0x${string}`, {
      defillamaFills,
      hasDefiLlamaFill: async () => false,
      getSettlementTimestamp: async () => new Date('2026-08-26T18:11:47Z'),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.wallet).toBe(payer);
    expect(defillamaFills).toMatchObject([{ userAddress: payer, userSource: 'onchain_user' }]);
  });

  it('recognizes a widget order via metadata.widget.appCode and attributes the top-level appCode as the integrator referral', async () => {
    // Widget embeds promote the integrator's appCode to the top level and demote 'ophis' to
    // metadata.widget.appCode. The order must still be recognized, and the integrator earns via
    // their top-level appCode (registered as a ref code).
    const uid = '0x' + '2a'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'acme-dapp',
      metadata: { widget: { appCode: 'ophis' }, partnerFee: OPHIS_FEE },
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.appCode).toBe('ophis'); // stored as the matched Ophis code
    expect(rows[0]!.appdataRefCode).toBe('acme-dapp');
  });

  it('prefers an explicit ophisReferrer over the widget top-level appCode', async () => {
    const uid = '0x' + '2b'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'acme-dapp',
      metadata: { widget: { appCode: 'ophis' }, ophisReferrer: { code: 'realref' }, partnerFee: OPHIS_FEE },
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows[0]!.appdataRefCode).toBe('realref');
  });

  it('captures a basket_id passthrough from metadata.ophisBasket.id (no fee gate)', async () => {
    // A basket leg carries metadata.ophisBasket.id (32-hex). It is a pure analytics
    // passthrough: attributed regardless of the volume fee, unlike the referral code.
    const uid = '0x' + '3c'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    const basketId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'ophis',
      metadata: { ophisBasket: { id: basketId, leg: 2, legs: 6 }, partnerFee: OPHIS_FEE },
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.basketId).toBe(basketId);
  });

  it('leaves basket_id NULL for a non-basket order and drops a malformed id', async () => {
    const owner = '0xa'.padEnd(42, '0');
    // No ophisBasket marker -> null.
    const plainUid = '0x' + '3d'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(plainUid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(plainUid, owner, {
      appCode: 'ophis',
      metadata: { partnerFee: OPHIS_FEE },
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const plain = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(plain[0]!.basketId).toBeNull();

    // Malformed id (uppercase / wrong length) -> dropped to null, not stored.
    const badUid = '0x' + '3e'.repeat(56);
    handlers.trades.mockReturnValue([sampleTrade(badUid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(badUid, owner, {
      appCode: 'ophis',
      metadata: { ophisBasket: { id: 'NOT-HEX', leg: 1, legs: 1 }, partnerFee: OPHIS_FEE },
    }));
    const bad = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(bad[0]!.basketId).toBeNull();
  });

  it('does NOT attribute an ophisReferrer code when no real Ophis volume fee was paid (forged / zero-fee)', async () => {
    // Symmetric with the widget-arm gate: a recognized order carrying ophisReferrer.code but NO
    // volume bps reads as volumeFeeBps = 0, so the ophisReferrer arm must NOT attribute either —
    // closing the surplus/PI-NULL retail-COALESCE forge on the explicit-referrer path too.
    const uid = '0x' + '2f'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'ophis',
      metadata: { ophisReferrer: { code: 'realref' }, partnerFee: { recipient: OPHIS_FEE.recipient } }, // recipient, no bps
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows).toHaveLength(1); // recognized via top-level appCode (trader volume still tracked)
    expect(rows[0]!.appCode).toBe('ophis');
    expect(rows[0]!.appdataRefCode).toBeNull(); // ophisReferrer gated out by volumeFeeBps = 0
  });

  it('does NOT attribute an ophisReferrer code on a surplus/PI fee shape (volumeFeeBps = NULL — the accepted asymmetry)', async () => {
    // The load-bearing NULL case: a valid surplus/price-improvement partnerFee to the Ophis
    // recipient reads volumeFeeBps = NULL (the volume-derived indexer can't price it). Gate A
    // intentionally DROPS it on the attribution path (Ophis never emits surplus/PI, so a NULL on a
    // fresh order is forge-or-unprocessed), while the trader-volume matview KEEPS NULL. This pins
    // that the explicit-referrer arm excludes NULL, not just 0.
    const uid = '0x' + '30'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'ophis',
      metadata: {
        ophisReferrer: { code: 'realref' },
        partnerFee: { surplusBps: 10, maxVolumeBps: 50, recipient: OPHIS_FEE.recipient }, // surplus/PI -> NULL
      },
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows).toHaveLength(1); // recognized
    expect(rows[0]!.volumeFeeBps).toBeNull(); // surplus/PI reads NULL
    expect(rows[0]!.appdataRefCode).toBeNull(); // Gate A excludes NULL on the attribution path
  });

  it('does not treat the reserved Ophis appCode as a referral for a non-overridden widget order', async () => {
    const uid = '0x' + '2c'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'ophis', // integrator did not override -> Ophis default
      metadata: { widget: { appCode: 'ophis' }, partnerFee: OPHIS_FEE },
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows[0]!.appCode).toBe('ophis');
    expect(rows[0]!.appdataRefCode).toBeNull();
  });

  it('recognizes a widget order but drops an invalid top-level appCode as the referral candidate', async () => {
    const uid = '0x' + '2d'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'Acme Dapp!', // spaces + punctuation -> fails the ref-code grammar
      metadata: { widget: { appCode: 'ophis' }, partnerFee: OPHIS_FEE },
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows).toHaveLength(1); // still recognized via widget.appCode
    expect(rows[0]!.appCode).toBe('ophis');
    expect(rows[0]!.appdataRefCode).toBeNull();
  });

  it('does NOT attribute the widget appCode when no real Ophis volume fee was paid (forged / zero-fee)', async () => {
    // Security regression: a forged widget order (widget.appCode='ophis', top-level = a would-be
    // registered code) carrying the Ophis recipient but NO volume bps reads as volumeFeeBps = 0, so
    // the fallback must NOT attribute — a referral can't earn a share of a fee that was never paid.
    const uid = '0x' + '2e'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([sampleTrade(uid, owner)]);
    handlers.order.mockReturnValue(orderWithAppData(uid, owner, {
      appCode: 'acme-dapp',
      metadata: { widget: { appCode: 'ophis' }, partnerFee: { recipient: OPHIS_FEE.recipient } }, // recipient, no bps
    }));
    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    expect(rows).toHaveLength(1); // recognized via widget.appCode (trader volume still tracked)
    expect(rows[0]!.appCode).toBe('ophis');
    expect(rows[0]!.appdataRefCode).toBeNull(); // no confirmed Ophis volume fee -> no integrator attribution
  });

  it('paginates until the API returns fewer than limit rows', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => sampleTrade('0x' + i.toString(16).padStart(112, '0'), '0xa'.padEnd(42, '0')));
    const page2 = Array.from({ length: 17 },   (_, i) => sampleTrade('0x' + (1000 + i).toString(16).padStart(112, '0'), '0xa'.padEnd(42, '0')));
    let call = 0;
    handlers.trades.mockImplementation(() => (call++ === 0 ? page1 : page2));
    handlers.order.mockImplementation((uid: string) => sampleOrder(uid, '0xa'.padEnd(42, '0'), 'ophis'));

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, '0xa'.padEnd(42, '0') as `0x${string}`, {});
    expect(rows).toHaveLength(1017);
  });

  it('records terminal orders (fulfilled/cancelled/expired) with executed amounts, skips active ones', async () => {
    const fulfilledUid = '0x' + '0e'.repeat(56);
    const cancelledUid = '0x' + '0f'.repeat(56);
    const openUid = '0x' + '1a'.repeat(56);
    const owner = '0xa'.padEnd(42, '0');
    handlers.trades.mockReturnValue([
      sampleTrade(fulfilledUid, owner, '1'), // fill amount '1' differs from executed total
      sampleTrade(cancelledUid, owner, '1'),
      sampleTrade(openUid, owner, '1'),
    ]);
    handlers.order.mockImplementation((uid: string) => {
      const base = sampleOrder(uid, owner, 'ophis');
      if (uid === fulfilledUid) return { ...base, status: 'fulfilled', executedSellAmount: '9999', executedBuyAmount: '8888' };
      if (uid === cancelledUid) return { ...base, status: 'cancelled', executedSellAmount: '500', executedBuyAmount: '400' }; // partial fill, then cancelled
      return { ...base, status: 'open' }; // still active
    });

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    const byUid = Object.fromEntries(rows.map((r) => [r.tradeUid, r]));
    expect(Object.keys(byUid).sort()).toEqual([cancelledUid, fulfilledUid].sort()); // 'open' skipped
    expect(byUid[fulfilledUid]!.sellAmount).toBe(9999n); // executed total, not the fill's '1'
    expect(byUid[fulfilledUid]!.buyAmount).toBe(8888n);
    expect(byUid[cancelledUid]!.sellAmount).toBe(500n); // partial settled volume of a cancelled order is counted
  });

  it('extracts + clamps appData partnerFee.volumeBps per trade (5/10/1, inflated->retail, absent->null, array shape)', async () => {
    const owner = '0xa'.padEnd(42, '0');
    const REC = '0x858f0F5eE954846D47155F5203c04aF1819eCeF8';
    const mk = (n: number): string => '0x' + n.toString(16).padStart(112, '0');
    const ATTACKER = '0x' + 'de'.repeat(20);
    const uids = {
      sdk: mk(0x51), retail: mk(0x52), stable: mk(0x53),
      inflated: mk(0x54), absent: mk(0x55), arr: mk(0x56), zero: mk(0x57),
      decoy: mk(0x58), wrongRecipient: mk(0x59),
      legacyBps: mk(0x5a), surplusNotVolume: mk(0x5b), piNotVolume: mk(0x5c),
      cappedBps: mk(0x5d), cappedVolumeBps: mk(0x5e), bothAliases: mk(0x5f),
      malformedSurplus: mk(0x60), mixedSurplusVolume: mk(0x61),
    };
    handlers.trades.mockReturnValue(Object.values(uids).map((u) => sampleTrade(u, owner)));
    const withFee = (uid: string, pf: unknown) => ({
      ...sampleOrder(uid, owner, 'ophis'),
      fullAppData: JSON.stringify({ appCode: 'ophis', metadata: { partnerFee: pf } }),
    });
    handlers.order.mockImplementation((uid: string) => {
      switch (uid) {
        case uids.sdk: return withFee(uid, { volumeBps: 5, recipient: REC });
        case uids.retail: return withFee(uid, { volumeBps: 10, recipient: REC });
        case uids.stable: return withFee(uid, { volumeBps: 1, recipient: REC });
        case uids.inflated: return withFee(uid, { volumeBps: 50, recipient: REC }); // crafted -> clamp to 10
        case uids.absent: return withFee(uid, { recipient: REC }); // no volumeBps -> 0 (no Ophis fee; NOT retail default)
        case uids.arr: return withFee(uid, [{ volumeBps: 5, recipient: REC }]); // array partnerFee shape
        case uids.zero: return withFee(uid, { volumeBps: 0, recipient: REC }); // <1 -> 0
        // DECOY: attacker entry first (higher bps), real Ophis entry second. Must
        // ignore the decoy and use the Ophis-recipient rate (5).
        case uids.decoy: return withFee(uid, [{ volumeBps: 10, recipient: ATTACKER }, { volumeBps: 5, recipient: REC }]);
        // Fee paid to a non-Ophis recipient only -> not our fee -> 0 (NOT the retail default).
        case uids.wrongRecipient: return withFee(uid, { volumeBps: 5, recipient: ATTACKER });
        // Legacy Volume shape { bps } (no volumeBps) -> backend maps to Volume -> read it.
        case uids.legacyBps: return withFee(uid, { bps: 5, recipient: REC });
        // A VALID surplus / price-improvement Ophis fee: real fee, but the volume-
        // derived indexer can't compute it -> null (retail default), NOT 0.
        case uids.surplusNotVolume: return withFee(uid, { surplusBps: 10, maxVolumeBps: 50, recipient: REC });
        case uids.piNotVolume: return withFee(uid, { priceImprovementBps: 2500, maxVolumeBps: 50, recipient: REC });
        // Capped { bps, maxVolumeBps } / { volumeBps, maxVolumeBps } are NOT flat Volume
        // fees (the backend Errs on them) -> credit zero (0), not the retail default.
        case uids.cappedBps: return withFee(uid, { bps: 5, maxVolumeBps: 50, recipient: REC });
        case uids.cappedVolumeBps: return withFee(uid, { volumeBps: 5, maxVolumeBps: 50, recipient: REC });
        // Both volumeBps AND legacy bps present -> matches no backend Volume arm -> 0.
        case uids.bothAliases: return withFee(uid, { volumeBps: 5, bps: 10, recipient: REC });
        // MALFORMED surplus-ish shapes (backend-rejected) -> 0, NOT the retail default:
        // missing maxVolumeBps, and surplus mixed with a volume rate.
        case uids.malformedSurplus: return withFee(uid, { surplusBps: 10, recipient: REC });
        case uids.mixedSurplusVolume: return withFee(uid, { surplusBps: 10, volumeBps: 5, maxVolumeBps: 50, recipient: REC });
        default: return sampleOrder(uid, owner, 'ophis');
      }
    });

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    const byUid = Object.fromEntries(rows.map((r) => [r.tradeUid, r.volumeFeeBps]));
    expect(byUid[uids.sdk]).toBe(5);
    expect(byUid[uids.retail]).toBe(10);
    expect(byUid[uids.stable]).toBe(1);
    expect(byUid[uids.inflated]).toBe(10); // clamped to the retail ceiling: can't inflate the rebate base
    expect(byUid[uids.arr]).toBe(5);
    expect(byUid[uids.decoy]).toBe(5); // decoy entry ignored; only the Ophis-recipient fee counts
    expect(byUid[uids.legacyBps]).toBe(5); // legacy { bps } Volume shape read
    // A VALID surplus/PI Ophis fee -> null (real fee, can't compute -> retail default).
    expect(byUid[uids.surplusNotVolume]).toBeNull();
    expect(byUid[uids.piNotVolume]).toBeNull();
    // NO settled Ophis fee at all -> 0 (credit zero), NOT null (which would COALESCE
    // to the retail default and over-credit a fee that was never collected).
    expect(byUid[uids.absent]).toBe(0); // Ophis recipient but no volumeBps/bps
    expect(byUid[uids.zero]).toBe(0); // volumeBps:0 (< 1)
    expect(byUid[uids.wrongRecipient]).toBe(0); // fee not to Ophis
    expect(byUid[uids.cappedBps]).toBe(0); // { bps, maxVolumeBps } rejected by backend
    expect(byUid[uids.cappedVolumeBps]).toBe(0); // { volumeBps, maxVolumeBps } rejected
    expect(byUid[uids.bothAliases]).toBe(0); // { volumeBps, bps } matches no backend arm
    expect(byUid[uids.malformedSurplus]).toBe(0); // surplus w/o maxVolumeBps: rejected -> 0, not retail
    expect(byUid[uids.mixedSurplusVolume]).toBe(0); // surplus + volume mixed: rejected -> 0
  });

  it('decodes the integrator OWN-fee from a stacked partnerFee array (the non-Ophis entry) and clamps it', async () => {
    // Own-fee stacking: an integrator puts THEIR OWN recipient entry next to the Ophis
    // base entry in the partnerFee array. The fetcher must decode that non-Ophis entry
    // into ownFeeBps + ownFeeRecipient (reporting-only, for GET /earnings/:appCode)
    // WITHOUT disturbing the Ophis fee (volumeFeeBps, read from the Ophis-recipient entry).
    const owner = '0xa'.padEnd(42, '0');
    const OPHIS = '0x858f0F5eE954846D47155F5203c04aF1819eCeF8'; // the Ophis Safe (base fee)
    const INTEGRATOR = '0x' + 'c1'.repeat(20); // the integrator's own-fee recipient
    const mk = (n: number): string => '0x' + n.toString(16).padStart(112, '0');
    const uids = { stacked: mk(0x71), ophisOnly: mk(0x72), inflated: mk(0x73), single: mk(0x74) };
    handlers.trades.mockReturnValue(Object.values(uids).map((u) => sampleTrade(u, owner)));
    const withFee = (uid: string, pf: unknown) => ({
      ...sampleOrder(uid, owner, 'ophis'),
      fullAppData: JSON.stringify({ appCode: 'ophis', metadata: { partnerFee: pf } }),
    });
    handlers.order.mockImplementation((uid: string) => {
      switch (uid) {
        // Ophis base entry + the integrator's stacked own entry -> own-fee 25 bps to INTEGRATOR.
        case uids.stacked: return withFee(uid, [{ volumeBps: 10, recipient: OPHIS }, { volumeBps: 25, recipient: INTEGRATOR }]);
        // Only the Ophis entry -> no own-fee at all.
        case uids.ophisOnly: return withFee(uid, [{ volumeBps: 10, recipient: OPHIS }]);
        // A crafted huge own-fee is CLAMPED to the registered-partner ceiling
        // (90 bps) - appData is untrusted.
        case uids.inflated: return withFee(uid, [{ volumeBps: 10, recipient: OPHIS }, { volumeBps: 999999, recipient: INTEGRATOR }]);
        // A single (non-array) non-Ophis entry is still decoded as the own-fee.
        case uids.single: return withFee(uid, { volumeBps: 30, recipient: INTEGRATOR });
        default: return sampleOrder(uid, owner, 'ophis');
      }
    });

    const { fetchChainTrades } = await import('../src/fetcher.js');
    const rows = await fetchChainTrades(100, owner as `0x${string}`, {});
    const byUid = Object.fromEntries(rows.map((r) => [r.tradeUid, r]));
    expect(byUid[uids.stacked]!.ownFeeBps).toBe(25);
    expect(byUid[uids.stacked]!.ownFeeRecipient).toBe(INTEGRATOR.toLowerCase());
    expect(byUid[uids.stacked]!.volumeFeeBps).toBe(10); // Ophis base fee unaffected by the own-fee decode
    expect(byUid[uids.ophisOnly]!.ownFeeBps).toBeNull();
    expect(byUid[uids.ophisOnly]!.ownFeeRecipient).toBeNull();
    expect(byUid[uids.inflated]!.ownFeeBps).toBe(90); // clamped to OWN_FEE_MAX_BPS (90)
    expect(byUid[uids.single]!.ownFeeBps).toBe(30);
    expect(byUid[uids.single]!.ownFeeRecipient).toBe(INTEGRATOR.toLowerCase());
  });
});

describe('readAssessedOphisFeeBps', () => {
  const OPHIS = '0x858f0F5eE954846D47155F5203c04aF1819eCeF8';
  const OTHER = '0x1111111111111111111111111111111111111111';

  it.each([
    { amount: '0', buyAmount: '802017', expected: '0.00000000' },
    { amount: '5', buyAmount: '995', expected: null },
  ])('assesses a sovereign operator-only fill without an appData partner fee: $amount', async ({ amount, buyAmount, expected }) => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0x0b2c639c533813f4aa9d7837caf62653d097ff85';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '91'.repeat(56), OTHER, '300000000000000', buyAmount),
      buyToken: token,
      executedProtocolFees: [{ amount, token,
        policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } }],
    });
    const meta = { appCode: 'Ophis', metadata: { bridging: { providerId: 'cow-sdk://bridging/providers/across' } } };

    for (const chainId of [10, 130, 4663, 5042]) {
      expect(readAssessedOphisFeeBps(chainId, 'limit', meta, trade)).toBe(expected);
      expect(readAssessedOphisFeeBps(chainId, 'market', meta, trade)).toBe(expected);
    }
  });

  it('keeps absent or ambiguous operator-only fee evidence unresolved', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83';
    const fee = { amount: '0', token, policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } };
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '90'.repeat(56), OTHER), executedProtocolFees: [fee],
    });
    const meta = { appCode: 'ophis' };

    expect(readAssessedOphisFeeBps(10, 'limit', null, trade)).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', 'unresolved', trade)).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', [], trade)).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', { appCode: 'Other' }, trade)).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', {}, trade)).toBeNull();
    for (const partnerFee of [null, false, 0, '']) {
      expect(readAssessedOphisFeeBps(10, 'limit', { ...meta, metadata: { partnerFee } }, trade)).toBeNull();
    }
    expect(readAssessedOphisFeeBps(10, undefined, meta, trade)).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'liquidity', meta, trade)).toBeNull();
    expect(readAssessedOphisFeeBps(1, 'limit', meta, trade)).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', meta, { ...trade, executedProtocolFees: undefined })).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', meta, { ...trade, executedProtocolFees: [] })).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', meta, { ...trade, executedProtocolFees: [fee, fee] })).toBeNull();
    expect(readAssessedOphisFeeBps(10, 'limit', meta, { ...trade, executedProtocolFees: [{ ...fee,
      policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.006 } } }] })).toBeNull();
  });

  it('uses appData ordering to exclude another recipient with an identical policy', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '99'.repeat(56), '0x' + 'aa'.repeat(20), '10000', '9920'),
      sellAmountBeforeFees: '10000',
      executedProtocolFees: [
        { amount: '0', token: '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83', policy: { volume: { factor: 0.0002 } } },
        { amount: '1', token: '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83', policy: { volume: { factor: 0.0001 } } },
        { amount: '49', token: '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83', policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
        { amount: '30', token: '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83', policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
      ],
    });
    const meta = { metadata: { partnerFee: [
      { volumeBps: 1, recipient: OPHIS },
      { priceImprovementBps: 8000, maxVolumeBps: 99, recipient: OPHIS },
      { priceImprovementBps: 8000, maxVolumeBps: 99, recipient: OTHER },
    ] } };

    expect(readAssessedOphisFeeBps(1, undefined, meta, trade)).toBe('50.00000000');
  });

  it('preserves fractional basis points', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '98'.repeat(56), '0x' + 'aa'.repeat(20), '100000', '99985'),
      executedProtocolFees: [
        { amount: '10', token, policy: { volume: { factor: 0.0001 } } },
        { amount: '5', token, policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
      ],
    });
    const meta = { metadata: { partnerFee: [
      { volumeBps: 1, recipient: OPHIS },
      { priceImprovementBps: 8000, maxVolumeBps: 99, recipient: OPHIS },
    ] } };

    expect(readAssessedOphisFeeBps(1, undefined, meta, trade)).toBe('1.50000000');
  });

  it('includes the operated-chain backend improvement policy', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '97'.repeat(56), '0x' + 'aa'.repeat(20), '10000', '9950'),
      executedProtocolFees: [
        { amount: '49', token, policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
        { amount: '1', token, policy: { volume: { factor: 0.0001 } } },
      ],
    });
    const meta = { metadata: { partnerFee: { volumeBps: 1, recipient: OPHIS } } };

    for (const chainId of [10, 130, 4663, 5042]) {
      expect(readAssessedOphisFeeBps(chainId, 'market', meta, trade)).toBe('50.00000000');
      expect(readAssessedOphisFeeBps(chainId, 'limit', meta, trade)).toBe('50.00000000');
      expect(readAssessedOphisFeeBps(chainId, 'liquidity', meta, trade)).toBeNull();
      expect(readAssessedOphisFeeBps(chainId, undefined, meta, trade)).toBeNull();
    }
    trade.executedProtocolFees![0]!.policy = { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.005 } };
    expect(readAssessedOphisFeeBps(10, 'limit', meta, trade)).toBe('50.00000000');
    expect(readAssessedOphisFeeBps(4663, 'limit', meta, trade)).toBeNull();
    trade.executedProtocolFees![0]!.policy = { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.006 } };
    expect(readAssessedOphisFeeBps(10, 'limit', meta, trade)).toBeNull();
  });

  it('removes sell-token protocol fees from a buy-order gross volume', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0x6a023ccd1ff6f2045c3309768ead9e68f978f6e1';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '96'.repeat(56), '0x' + 'aa'.repeat(20), '10015', '5000'),
      sellAmountBeforeFees: '10000',
      executedProtocolFees: [
        { amount: '10', token, policy: { volume: { factor: 0.0001 } } },
        { amount: '5', token, policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
      ],
    });
    const meta = { metadata: { partnerFee: [
      { volumeBps: 1, recipient: OPHIS },
      { priceImprovementBps: 8000, maxVolumeBps: 99, recipient: OPHIS },
    ] } };

    expect(readAssessedOphisFeeBps(1, undefined, meta, trade)).toBe('15.00000000');
  });

  it('accepts an operated-chain limit fill with no backend improvement policy', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '94'.repeat(56), '0x' + 'aa'.repeat(20), '10000', '9999'),
      executedProtocolFees: [
        { amount: '1', token, policy: { volume: { factor: 0.0001 } } },
      ],
    });
    const meta = { metadata: { partnerFee: { volumeBps: 1, recipient: OPHIS } } };

    expect(readAssessedOphisFeeBps(10, 'limit', meta, trade)).toBe('1.00000000');
  });

  it('allows the compounded operated-chain 99 bp improvement plus 1 bp base maximum', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '93'.repeat(56), '0x' + 'aa'.repeat(20), '100000000', '98999901'),
      executedProtocolFees: [
        { amount: '990000', token, policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
        { amount: '10099', token, policy: { volume: { factor: 0.0001 } } },
      ],
    });
    const meta = { metadata: { partnerFee: { volumeBps: 1, recipient: OPHIS } } };

    expect(readAssessedOphisFeeBps(10, 'market', meta, trade)).toBe('100.00990000');
  });

  it('rejects operated-chain alignment when an appData recipient was filtered', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '95'.repeat(56), '0x' + 'aa'.repeat(20), '10000', '9998'),
      executedProtocolFees: [
        { amount: '1', token, policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
        { amount: '1', token, policy: { volume: { factor: 0.0001 } } },
      ],
    });
    const meta = { metadata: { partnerFee: [
      { volumeBps: 1, recipient: OPHIS },
      { volumeBps: 1, recipient: OTHER },
    ] } };

    expect(readAssessedOphisFeeBps(10, 'market', meta, trade)).toBeNull();
  });

  it('rejects an equal-length market layout whose filtered first entry mimics the backend policy', async () => {
    const [{ readAssessedOphisFeeBps }, { CowTrade }] = await Promise.all([
      import('../src/fetcher.js'),
      import('../src/cow/types.js'),
    ]);
    const token = '0xddafbb505ad214d7b80b1f830fccc89b60fb7a83';
    const trade = CowTrade.parse({
      ...sampleTrade('0x' + '92'.repeat(56), '0x' + 'aa'.repeat(20), '10000', '9998'),
      executedProtocolFees: [
        { amount: '1', token, policy: { priceImprovement: { factor: 0.8, maxVolumeFactor: 0.0099 } } },
        { amount: '1', token, policy: { volume: { factor: 0.0001 } } },
      ],
    });
    const meta = { metadata: { partnerFee: [
      { priceImprovementBps: 8000, maxVolumeBps: 99, recipient: OTHER },
      { volumeBps: 1, recipient: OPHIS },
    ] } };

    expect(readAssessedOphisFeeBps(10, 'market', meta, trade)).toBeNull();
  });
});
