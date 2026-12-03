/**
 * GET /api/pons-token-list
 *
 * Adapts the live pons Explore catalog to the standard Uniswap token-list
 * shape consumed by the existing Manage Lists UI. pons launches are
 * permissionless, so inclusion is discovery only and never an endorsement.
 *
 * The upstream index is only a convenience transport. Entries must match the
 * documented pons factories and their on-chain pair; malformed metadata is dropped.
 */

const CHAIN_ID = 4663;
const PONS_ORIGIN = 'https://ponsfamily.com';
const TRUSTED_ROBINHOOD_RPC = 'https://rpc.mainnet.chain.robinhood.com';
const ROBINHOOD_RPCS = [
  TRUSTED_ROBINHOOD_RPC,
  'https://4663.rpc.thirdweb.com',
  'https://robinhood-rpc.publicnode.com',
];
// Graduated launches (pool liquidity), the board's default view; the API serves at most 40 per page.
const UPSTREAM_URL = `${PONS_ORIGIN}/api/launches?limit=40`;
const PONS_LOGO = `${PONS_ORIGIN}/icon.png`;
const WETH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73';
const GET_LAUNCHED_TOKEN_SELECTOR = '3cf28b5a';
// Current v2 deployment and tuple: https://docs.ponsfamily.com/docs/v2#contracts
const V2_FACTORY = '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e';
const FACTORIES = new Set([
  V2_FACTORY,
  '0xa5aab3f0c6eeadf30ef1d3eb997108e976351feb',
  '0x0c37a24f5d23a486fa692d1500881d698b1f77a4',
]);
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const MAX_TEXT_LENGTH = 100;
const TIMEOUT_MS = 25_000;
const CACHE_SECONDS = 300;
const LAST_KNOWN_GOOD_SECONDS = 86_400;
// Canonical Multicall3, deployed on Robinhood Chain: https://www.multicall3.com/deployments
const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const AGGREGATE3_SELECTOR = '82ad56cb';
const RPC_ATTEMPT_TIMEOUT_MS = 3_500;
const RPC_QUORUM = 2;
const REFERENCE_PONS: PonsLaunch = {
  factory: '0x0c37a24F5D23A486FA692d1500881d698B1F77a4',
  token: '0x39dBED3a2bd333467115dE45665cC57F813C4571',
  pairToken: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
  name: 'Pons',
  symbol: 'PONS',
  logo: 'ipfs://bafybeiehcgbqotmir6tqi76eorpihucphlry53cx3mmnxgmqjjxpwherwq',
};

interface PonsLaunch {
  factory?: unknown;
  token?: unknown;
  pairToken?: unknown;
  name?: unknown;
  symbol?: unknown;
  logo?: unknown;
}

interface TokenListToken {
  chainId: number;
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logoURI?: string;
}

interface PonsTokenList {
  name: string;
  timestamp: string;
  version: { major: number; minor: number; patch: number };
  logoURI: string;
  keywords: string[];
  tokens: TokenListToken[];
}

interface JsonRpcResponse {
  id?: unknown;
  result?: unknown;
  error?: unknown;
}

interface CloudflareCacheStorage extends CacheStorage {
  default: Cache;
}

function cleanText(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .replace(/[<>\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
  return cleaned || fallback;
}

function safeLogo(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 420) return undefined;
  if (value.startsWith('ipfs://') && /^ipfs:\/\/[a-zA-Z0-9/._-]+$/.test(value)) return value;
  // Launch creators control this field. Only accept content-addressed IPFS
  // assets so a list entry cannot turn the token selector into a third-party
  // tracking beacon. The frontend resolves IPFS through its trusted gateways.
  return undefined;
}

function launchArrays(raw: unknown): PonsLaunch[] {
  if (Array.isArray(raw)) return raw as PonsLaunch[];
  if (!raw || typeof raw !== 'object') return [];
  const response = raw as { active?: { items?: unknown }; graduated?: { items?: unknown } };
  const active = Array.isArray(response.active?.items) ? response.active.items : [];
  const graduated = Array.isArray(response.graduated?.items) ? response.graduated.items : [];
  return [...active, ...graduated] as PonsLaunch[];
}

interface PonsCatalogItem {
  factory?: unknown;
  address?: unknown;
  quote?: { address?: unknown };
  name?: unknown;
  symbol?: unknown;
  artwork?: unknown;
}

/** GET /api/launches returns { items: [...] }; map each item onto the launch tuple verified onchain. */
export function parsePonsCatalog(raw: unknown): PonsLaunch[] {
  const items = (raw as { items?: unknown } | null)?.items;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(items)) {
    throw new Error('Pons catalog returned a malformed response');
  }
  return items
    .filter(
      (item): item is PonsCatalogItem => !!item && typeof item === 'object' && !Array.isArray(item),
    )
    .slice(0, 75)
    .map((item) => ({
      factory: item.factory,
      token: item.address,
      pairToken: item.quote && typeof item.quote === 'object' ? item.quote.address : undefined,
      name: item.name,
      symbol: item.symbol,
      logo: item.artwork,
    }));
}

