import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeAggregate3,
  encodeAggregate3,
  isVerifiedLaunchResult,
  onRequestGet,
  parsePonsCatalog,
  ponsTokenListFromResponse,
  rpcResultsById,
  verifyLaunchesOnchain,
} from '../../functions/api/pons-token-list.ts';

const FACTORY = '0xA5aAb3F0c6EeadF30Ef1D3Eb997108E976351feB';
const WETH = '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73';
const TOKEN = '0x39dBED3a2bd333467115dE45665cC57F813C4571';

const addressWord = (address: string): string => address.slice(2).toLowerCase().padStart(64, '0');
const uintWord = (value: bigint): string => value.toString(16).padStart(64, '0');
const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';

interface Call {
  to: string;
  data: string;
}

// Independent ABI decoding of the one aggregate3 eth_call the function sends.
function multicallCalls(init?: RequestInit): Call[] {
  const requests = JSON.parse(String(init?.body)) as { id: number; params: Call[] }[];
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.params[0]!.to, MULTICALL3);
  const hex = requests[0]!.params[0]!.data;
  assert.equal(hex.slice(0, 10), '0x82ad56cb');
  const word = (byte: number): string => hex.slice(10 + byte * 2, 10 + byte * 2 + 64);
  const num = (byte: number): number => Number(BigInt(`0x${word(byte)}`));
  const array = num(0);
  return Array.from({ length: num(array) }, (_, index) => {
    const tuple = array + 32 + num(array + 32 + index * 32);
    assert.equal(num(tuple + 32), 1, 'allowFailure');
    const bytesAt = tuple + num(tuple + 64);
    return {
      to: `0x${word(tuple).slice(24)}`,
      data: `0x${hex.slice(10 + (bytesAt + 32) * 2, 10 + (bytesAt + 32 + num(bytesAt)) * 2)}`,
    };
  });
}

// Encodes aggregate3's (bool success, bytes returnData)[]; undefined is a reverted call.
function multicallReply(
  init: RequestInit | undefined,
  resultFor: (call: Call, index: number) => string | undefined,
): Response {
  const results = multicallCalls(init).map(resultFor);
  const heads: string[] = [];
  const tails: string[] = [];
  let offset = results.length * 32;
  for (const result of results) {
    const bytes = result?.slice(2) ?? '';
    const tuple = `${uintWord(result === undefined ? 0n : 1n)}${uintWord(64n)}${uintWord(BigInt(bytes.length / 2))}${bytes.padEnd(Math.ceil(bytes.length / 64) * 64, '0')}`;
    heads.push(uintWord(BigInt(offset)));
    tails.push(tuple);
    offset += tuple.length / 2;
  }
  return Response.json([
    {
      jsonrpc: '2.0',
      id: 0,
      result: `0x${uintWord(32n)}${uintWord(BigInt(results.length))}${heads.join('')}${tails.join('')}`,
    },
  ]);
}

function verifiedResult(): string {
  return `0x${[
    addressWord(TOKEN),
    addressWord(`0x${'b'.repeat(40)}`),
    addressWord(WETH),
    addressWord(`0x${'c'.repeat(40)}`),
    ...Array.from({ length: 7 }, () => uintWord(0n)),
    uintWord(1n),
    uintWord(0n),
  ].join('')}`;
}

const launch = (overrides: Record<string, unknown> = {}) => ({
  factory: FACTORY,
  pairToken: WETH,
  token: TOKEN,
  name: 'Pons',
  symbol: 'PONS',
  logo: 'ipfs://bafybeiehcgbqotmir6tqi76eorpihucphlry53cx3mmnxgmqjjxpwherwq',
  ...overrides,
});

// The upstream catalog request: host and path both pinned, so a wrong path cannot pass.
const isCatalog = (input: unknown): boolean => {
  const url = new URL(String(input));
  return url.hostname === 'ponsfamily.com' && url.pathname === '/api/launches';
};

// The upstream /api/launches item shape for a launch fixture.
const catalogItem = (entry: ReturnType<typeof launch>) => ({
  factory: entry.factory,
  address: entry.token,
  quote: { address: entry.pairToken, symbol: 'WETH', decimals: 18 },
  name: entry.name,
  symbol: entry.symbol,
  artwork: entry.logo,
  stage: 'graduated',
});

