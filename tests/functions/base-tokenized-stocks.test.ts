import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  buildAssetCall,
  decodeAggregate,
  decodeStockAssets,
  formatWad,
  onRequest,
  parseStockList,
  readLimitedBody,
  type JsonRpcRequest,
} from '../../functions/api/base/tokenized-stocks.ts';

test('readLimitedBody caps how much of a remote RPC body is buffered before parsing', async () => {
  assert.equal(await readLimitedBody(new Response('{"ok":true}'), 1_000), '{"ok":true}');
  assert.equal(await readLimitedBody(new Response(null), 1_000), '');
  await assert.rejects(() => readLimitedBody(new Response('x'.repeat(2_001)), 2_000), /too large/i);
  assert.equal(await readLimitedBody(new Response('x'.repeat(2_000)), 2_000), 'x'.repeat(2_000));
});

test(
  'readLimitedBody releases an oversized stream while cancellation is pending',
  { timeout: 1_000 },
  async () => {
    let finish!: () => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(2));
      },
      cancel() {
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
    });
    try {
      await assert.rejects(readLimitedBody(new Response(stream), 1), /too large/i);
      assert.equal(stream.locked, false);
    } finally {
      finish?.();
    }
  },
);

const LIST_PATH =
  'apps/frontend/apps/cowswap-frontend/public/token-lists/coinbase-tokenized-stocks.json';
const AAPLC = '0xb200000000000000000000C2e324d24d7eEcd1fb';
const NVDAC = '0xb20000000000000000000078ee7ce2fE4908108C';
const WAD = 10n ** 18n;

const uintWord = (value: bigint): string => value.toString(16).padStart(64, '0');
const uintResult = (value: bigint): string => `0x${uintWord(value)}`;
// abi-encoded dynamic `uint8[]`: offset word, length word, then one word per element
const enumArrayResult = (values: bigint[]): string =>
  `0x${[uintWord(32n), uintWord(BigInt(values.length)), ...values.map(uintWord)].join('')}`;

const list = (tokens: unknown[]) => ({
  name: 'Coinbase Tokenized Stocks',
  timestamp: '2026-08-24T00:00:00.000Z',
  version: { major: 1, minor: 0, patch: 0 },
  tokens,
});
const token = (overrides: Record<string, unknown> = {}) => ({
  chainId: 8453,
  address: AAPLC,
  name: 'Apple Inc.',
  symbol: 'AAPLc',
  decimals: 8,
  ...overrides,
});

test('the shipped Coinbase list carries all 13 documented B20 stocks with on-chain metadata', () => {
  const shipped = JSON.parse(readFileSync(LIST_PATH, 'utf8'));
  const entries = parseStockList(shipped);

  assert.equal(entries.length, 13);
  assert.equal(new Set(entries.map((entry) => entry.address.toLowerCase())).size, 13);
  assert.ok(entries.some((entry) => entry.address === AAPLC && entry.symbol === 'AAPLc'));
  assert.ok(entries.some((entry) => entry.address === NVDAC && entry.symbol === 'NVDAc'));
  // SPCXc is SpaceX ("Space Exploration Technologies Corp."), not an S&P 500 product.
  assert.ok(
    entries.some((entry) => entry.symbol === 'SPCXc' && /Space Exploration/.test(entry.name)),
  );

  for (const shippedToken of shipped.tokens) {
    assert.equal(shippedToken.chainId, 8453);
    assert.equal(shippedToken.decimals, 8);
    assert.match(shippedToken.symbol, /^[A-Z]+c$/);
    // Logos come from each token's on-chain contractURI; SPCXc has not published one yet.
    if (shippedToken.symbol !== 'SPCXc') {
      assert.match(
        shippedToken.logoURI,
        /^https:\/\/metadata\.coinbase\.com\/equity_icons\/[0-9a-f]{64}\.png$/,
      );
    }
    assert.deepEqual(shippedToken.tags, ['coinbase']);
  }
  assert.equal(typeof shipped.tags?.coinbase?.name, 'string');
});

test('parseStockList keeps only well-formed Base entries and fails closed on a malformed list', () => {
  const entries = parseStockList(
    list([token(), token({ address: NVDAC, symbol: 'NVDAc', name: 'NVIDIA Corporation' })]),
  );
  assert.deepEqual(entries, [
    { address: AAPLC, symbol: 'AAPLc', name: 'Apple Inc.' },
    { address: NVDAC, symbol: 'NVDAc', name: 'NVIDIA Corporation' },
  ]);

  assert.throws(() => parseStockList(list([token({ chainId: 1 })])), /chain/i);
  assert.throws(
    () => parseStockList(list([token({ address: 'javascript:alert(1)' })])),
    /address/i,
  );
  assert.throws(() => parseStockList(list([token({ symbol: '<b>AAPLc</b>' })])), /symbol/i);
  assert.throws(() => parseStockList(list([token(), token()])), /duplicate/i);
  assert.throws(() => parseStockList(list([])), /empty/i);
  assert.throws(() => parseStockList({ tokens: 'nope' }), /malformed/i);
  assert.throws(() => parseStockList(null), /malformed/i);
});