export function ponsTokenListFromResponse(raw: unknown, now = new Date()): PonsTokenList {
  const seen = new Set<string>();
  const tokens: TokenListToken[] = [];

  for (const launch of launchArrays(raw)) {
    if (!launch || typeof launch !== 'object') continue;
    if (typeof launch.factory !== 'string' || !FACTORIES.has(launch.factory.toLowerCase()))
      continue;
    if (typeof launch.pairToken !== 'string' || !ADDRESS_RE.test(launch.pairToken)) continue;
    if (launch.factory.toLowerCase() !== V2_FACTORY && launch.pairToken.toLowerCase() !== WETH)
      continue;
    if (typeof launch.token !== 'string' || !ADDRESS_RE.test(launch.token)) continue;
    const addressKey = launch.token.toLowerCase();
    if (seen.has(addressKey)) continue;

    const symbol = cleanText(launch.symbol, 'UNKNOWN').slice(0, 80);
    const token: TokenListToken = {
      chainId: CHAIN_ID,
      address: launch.token,
      name: cleanText(launch.name, symbol),
      symbol,
      decimals: 18,
    };
    const logoURI = safeLogo(launch.logo);
    if (logoURI) token.logoURI = logoURI;
    seen.add(addressKey);
    tokens.push(token);
  }

  return {
    name: 'Pons Recent Launches',
    timestamp: now.toISOString(),
    version: { major: 1, minor: 0, patch: Math.floor(now.getTime() / 300_000) },
    logoURI: PONS_LOGO,
    keywords: ['pons', 'robinhood', 'launches'],
    tokens,
  };
}

function word(result: string, index: number): string {
  const start = 2 + index * 64;
  return result.slice(start, start + 64);
}

export function isVerifiedLaunchResult(launch: PonsLaunch, result: unknown): boolean {
  const isV2 = typeof launch.factory === 'string' && launch.factory.toLowerCase() === V2_FACTORY;
  if (
    typeof launch.token !== 'string' ||
    typeof launch.pairToken !== 'string' ||
    !ADDRESS_RE.test(launch.pairToken) ||
    typeof result !== 'string' ||
    !(isV2 ? /^0x[0-9a-fA-F]{960}$/ : /^0x[0-9a-fA-F]{832}$/).test(result)
  ) {
    return false;
  }
  const token = `0x${word(result, 0).slice(24)}`.toLowerCase();
  const pairToken = `0x${word(result, isV2 ? 4 : 2).slice(24)}`.toLowerCase();
  const exists = BigInt(`0x${word(result, isV2 ? 14 : 11)}`) === 1n;
  // V2 can use native ETH or approved ERC-20 quote assets. Exclude swept/recovery phases.
  const live = !isV2 || [0n, 2n].includes(BigInt(`0x${word(result, 10)}`));
  return (
    token === launch.token.toLowerCase() &&
    pairToken === (isV2 ? launch.pairToken.toLowerCase() : WETH) &&
    exists &&
    live
  );
}