test('adapts active and graduated Pons launches to a token list', () => {
  const now = new Date('2026-08-03T17:00:00.000Z');
  const result = ponsTokenListFromResponse(
    {
      active: { items: [launch()] },
      graduated: { items: [launch({ token: `0x${'a'.repeat(40)}` })] },
    },
    now,
  );

  assert.equal(result.name, 'Pons Recent Launches');
  assert.equal(result.timestamp, now.toISOString());
  assert.equal(result.tokens.length, 2);
  assert.deepEqual(result.tokens[0], {
    chainId: 4663,
    address: TOKEN,
    name: 'Pons',
    symbol: 'PONS',
    decimals: 18,
    logoURI: 'ipfs://bafybeiehcgbqotmir6tqi76eorpihucphlry53cx3mmnxgmqjjxpwherwq',
  });
});

test('filters entries outside the documented Pons factories and WETH pair', () => {
  const result = ponsTokenListFromResponse([
    launch(),
    launch({ factory: `0x${'b'.repeat(40)}`, token: `0x${'c'.repeat(40)}` }),
    launch({ pairToken: `0x${'d'.repeat(40)}`, token: `0x${'e'.repeat(40)}` }),
    launch({ token: 'not-an-address' }),
  ]);
  assert.deepEqual(
    result.tokens.map(({ address }) => address),
    [TOKEN],
  );
});

test('deduplicates addresses and sanitizes untrusted display metadata', () => {
  const result = ponsTokenListFromResponse([
    launch({ name: '<script>Pons</script>', symbol: 'P<ONS', logo: 'javascript:alert(1)' }),
    launch({ token: TOKEN.toLowerCase() }),
  ]);
  assert.equal(result.tokens.length, 1);
  assert.equal(result.tokens[0]?.name, 'scriptPons/script');
  assert.equal(result.tokens[0]?.symbol, 'PONS');
  assert.equal(result.tokens[0]?.logoURI, undefined);
});

test('rejects creator-controlled HTTPS logos as tracking beacons', () => {
  const result = ponsTokenListFromResponse([launch({ logo: 'https://example.com/tracker.png' })]);
  assert.equal(result.tokens[0]?.logoURI, undefined);
});

test('accepts only an onchain launch tuple matching token, WETH, and exists', () => {
  const result = verifiedResult();

  assert.equal(isVerifiedLaunchResult(launch(), result), true);
  assert.equal(isVerifiedLaunchResult(launch({ token: `0x${'d'.repeat(40)}` }), result), false);
  assert.equal(
    isVerifiedLaunchResult(
      launch(),
      `${result.slice(0, 2 + 11 * 64)}${uintWord(0n)}${result.slice(2 + 12 * 64)}`,
    ),
    false,
  );
  assert.equal(isVerifiedLaunchResult(launch(), '0xdeadbeef'), false);
});

test('rejects malformed successful Pons catalog envelopes', () => {
  assert.throws(() => parsePonsCatalog({ error: 'soft failure' }), /malformed response/);
  assert.throws(() => parsePonsCatalog({ items: null }), /malformed response/);
  assert.throws(() => parsePonsCatalog({ active: { items: [catalogItem(launch())] } }), /malformed response/);
  assert.deepEqual(parsePonsCatalog({ items: [null, 'bad', [], catalogItem(launch())] }), [
    launch(),
  ]);
});

test('rejects JSON-RPC errors, missing IDs, duplicates, and unexpected IDs', () => {
  assert.throws(
    () => rpcResultsById([{ id: 0, error: { code: -32000 } }], [0]),
    /invalid response/,
  );
  assert.throws(() => rpcResultsById([{ id: 0, result: '0x' }], [0, 1]), /incomplete response/);
  assert.throws(
    () =>
      rpcResultsById(
        [
          { id: 0, result: '0x' },
          { id: 0, result: '0x' },
        ],
        [0],
      ),
    /incomplete response/,
  );
  assert.throws(() => rpcResultsById([{ id: 1, result: '0x' }], [0]), /invalid response/);
  assert.deepEqual([...rpcResultsById([{ id: 0, result: '0x1234' }], [0])], [[0, '0x1234']]);
});