test('buildAssetCall matches independently encoded cast calldata for the three stock views', () => {
  const call = buildAssetCall([
    { address: AAPLC, symbol: 'AAPLc', name: 'Apple Inc.' },
  ]);
  assert.equal(call.id, 1);
  assert.equal(call.method, 'eth_call');
  assert.equal(call.params[1], 'latest');
  assert.equal(call.params[0].to.toLowerCase(), '0xca11bde05977b3631167028862be2a173976ca11');
  // sha256 of `cast calldata 'aggregate((address,bytes)[])'` with AAPLC + the three selectors.
  assert.equal(createHash('sha256').update(call.params[0].data).digest('hex'),
    '9bf7979f930823f5c2a0a765035c9cef3cc2140c3b4fbd88d265bf73d160394c');
});

test('formatWad renders an 18-decimal fixed-point word as a decimal string', () => {
  assert.equal(formatWad(uintResult(WAD)), '1.000000000000000000');
  assert.equal(formatWad(uintResult(WAD + WAD / 50n)), '1.020000000000000000');
  assert.equal(formatWad(uintResult(10n * WAD)), '10.000000000000000000');
  assert.equal(formatWad(uintResult(0n)), '0.000000000000000000');
});

test('decodeStockAssets projects on-chain words into the asset payload', () => {
  const entries = [
    { address: AAPLC, symbol: 'AAPLc', name: 'Apple Inc.' },
    { address: NVDAC, symbol: 'NVDAc', name: 'NVIDIA Corporation' },
  ];
  const results = new Map<number, unknown>([
    [1, uintResult(WAD + WAD / 50n)],
    [2, enumArrayResult([])],
    [3, uintResult(347_772_990_000n)],
    [4, uintResult(WAD)],
    [5, enumArrayResult([1n, 0n])], // MINT + TRANSFER paused
    [6, uintResult(0n)],
  ]);

  assert.deepEqual(decodeStockAssets(entries, results), [
    {
      address: AAPLC,
      symbol: 'AAPLc',
      name: 'Apple Inc.',
      multiplier: '1.020000000000000000',
      issued: true,
      transfersPaused: false,
    },
    {
      address: NVDAC,
      symbol: 'NVDAc',
      name: 'NVIDIA Corporation',
      multiplier: '1.000000000000000000',
      issued: false,
      transfersPaused: true,
    },
  ]);
});

test('decodeStockAssets reports transfersPaused only for the TRANSFER pausable feature', () => {
  const entries = ['A', 'B', 'C', 'D'].map((symbol, index) => ({
    address: `0xb2${index.toString().padStart(38, '0')}`,
    symbol,
    name: symbol,
  }));
  const results = new Map<number, unknown>();
  const pausedByToken = [
    enumArrayResult([1n]), // MINT only -> transfers still open
    enumArrayResult([0n]), // TRANSFER only
    enumArrayResult([2n, 0n]), // BURN + TRANSFER
    enumArrayResult([3n, 2n]), // SEIZE + BURN
  ];
  pausedByToken.forEach((paused, index) => {
    results.set(index * 3 + 1, uintResult(WAD));
    results.set(index * 3 + 2, paused);
    results.set(index * 3 + 3, uintResult(1n));
  });

  assert.deepEqual(
    decodeStockAssets(entries, results).map((asset) => asset.transfersPaused),
    [false, true, true, false],
  );
});

test('the fail-closed decoders bind on every shape check, not just the regex', () => {
  const entries = [{ address: AAPLC, symbol: 'AAPLc', name: 'Apple Inc.' }];
  const good = (): Map<number, unknown> =>
    new Map<number, unknown>([
      [1, uintResult(WAD)],
      [2, enumArrayResult([])],
      [3, uintResult(1n)],
    ]);
  // dynamic-array head with a wrong offset
  assert.throws(
    () =>
      decodeStockAssets(entries, new Map([...good(), [2, `0x${uintWord(64n)}${uintWord(0n)}`]])),
    /array/i,
  );
  // declared length 3 but a single element follows
  assert.throws(
    () =>
      decodeStockAssets(
        entries,
        new Map([...good(), [2, `0x${uintWord(32n)}${uintWord(3n)}${uintWord(0n)}`]]),
      ),
    /array/i,
  );
  // more tokens than the function is willing to fan out to
  assert.throws(
    () =>
      parseStockList(
        list(
          Array.from({ length: 65 }, (_, i) =>
            token({ address: `0xb2${i.toString().padStart(38, '0')}` }),
          ),
        ),
      ),
    /too large/i,
  );
});

test('decodeStockAssets rejects a zero multiplier or a malformed word instead of shipping it', () => {
  const entries = [{ address: AAPLC, symbol: 'AAPLc', name: 'Apple Inc.' }];
  const good = (): Map<number, unknown> =>
    new Map<number, unknown>([
      [1, uintResult(WAD)],
      [2, enumArrayResult([])],
      [3, uintResult(1n)],
    ]);

  assert.throws(
    () => decodeStockAssets(entries, new Map([...good(), [1, uintResult(0n)]])),
    /multiplier/i,
  );
  assert.throws(() => decodeStockAssets(entries, new Map([...good(), [1, '0x1234']])), /word/i);
  assert.throws(
    () => decodeStockAssets(entries, new Map([...good(), [2, uintResult(0n)]])),
    /array/i,
  );
  assert.throws(() => decodeStockAssets(entries, new Map([...good(), [3, undefined]])), /word/i);
});