export function rpcResultsById(raw: unknown, expectedIds: number[]): Map<number, unknown> {
  if (!Array.isArray(raw)) throw new Error('Robinhood RPC returned a malformed batch');
  const byId = new Map<number, unknown>();
  for (const item of raw as JsonRpcResponse[]) {
    if (
      typeof item?.id !== 'number' ||
      !expectedIds.includes(item.id) ||
      item.error !== undefined
    ) {
      throw new Error('Robinhood RPC returned an invalid response');
    }
    if (item.result === undefined || byId.has(item.id)) {
      throw new Error('Robinhood RPC returned an incomplete response');
    }
    byId.set(item.id, item.result);
  }
  if (byId.size !== expectedIds.length || expectedIds.some((id) => !byId.has(id))) {
    throw new Error('Robinhood RPC returned an incomplete response');
  }
  return byId;
}

const hexWord = (value: number): string => value.toString(16).padStart(64, '0');

/** Multicall3.aggregate3 calldata; allowFailure is set so one reverting launch only drops itself. */
export function encodeAggregate3(calls: { to: string; data: string }[]): string {
  const heads: string[] = [];
  const tails: string[] = [];
  let offset = calls.length * 32;
  for (const { to, data } of calls) {
    const bytes = data.slice(2);
    const tuple = `${to.slice(2).toLowerCase().padStart(64, '0')}${hexWord(1)}${hexWord(96)}${hexWord(bytes.length / 2)}${bytes.padEnd(Math.ceil(bytes.length / 64) * 64, '0')}`;
    heads.push(hexWord(offset));
    tails.push(tuple);
    offset += tuple.length / 2;
  }
  return `0x${AGGREGATE3_SELECTOR}${hexWord(32)}${hexWord(calls.length)}${heads.join('')}${tails.join('')}`;
}

/** Decodes aggregate3's (bool success, bytes returnData)[]; a failed call decodes to undefined. */
export function decodeAggregate3(raw: unknown, count: number): (string | undefined)[] {
  if (typeof raw !== 'string' || !/^0x(?:[0-9a-fA-F]{64})*$/.test(raw)) {
    throw new Error('Robinhood RPC returned a malformed multicall result');
  }
  const hex = raw.slice(2);
  const uint = (byteOffset: number): number => {
    const value = Number.parseInt(hex.slice(byteOffset * 2, byteOffset * 2 + 64) || 'x', 16);
    if (!Number.isSafeInteger(value) || byteOffset * 2 + 64 > hex.length) {
      throw new Error('Robinhood RPC returned a malformed multicall result');
    }
    return value;
  };
  const array = uint(0);
  if (uint(array) !== count) throw new Error('Robinhood RPC returned an incomplete multicall result');
  return Array.from({ length: count }, (_, index) => {
    const tuple = array + 32 + uint(array + 32 + index * 32);
    const success = uint(tuple);
    if (success > 1) throw new Error('Robinhood RPC returned a malformed multicall result');
    const bytesAt = tuple + uint(tuple + 32);
    const length = uint(bytesAt);
    const data = hex.slice((bytesAt + 32) * 2, (bytesAt + 32 + length) * 2);
    if (data.length !== length * 2) throw new Error('Robinhood RPC returned a malformed multicall result');
    return success === 1 ? `0x${data}` : undefined;
  });
}