test('round-trips aggregate3 and rejects malformed or mismatched multicall results', async () => {
  const body = JSON.stringify([
    {
      id: 0,
      params: [
        { to: MULTICALL3, data: encodeAggregate3([{ to: FACTORY, data: '0x1234' }, { to: FACTORY, data: '0x' }]) },
      ],
    },
  ]);
  assert.deepEqual(multicallCalls({ body }), [
    { to: FACTORY.toLowerCase(), data: '0x1234' },
    { to: FACTORY.toLowerCase(), data: '0x' },
  ]);
  const [{ result }] = await multicallReply({ body }, (_call, index) =>
    index === 0 ? '0xabcd' : undefined,
  ).json();
  assert.deepEqual(decodeAggregate3(result, 2), ['0xabcd', undefined]);
  assert.throws(() => decodeAggregate3(result, 3), /incomplete multicall/);
  assert.throws(() => decodeAggregate3(result.slice(0, -64), 2), /malformed multicall/);
  assert.throws(() => decodeAggregate3('0x1234', 2), /malformed multicall/);
  assert.throws(() => decodeAggregate3(undefined, 0), /malformed multicall/);
});

test('RPC quorum obeys an expired outer deadline and fails once quorum is impossible', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error('unexpected fetch');
    };
    const expired = new AbortController();
    expired.abort();
    await assert.rejects(verifyLaunchesOnchain([launch()], expired.signal), /quorum unavailable/);
    assert.equal(fetchCalls, 0);

    let minorityAborted = false;
    globalThis.fetch = async (input, init) => {
      fetchCalls += 1;
      if (new URL(String(input)).hostname === 'robinhood-rpc.publicnode.com') {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              minorityAborted = true;
              reject(new Error('aborted'));
            },
            { once: true },
          );
        });
      }
      throw new Error('provider unavailable');
    };
    await assert.rejects(
      verifyLaunchesOnchain([launch()], new AbortController().signal),
      /quorum unavailable/,
    );
    assert.equal(minorityAborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('RPC quorum binds verification to the exact factory-token request', async () => {
  const originalFetch = globalThis.fetch;
  const otherFactory = '0x0c37a24F5D23A486FA692d1500881d698B1F77a4';
  try {
    globalThis.fetch = async (_input, init) =>
      multicallReply(init, (call) =>
        call.to === otherFactory.toLowerCase() ? verifiedResult() : '0xdeadbeef',
      );

    const verified = await verifyLaunchesOnchain(
      [launch(), launch({ factory: otherFactory })],
      new AbortController().signal,
    );
    assert.equal(verified.length, 1);
    assert.equal(verified[0]?.factory, otherFactory);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fast mirror failures do not abort a pending authoritative verification', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      if (String(input) !== 'https://rpc.mainnet.chain.robinhood.com') {
        throw new Error('mirror unavailable');
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      return multicallReply(init, () => verifiedResult());
    };

    const verified = await verifyLaunchesOnchain([launch()], new AbortController().signal);
    assert.equal(verified.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('requires both mirrors when the official RPC is rate limited', async (t) => {
  let publicNodeAvailable = true;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const host = new URL(String(input)).hostname;
    if (host === 'rpc.mainnet.chain.robinhood.com')
      return new Response('Rate limited', { status: 429 });
    if (host === 'robinhood-rpc.publicnode.com' && !publicNodeAvailable)
      throw new Error('Unavailable');
    return multicallReply(init, () => verifiedResult());
  });
  assert.equal((await verifyLaunchesOnchain([launch()], new AbortController().signal)).length, 1);
  publicNodeAvailable = false;
  await assert.rejects(
    verifyLaunchesOnchain([launch()], new AbortController().signal),
    /quorum unavailable/,
  );
});

test('two disagreeing mirrors never verify a launch while the official RPC is down', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const host = new URL(String(input)).hostname;
    if (host === 'rpc.mainnet.chain.robinhood.com')
      return new Response('Rate limited', { status: 429 });
    const verifies = host === '4663.rpc.thirdweb.com' ? 0 : 1;
    return multicallReply(init, (call, index) =>
      index === verifies ? `0x${call.data.slice(-64)}${verifiedResult().slice(66)}` : '0xdeadbeef',
    );
  });
  assert.deepEqual(
    await verifyLaunchesOnchain(
      [launch(), launch({ token: `0x${'1'.repeat(40)}` })],
      new AbortController().signal,
    ),
    [],
  );
});