const shipped = JSON.parse(readFileSync(LIST_PATH, 'utf8'));
const aggregateReply = (values: string[]) => {
  let offset = values.length * 32;
  const offsets = values.map((value) => {
    const current = uintWord(BigInt(offset));
    offset += 32 + (value.length - 2) / 2;
    return current;
  });
  return { jsonrpc: '2.0', id: 1, result: '0x' +
    [uintWord(123n), uintWord(64n), uintWord(BigInt(values.length)), ...offsets,
      ...values.map((value) => uintWord(BigInt((value.length - 2) / 2)) + value.slice(2))].join(''),
  };
};
const stockValues = (multiplier = WAD, count = 13) => Array.from({ length: count }, () =>
  [uintResult(multiplier), enumArrayResult([]), uintResult(1n)]).flat();

test('aggregate decoding rejects missing, overlapping, oversized, trailing and malformed values', () => {
  const values = stockValues();
  const ok = aggregateReply(values);
  assert.deepEqual([...decodeAggregate(ok, 39).values()], values);
  const replaceWord = (index: number, value: bigint) => ({ ...ok, result:
    ok.result.slice(0, 2 + index * 64) + uintWord(value) + ok.result.slice(2 + (index + 1) * 64),
  });
  for (const bad of [null, [], { ...ok, id: 2 }, { ...ok, error: { code: 3 } },
    { ...ok, result: '0xz' }, { ...ok, result: ok.result.slice(0, -64) },
    { ...ok, result: ok.result + uintWord(0n) },
    replaceWord(1, 32n), replaceWord(2, 38n), replaceWord(3, 0n),
    replaceWord(4, 39n * 32n), replaceWord(42, 0n), replaceWord(42, 31n),
    replaceWord(42, 2n ** 255n),
  ]) assert.throws(() => decodeAggregate(bad, 39));
  for (let count = 1; count <= 64; count++) {
    const sample = stockValues(WAD, count);
    assert.deepEqual([...decodeAggregate(aggregateReply(sample), count * 3).values()], sample);
  }
});

async function stockRequest(): Promise<Response> {
  const pending: Promise<unknown>[] = [];
  const response = await onRequest({
    request: new Request('https://swap.ophis.fi/api/base/tokenized-stocks'),
    env: { ASSETS: { fetch: async () => Response.json(shipped) } },
    waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
  } as Parameters<typeof onRequest>[0]);
  await Promise.all(pending);
  return response;
}

test('the handler recovers via a single dRPC call for all 13 stocks', async (t) => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const requests = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.includes('publicnode')) return new Response('upstream failure', { status: 403 });
    assert.equal(url, 'https://base.drpc.org');
    const call: JsonRpcRequest = JSON.parse(init.body as string);
    assert.deepEqual(call, buildAssetCall(parseStockList(shipped)));
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json(aggregateReply(stockValues()));
  });
  const response = await stockRequest();
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.chainId, 8453);
  assert.equal(payload.assets.length, 13);
  assert.equal(requests.mock.calls.length, 2);
  assert.deepEqual(JSON.parse(warnings.mock.calls[0].arguments[0]), {
    event: 'base-stock-rpc-failed', provider: 'base-rpc.publicnode.com', reason: 'Base RPC returned HTTP 403',
  });
});

test('a partial aggregate is discarded before the final provider fallback', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const requests = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('publicnode')) return new Response(null, { status: 503 });
    if (url.includes('drpc')) {
      return Response.json(aggregateReply(stockValues(2n * WAD).slice(0, -1)));
    }
    assert.equal(url, 'https://mainnet.base.org');
    return Response.json(aggregateReply(stockValues()));
  });
  const response = await stockRequest();
  assert.equal(response.status, 200);
  assert.equal(requests.mock.calls.length, 3);
  const payload = await response.json();
  assert.equal(payload.assets.length, 13);
  assert.ok(payload.assets.every((asset: { multiplier: string }) => asset.multiplier === '1.000000000000000000'));
});

test('all-provider failure stays uncached and logs no upstream body or request details', async (t) => {
  const warnings = t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => new Response('PRIVATE_UPSTREAM_BODY'));
  const response = await stockRequest();
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { error: 'Base RPC unavailable for tokenized stock metadata' });
  assert.equal(warnings.mock.calls.length, 3);
  for (const { arguments: args } of warnings.mock.calls) {
    const log = JSON.parse(args[0]);
    assert.deepEqual(Object.keys(log), ['event', 'provider', 'reason']);
    assert.equal(log.reason, 'Invalid RPC JSON');
    assert.ok(!args[0].includes('PRIVATE_UPSTREAM_BODY'));
  }
});