export async function verifyLaunchesOnchain(
  launches: PonsLaunch[],
  signal: AbortSignal,
): Promise<PonsLaunch[]> {
  // The allowlist also keeps a catalog-supplied contract out of the shared
  // multicall: allowFailure contains a revert, not a call that burns all gas.
  const candidates = launches.filter(
    (launch) =>
      typeof launch.factory === 'string' &&
      FACTORIES.has(launch.factory.toLowerCase()) &&
      typeof launch.token === 'string' &&
      ADDRESS_RE.test(launch.token),
  );
  // Robinhood's public RPC rate-limits shared Cloudflare egress per call: five
  // sequential batches (76 calls) never fit that budget from the edge, so no
  // complete list was ever cached. Every launch now goes in ONE Multicall3
  // eth_call per RPC, which either verifies the whole catalog or fails cleanly.
  const requests = [
    {
      jsonrpc: '2.0',
      id: 0,
      method: 'eth_call',
      params: [
        {
          to: MULTICALL3,
          data: encodeAggregate3(
            candidates.map((launch) => ({
              to: String(launch.factory),
              data: `0x${GET_LAUNCHED_TOKEN_SELECTOR}${String(launch.token).slice(2).toLowerCase().padStart(64, '0')}`,
            })),
          ),
        },
        'latest',
      ],
    },
  ];
  const verifyWithRpc = async (rpc: string, attempt: AbortController): Promise<Set<number>> => {
    if (signal.aborted) throw new Error('Robinhood RPC verification aborted');
    const onOuterAbort = (): void => attempt.abort();
    signal.addEventListener('abort', onOuterAbort, { once: true });
    const attemptTimer = setTimeout(() => attempt.abort(), RPC_ATTEMPT_TIMEOUT_MS);
    try {
      const response = await fetch(rpc, {
        method: 'POST',
        signal: attempt.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(requests),
      });
      if (!response.ok) throw new Error('Robinhood RPC verification failed');
      const raw: unknown = await response.json();
      const results = decodeAggregate3(rpcResultsById(raw, [0]).get(0), candidates.length);
      return new Set(
        candidates
          .map((_launch, index) => index)
          .filter((index) => isVerifiedLaunchResult(candidates[index]!, results[index])),
      );
    } finally {
      clearTimeout(attemptTimer);
      signal.removeEventListener('abort', onOuterAbort);
    }
  };

  const attempts = ROBINHOOD_RPCS.map(() => new AbortController());
  const pending = ROBINHOOD_RPCS.map((rpc, index) =>
    verifyWithRpc(rpc, attempts[index]!).then(
      (value) => ({ index, value }),
      () => ({ index, value: undefined }),
    ),
  );
  const remaining = new Map(pending.map((promise, index) => [index, promise]));
  const verifiedSets: Set<number>[] = [];

  while (remaining.size > 0) {
    const settled = await Promise.race(remaining.values());
    remaining.delete(settled.index);
    if (settled.value) verifiedSets.push(settled.value);

    // Robinhood's chain-operated endpoint is authoritative for current
    // mainnet state. Public mirrors still provide a 2-of-2 fallback, but a
    // mirror outage must not suppress tuples verified by the chain itself.
    if (settled.value && ROBINHOOD_RPCS[settled.index] === TRUSTED_ROBINHOOD_RPC) {
      for (const index of remaining.keys()) attempts[index]!.abort();
      return candidates.filter((_launch, index) => settled.value?.has(index));
    }

    const trustedIndex = ROBINHOOD_RPCS.indexOf(TRUSTED_ROBINHOOD_RPC);
    const trustedPending = remaining.has(trustedIndex);
    if (!trustedPending && verifiedSets.length + remaining.size < RPC_QUORUM) {
      for (const index of remaining.keys()) attempts[index]!.abort();
      throw new Error('Robinhood RPC quorum unavailable');
    }
    if (!settled.value) continue;

    const matching = verifiedSets.find(
      (candidate) =>
        candidate !== settled.value &&
        candidate.size === settled.value.size &&
        [...candidate].every((token) => settled.value?.has(token)),
    );
    if (matching) {
      if (trustedPending) continue;
      for (const index of remaining.keys()) attempts[index]!.abort();
      return candidates.filter((_launch, index) => matching.has(index));
    }
  }

  if (verifiedSets.length < RPC_QUORUM) throw new Error('Robinhood RPC quorum unavailable');

  return candidates.filter(
    (_launch, index) => verifiedSets.filter((verified) => verified.has(index)).length >= RPC_QUORUM,
  );
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      'access-control-allow-origin': '*',
      'cache-control':
        status === 200
          ? `public, max-age=60, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=86400`
          : 'no-store',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
    },
  });
}

function cacheResponse(response: Response, maxAge: number): Response {
  const cached = response.clone();
  const headers = new Headers(cached.headers);
  headers.set('cache-control', `public, max-age=${maxAge}`);
  return new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers,
  });
}