test('mirror agreement cannot override a slower authoritative response', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      if (String(input) === 'https://rpc.mainnet.chain.robinhood.com') {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return multicallReply(init, () => '0xdeadbeef');
      }
      return multicallReply(init, () => verifiedResult());
    };

    const verified = await verifyLaunchesOnchain([launch()], new AbortController().signal);
    assert.deepEqual(verified, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('keeps reference PONS discoverable during catalog outages only after onchain verification', async (t) => {
  let verified = true;
  let catalogResponse: Response | undefined;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (isCatalog(input)) {
      if (!catalogResponse) throw new Error('Network failure');
      return catalogResponse.clone();
    }
    return multicallReply(init, () => (verified ? verifiedResult() : '0x'));
  });
  const context = {
    request: new Request('https://swap.ophis.fi/api/pons-token-list'),
    waitUntil: (_promise: Promise<unknown>) => undefined,
  } as Parameters<typeof onRequestGet>[0];
  for (catalogResponse of [
    undefined,
    new Response('Unavailable', { status: 503 }),
    new Response('{'),
    Response.json({ error: 'Unavailable' }),
  ]) {
    const available = await onRequestGet(context);
    assert.equal(available.status, 200);
    assert.deepEqual(
      (await available.json()).tokens.map(({ address }) => address),
      [TOKEN],
    );
  }
  verified = false;
  const unavailable = await onRequestGet(context);
  assert.equal(unavailable.status, 503);
});

test('verifies reference PONS after the catalog deadline expires', async (t) => {
  const catalog = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => {
    assert.equal(milliseconds, 5_000);
    return catalog.signal;
  });
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (isCatalog(input)) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('Catalog timeout')), {
          once: true,
        });
        queueMicrotask(() => catalog.abort());
      });
    }
    assert.equal(catalog.signal.aborted, true);
    assert.equal(init?.signal?.aborted, false);
    return multicallReply(init, () => verifiedResult());
  });
  const response = await onRequestGet({
    request: new Request('https://swap.ophis.fi/api/pons-token-list'),
    waitUntil: () => undefined,
  } as Parameters<typeof onRequestGet>[0]);
  assert.equal(response.status, 200);
  assert.deepEqual(
    (await response.json()).tokens.map(({ address }) => address),
    [TOKEN],
  );
});

test('discovers bounded v2 launches and requires their exact on-chain tuple', async (t) => {
  const factory = '0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e';
  const token = `0x${'e'.repeat(40)}`;
  const pairToken = `0x${'0'.repeat(40)}`;
  const v2 = launch({ factory, token, pairToken, symbol: 'V2' });
  const tuple = (phase = 0n, exists = 1n): string =>
    `0x${[
      addressWord(token),
      ...Array.from({ length: 3 }, () => uintWord(0n)),
      addressWord(pairToken),
      ...Array.from({ length: 5 }, () => uintWord(0n)),
      uintWord(phase),
      ...Array.from({ length: 3 }, () => uintWord(0n)),
      uintWord(exists),
    ].join('')}`;
  assert.equal(isVerifiedLaunchResult(v2, tuple()), true);
  assert.equal(isVerifiedLaunchResult(v2, tuple(2n)), true);
  for (const result of [tuple(1n), tuple(3n), tuple(0n, 0n), verifiedResult()]) {
    assert.equal(isVerifiedLaunchResult(v2, result), false);
  }
  assert.equal(isVerifiedLaunchResult({ ...v2, token: TOKEN }, tuple()), false);
  assert.equal(isVerifiedLaunchResult({ ...v2, pairToken: WETH }, tuple()), false);
  const catalog = { items: [catalogItem(launch()), ...Array.from({ length: 100 }, () => catalogItem(v2))] };
  const parsed = parsePonsCatalog(catalog);
  assert.equal(parsed.length, 75);
  assert.deepEqual(parsed[0], launch());
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (isCatalog(input)) {
      return Response.json({ items: [catalogItem(v2)] });
    }
    return multicallReply(init, (call) =>
      call.to === factory.toLowerCase() ? tuple() : verifiedResult(),
    );
  });
  const response = await onRequestGet({
    request: new Request('https://swap.ophis.fi/api/pons-token-list'),
    waitUntil: () => {},
  } as Parameters<typeof onRequestGet>[0]);
  assert.equal(response.status, 200);
  const list = await response.json();
  assert.deepEqual(
    list.tokens.map((entry: { symbol: string }) => entry.symbol),
    ['PONS', 'V2'],
  );
});

test('verifies all launches in one multicall per RPC and drops only reverted calls', async (t) => {
  const launches = Array.from({ length: 76 }, (_, index) =>
    launch({ token: `0x${(index + 1).toString(16).padStart(40, '0')}` }),
  );
  const officialCalls: Call[][] = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (String(input) === 'https://rpc.mainnet.chain.robinhood.com') {
      officialCalls.push(multicallCalls(init));
    }
    return multicallReply(init, (call, index) =>
      index === 3 ? undefined : `0x${call.data.slice(-64)}${verifiedResult().slice(66)}`,
    );
  });
  assert.deepEqual(
    await verifyLaunchesOnchain(launches, new AbortController().signal),
    launches.filter((_launch, index) => index !== 3),
  );
  // One request carrying every launch, each as getLaunchedToken(token) on its factory.
  assert.deepEqual(officialCalls, [
    launches.map(({ token }) => ({
      to: FACTORY.toLowerCase(),
      data: `0x3cf28b5a${addressWord(String(token))}`,
    })),
  ]);
});

test('only allowlisted Pons factories become multicall targets', async (t) => {
  const targets: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_input, init) => {
    targets.push(...multicallCalls(init).map(({ to }) => to));
    return multicallReply(init, () => verifiedResult());
  });
  const verified = await verifyLaunchesOnchain(
    [launch({ factory: `0x${'b'.repeat(40)}` }), launch()],
    new AbortController().signal,
  );
  assert.deepEqual(verified, [launch()]);
  assert.ok(targets.length > 0 && targets.every((to) => to === FACTORY.toLowerCase()));
});

test('an RPC outage serves the last complete list and a cold cache answers 503', async (t) => {
  const launches = Array.from({ length: 6 }, (_, index) =>
    launch({ token: `0x${(index + 1).toString(16).padStart(40, '0')}` }),
  );
  const addresses = [TOKEN, ...launches.map(({ token }) => token)];
  let outage = false;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (isCatalog(input)) return Response.json({ items: launches.map(catalogItem) });
    if (outage) return new Response(null, { status: 429 });
    return multicallReply(init, (call) => `0x${call.data.slice(-64)}${verifiedResult().slice(66)}`);
  });
  const request = new Request('https://swap.ophis.fi/api/pons-token-list');
  const entries = new Map<string, Response>([
    [request.url, Response.json({ tokens: [] })],
    [request.url + '.__last_known_good', Response.json({ tokens: [] })],
  ]);
  const cacheStore = globalThis as { caches?: unknown };
  const saved = cacheStore.caches;
  cacheStore.caches = { default: {
    match: async (key: Request) => entries.get(key.url)?.clone(),
    put: async (key: Request, response: Response) => { entries.set(key.url, response); },
  } };
  const pending: Promise<unknown>[] = [];
  const read = async () => {
    const response = await onRequestGet({
      request, waitUntil: (work: Promise<unknown>) => pending.push(work),
    } as Parameters<typeof onRequestGet>[0]);
    await Promise.all(pending.splice(0));
    return response;
  };
  const tokens = async (response: Response) =>
    (await response.json()).tokens.map(({ address }: { address: string }) => address);
  try {
    assert.deepEqual(await tokens(await read()), addresses);
    entries.delete(request.url + '.__v2'); // Expire the five-minute copy.
    outage = true;
    assert.deepEqual(await tokens(await read()), addresses);
    entries.clear();
    const unavailable = await read();
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
    assert.equal(entries.size, 0);
  } finally {
    cacheStore.caches = saved;
  }
});