function serveCached(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set(
    'cache-control',
    `public, max-age=60, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=86400`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function safeCacheMatch(
  cache: Cache | undefined,
  key: Request,
): Promise<Response | undefined> {
  if (!cache) return undefined;
  try {
    return (await cache.match(key)) ?? undefined;
  } catch {
    // Cache availability must never take down live token discovery.
    return undefined;
  }
}

async function safeCachePut(
  cache: Cache | undefined,
  key: Request,
  response: Response,
): Promise<void> {
  if (!cache) return;
  try {
    await cache.put(key, response);
  } catch {
    // The live response remains valid even when an edge cannot persist it.
  }
}

export const onRequestGet: PagesFunction = async (context) => {
  // Some Pages direct-upload runtimes omit the Cache API global even though
  // standard Pages Functions expose it. Live discovery must still operate.
  const cache =
    typeof caches === 'undefined' ? undefined : (caches as CloudflareCacheStorage).default;
  const cacheUrl = new URL(context.request.url);
  cacheUrl.search = '';
  // Older cache entries can contain a prefix saved as a complete refresh.
  cacheUrl.pathname += '.__v2';
  const cacheKey = new Request(cacheUrl, { method: 'GET' });
  const staleUrl = new URL(cacheUrl);
  staleUrl.pathname = `${staleUrl.pathname}.__last_known_good`;
  const staleKey = new Request(staleUrl, { method: 'GET' });
  const cached = await safeCacheMatch(cache, cacheKey);
  if (cached) return serveCached(cached);

  const unavailable = async (stage: 'catalog' | 'verification'): Promise<Response> => {
    const stale = await safeCacheMatch(cache, staleKey);
    return stale
      ? serveCached(stale)
      : json({ error: 'Pons catalog is temporarily unavailable.', stage }, 503);
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let failureStage: 'catalog' | 'verification' = 'catalog';
  try {
    let launches: PonsLaunch[] = [];
    // Only a complete catalog read may replace the 24-hour last-known-good copy.
    let complete = false;
    // Both catalog pages share 5 seconds; the rest of the deadline covers one multicall per RPC (75 entries plus reference PONS).
    const catalogDeadline = AbortSignal.timeout(5_000);
    const catalogPage = async (cursor?: string): Promise<unknown> => {
      const url = cursor ? `${UPSTREAM_URL}&cursor=${encodeURIComponent(cursor)}` : UPSTREAM_URL;
      const response = await fetch(url, {
        signal: catalogDeadline,
        headers: { accept: 'application/json', 'user-agent': 'Ophis pons token-list adapter' },
      });
      if (!response.ok) throw new Error('Catalog unavailable');
      return response.json();
    };
    try {
      const first = await catalogPage();
      launches = parsePonsCatalog(first);
      complete = true;
      const cursor = (first as { nextCursor?: unknown }).nextCursor;
      const next = typeof cursor === 'string' || typeof cursor === 'number' ? String(cursor) : '';
      if (launches.length < 75 && cursor !== undefined && cursor !== null) {
        // More launches exist: a second page fills the 75-candidate budget, and page one stays
        // usable (but incomplete) if the cursor is malformed or the second page fails.
        complete = false;
        if (/^[\w.:-]{1,100}$/.test(next)) {
          try {
            launches = [...launches, ...parsePonsCatalog(await catalogPage(next))].slice(0, 75);
            complete = true;
          } catch {
            // keep page one
          }
        }
      }
    } catch {
      const stale = await safeCacheMatch(cache, staleKey);
      if (stale) return serveCached(stale);
    }
    // The known PONS deployment still requires verification when discovery is unavailable.
    failureStage = 'verification';
    const verified = await verifyLaunchesOnchain([REFERENCE_PONS, ...launches], controller.signal);
    const list = ponsTokenListFromResponse(verified);
    if (
      !list.tokens.some(
        ({ address }) => address.toLowerCase() === String(REFERENCE_PONS.token).toLowerCase(),
      )
    ) {
      throw new Error('Reference Pons launch could not be verified');
    }
    const result = json(list);
    context.waitUntil(
      Promise.all([
        safeCachePut(cache, cacheKey, cacheResponse(result, CACHE_SECONDS)),
        ...(complete ? [safeCachePut(cache, staleKey, cacheResponse(result, LAST_KNOWN_GOOD_SECONDS))] : []),
      ]).then(() => undefined),
    );
    return result;
  } catch {
    return unavailable(failureStage);
  } finally {
    clearTimeout(timer);
  }
};

export const onRequest: PagesFunction = ({ request }) =>
  json({ error: `Method ${request.method} is not allowed.` }, 405);