test('fills the candidate budget from a second catalog page and keeps page one if it fails', async (t) => {
  const factory = '0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e';
  const pairToken = `0x${'0'.repeat(40)}`;
  const v2 = (token: string, symbol: string) => launch({ factory, token, pairToken, symbol });
  const tuple = (token: string): string =>
    `0x${[
      addressWord(token),
      ...Array.from({ length: 3 }, () => uintWord(0n)),
      addressWord(pairToken),
      ...Array.from({ length: 5 }, () => uintWord(0n)),
      uintWord(0n),
      ...Array.from({ length: 3 }, () => uintWord(0n)),
      uintWord(1n),
    ].join('')}`;
  const pageOne = v2(`0x${'1'.repeat(40)}`, 'ONE');
  const pageTwo = v2(`0x${'2'.repeat(40)}`, 'TWO');
  let secondPage: 'ok' | 'fail' | 'malformed' | 'badCursor' = 'ok';
  const cursors: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (isCatalog(input)) {
      const cursor = new URL(String(input)).searchParams.get('cursor');
      cursors.push(cursor);
      if (cursor === null) return Response.json({ items: [catalogItem(pageOne)], nextCursor: secondPage === 'badCursor' ? [40] : 40 });
      if (cursor === '40' && secondPage === 'ok') return Response.json({ items: [catalogItem(pageTwo)], nextCursor: 80 });
      if (cursor === '40' && secondPage === 'malformed') return Response.json({ error: 'upstream failure' });
      return new Response('Unavailable', { status: 503 });
    }
    return multicallReply(init, (call) =>
      call.to === factory.toLowerCase() ? tuple(`0x${call.data.slice(-40)}`) : verifiedResult(),
    );
  });
  const pending: Promise<unknown>[] = [];
  const context = {
    request: new Request('https://swap.ophis.fi/api/pons-token-list'),
    waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
  } as Parameters<typeof onRequestGet>[0];
  const symbols = async () =>
    (await (await onRequestGet(context)).json()).tokens.map(({ symbol }: { symbol: string }) => symbol);
  // A last-known-good copy exists; record which cache keys each response writes.
  const stale = Response.json({ name: 'stale', tokens: [{ symbol: 'STALE' }] });
  const puts: string[] = [];
  const store = globalThis as { caches?: unknown };
  const saved = store.caches;
  store.caches = {
    default: {
      match: async (request: Request) => (request.url.endsWith('.__last_known_good') ? stale.clone() : undefined),
      put: async (request: Request, response: Response) =>
        void puts.push(`${new URL(request.url).pathname} ${response.headers.get('cache-control')}`),
    },
  };
  const FIVE_MINUTES = '/api/pons-token-list.__v2 public, max-age=300';
  const LAST_KNOWN_GOOD = '/api/pons-token-list.__v2.__last_known_good public, max-age=86400';
  const cacheWrites = async () => {
    await Promise.all(pending.splice(0));
    return puts.splice(0).sort();
  };
  try {
    assert.deepEqual(await symbols(), ['PONS', 'ONE', 'TWO']);
    assert.deepEqual(cursors, [null, '40']);
    assert.deepEqual(await cacheWrites(), [FIVE_MINUTES, LAST_KNOWN_GOOD], 'a complete read refreshes both copies');
    for (const failure of ['fail', 'malformed', 'badCursor'] as const) {
      secondPage = failure;
      cursors.length = 0;
      // An incomplete read still serves fresh page one, not the older copy, and never overwrites that copy.
      assert.deepEqual(await symbols(), ['PONS', 'ONE'], failure);
      assert.deepEqual(await cacheWrites(), [FIVE_MINUTES], failure);
      // A failing page two was requested; a malformed cursor is never coerced into a request.
      assert.deepEqual(cursors, failure === 'badCursor' ? [null] : [null, '40'], failure);
    }
  } finally {
    store.caches = saved;
  }
});
