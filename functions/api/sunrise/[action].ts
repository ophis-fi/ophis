import { verifiesSunriseHistory } from '../../_shared/sunriseHistory.ts';
import { readLimitedBody } from '../../_shared/readLimitedBody.ts';

import {
  tradeEnabled,
  prepareStockOrder,
  executeStockOrder,
  SunriseQuoteExpiredError,
} from '../../_shared/sunriseTrade.ts';

interface Env {
  SUNRISE_APPROVAL_KEY?: string;
  SUNRISE_API_KEY?: string;
  OPHIS_RELAY_RATE_LIMITER?: DurableObjectNamespace;
}

const ISSUER = 'backpack_securities';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SPCX = 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb';
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const LABEL = /^[^<>\p{Cc}\p{Bidi_Control}]{1,128}$/u;
const MARKET_CACHE_KEY = 'https://swap.ophis.fi/api/sunrise/markets?schema=1';

interface Market {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
}
type Dict = Record<string, unknown>;
function record(value: unknown): Dict {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid Sunrise response');
  return value as Dict;
}

function amount(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[1-9]\d{0,19}$/.test(value) &&
    BigInt(value) <= 0xffffffffffffffffn
  );
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}

class SunriseError extends Error {
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.status = status;
  }
}

function providerCode(code: unknown): string {
  return typeof code === 'string' &&
    [
      'market_closed',
      'trading_paused',
      'trading_halted',
      'no_liquidity',
      'amount_too_small',
      'amount_too_large',
      'amount_not_on_step',
      'geo_blocked',
      'address_blocked',
      'rate_limited',
      'verification_rate_limited',
    ].includes(code)
    ? code
    : 'unavailable';
}

async function upstream(key: string, path: string, body?: Dict): Promise<Dict> {
  const response = await fetch('https://api.sunrise.xyz' + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(6000),
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status >= 300 && response.status < 400) throw new SunriseError('unavailable', 502);
  if (!response.ok && response.status >= 500) throw new SunriseError('unavailable', 502);
  const payload = record(JSON.parse(await readLimitedBody(response, 1_000_000)));
  if (!response.ok || payload.success !== true) {
    if (response.status === 404 && path.startsWith('/v1/orders/'))
      throw new SunriseError('not_indexed', 404);
    const code = providerCode(payload.error && record(payload.error).code);
    throw new SunriseError(
      code,
      response.status === 429 ? 429 : response.status === 403 ? 403 : 502,
    );
  }
  return record(payload.data);
}

function receipts(data: Dict, tx?: string) {
  if (
    (tx !== undefined && data.txHash !== tx) ||
    !Array.isArray(data.orders) ||
    data.orders.length > 100
  )
    throw Error('Invalid receipt');
  return data.orders.map((value) => {
    const row = record(value);
    const d = record(row.details);
    if (
      row.type !== 'rfq' ||
      typeof row.orderId !== 'string' ||
      !LABEL.test(row.orderId) ||
      typeof row.status !== 'string' ||
      ![
        'PENDING',
        'OPEN',
        'FILLED',
        'PARTIALLY_FILLED',
        'CANCELLED',
        'REFUNDED',
        'FAILED',
      ].includes(row.status)
    )
      throw Error('Invalid order');
    const hashes = [d.openTxHash, d.fillTxHash, d.cancelTxHash, d.refundTxHash].filter(
      (x) => x != null,
    );
    if (
      (tx !== undefined && !hashes.includes(tx)) ||
      typeof d.openTxHash !== 'string' ||
      !hashes.every((s) => typeof s === 'string' && SIGNATURE.test(s))
    )
      throw Error('Invalid transaction');
    for (const n of [d.deliveredAmountRaw, d.returnedAmountRaw]) {
      if (n != null && n !== '0' && !amount(n)) throw Error('Invalid fill amount');
    }
    if (row.status === 'PARTIALLY_FILLED' && d.returnedAmountRaw == null)
      throw Error('Missing returned amount');
    return {
      orderId: row.orderId,
      status: row.status === 'FILLED' && d.deliveredAmountRaw == null ? 'FINALIZING' : row.status,
      delivered: d.deliveredAmountRaw ?? null,
      returned: d.returnedAmountRaw ?? null,
      transaction: d.refundTxHash ?? d.cancelTxHash ?? d.fillTxHash ?? d.openTxHash,
    };
  });
}

async function markets(key: string): Promise<Market[]> {
  const cache =
    typeof caches === 'undefined'
      ? undefined
      : (caches as CacheStorage & { default?: Cache }).default;
  const saved = await cache?.match(MARKET_CACHE_KEY);
  if (saved) return saved.json<Market[]>();
  const items = new Map<string, Market>();
  const cursors = new Set<string>();
  const query = new URLSearchParams({ issuer: ISSUER });
  for (;;) {
    const page = await upstream(key, '/v1/tokens?' + query);
    if (!Array.isArray(page.tokens) || page.tokens.length > 1000) throw Error('Invalid catalog');
    for (const raw of page.tokens) {
      const t = record(raw);
      if (t.issuer !== ISSUER || t.chain !== 'solana' || t.assetClass !== 'stock') continue;
      if (
        typeof t.address !== 'string' ||
        !MINT.test(t.address) ||
        t.address === USDC ||
        typeof t.symbol !== 'string' ||
        t.symbol.length > 32 ||
        !LABEL.test(t.symbol) ||
        typeof t.name !== 'string' ||
        !LABEL.test(t.name) ||
        !Number.isInteger(t.decimals) ||
        typeof t.decimals !== 'number' ||
        t.decimals < 0 ||
        t.decimals > 18 ||
        items.has(t.address)
      )
        throw Error('Invalid market');
      items.set(t.address, {
        mint: t.address,
        symbol: t.symbol,
        name: t.name,
        decimals: t.decimals,
      });
    }
    const next = record(page.pagination).nextCursor;
    if (next === null) break;
    if (
      typeof next !== 'string' ||
      !next ||
      next.length > 1024 ||
      cursors.has(next) ||
      cursors.size >= 3
    )
      throw Error('Invalid cursor');
    cursors.add(next);
    query.set('cursor', next);
  }
  if (!items.size) throw Error('Empty catalog');
  const result = Array.from(items.values()).sort((a, b) => a.symbol.localeCompare(b.symbol));
  if (cache)
    await cache.put(
      MARKET_CACHE_KEY,
      Response.json(result, { headers: { 'cache-control': 'public, max-age=60' } }),
    );
  return result;
}

async function admitted(
  namespace: DurableObjectNamespace,
  name: string,
  reads: boolean,
): Promise<boolean> {
  const reply = await namespace
    .get(namespace.idFromName('sunrise:' + name))
    .fetch('https://sunrise-quota.internal/' + (reads ? 'reads' : ''), { method: 'POST' });
  if (!reply.ok) throw Error('Quota service unavailable');
  return (await reply.json<{ success: boolean }>()).success === true;
}

function stockDetails(data: Dict, selected: Market) {
  const token = record(data.token);
  if (
    token.address !== selected.mint ||
    token.issuer !== ISSUER ||
    token.chain !== 'solana' ||
    token.assetClass !== 'stock' ||
    token.decimals !== selected.decimals
  )
    throw Error('Invalid stock identity');
  if (token.stock == null) return json({ code: 'no_stock_data' }, 404);
  const stock = record(token.stock);
  if (typeof stock.ticker !== 'string' || !LABEL.test(stock.ticker) || stock.ticker.length > 32)
    throw Error('Invalid stock ticker');
  const currency =
    typeof stock.currency === 'string' && /^[A-Z]{3}$/.test(stock.currency) ? stock.currency : null;
  const exchangeName = stock.exchange == null ? null : record(stock.exchange).name;
  const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  let earnings: { date: string; value: number } | null = null;
  if (currency && Array.isArray(stock.earnings)) {
    for (const row of stock.earnings) {
      const report = record(row);
      const value = report.eps == null ? null : record(report.eps).reported;
      if (
        date(report.reportDate) &&
        number(value) &&
        (!earnings || report.reportDate > earnings.date)
      )
        earnings = { date: report.reportDate, value };
    }
  }
  const dividend =
    Array.isArray(stock.dividends) && stock.dividends.length ? record(stock.dividends[0]) : null;
  const shares = stock.shares == null ? null : record(stock.shares).outstanding;
  const count = shares == null ? null : record(shares);
  return json({
    mint: selected.mint,
    ticker: stock.ticker,
    currency,
    exchange: typeof exchangeName === 'string' && LABEL.test(exchangeName) ? exchangeName : null,
    marketCap: currency && number(stock.marketCap) && stock.marketCap >= 0 ? stock.marketCap : null,
    earnings,
    shares:
      count && date(count.date) && number(count.basic) && count.basic >= 0
        ? { date: count.date, value: count.basic }
        : null,
    dividend:
      currency &&
      dividend &&
      date(dividend.exDividendDate) &&
      number(dividend.amountPerShare) &&
      dividend.amountPerShare >= 0
        ? { date: dividend.exDividendDate, value: dividend.amountPerShare }
        : null,
  });
}

async function walletHistory(request: Request, key: string): Promise<Response> {
  let input: Dict;
  try {
    if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
      throw Error();
    input = record(JSON.parse(await readLimitedBody(request, 600)));
  } catch {
    return json({ code: 'invalid_request' }, 400);
  }
  const { wallet, issued, signature, cursor } = input;
  if (
    Object.keys(input).some((k) => !['wallet', 'issued', 'signature', 'cursor'].includes(k)) ||
    typeof wallet !== 'string' ||
    !MINT.test(wallet) ||
    (cursor !== undefined && (typeof cursor !== 'string' || !/^[\w-]{1,128}$/.test(cursor)))
  )
    return json({ code: 'invalid_request' }, 400);
  if (!(await verifiesSunriseHistory(new URL(request.url).origin, wallet, issued, signature)))
    return json({ code: 'invalid_proof' }, 403);
  const query = new URLSearchParams({ walletAddress: wallet });
  if (typeof cursor === 'string') query.set('cursor', cursor);
  const page = await upstream(key, '/v1/orders?' + query);
  const orders = receipts(page);
  const next = record(page.pagination).nextCursor;
  if (
    page.count !== orders.length ||
    (next !== null && (typeof next !== 'string' || !/^[\w-]{1,128}$/.test(next) || next === cursor))
  )
    throw Error('Invalid history page');
  return json({ orders, next });
}

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return json({ code: 'forbidden' }, 403);
  const action = params.action;
  const trading = action === 'prepare' || action === 'execute';
  const secret = env.SUNRISE_APPROVAL_KEY;
  if (trading && !tradeEnabled(secret)) return json({ code: 'not_found' }, 404);
  if (trading && origin !== url.origin) return json({ code: 'forbidden' }, 403);
  if (trading && request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
    return json({ code: 'invalid_request' }, 400);
  if (
    !trading &&
    action !== 'availability' &&
    action !== 'markets' &&
    action !== 'quote' &&
    action !== 'order' &&
    action !== 'stock' &&
    action !== 'history'
  )
    return json({ code: 'not_found' }, 404);
  if (request.method !== (trading || action === 'quote' || action === 'history' ? 'POST' : 'GET'))
    return json({ code: 'method_not_allowed' }, 405);
  const tx = url.searchParams.get('tx') ?? '';
  const mintParam = url.searchParams.get('mint') ?? '';
  if (
    action === 'order'
      ? url.searchParams.size !== 1 || !SIGNATURE.test(tx)
      : action === 'stock'
        ? url.searchParams.size !== 1 || !MINT.test(mintParam)
        : !!url.search
  )
    return json({ code: 'invalid_request' }, 400);
  const key = env.SUNRISE_API_KEY;
  const limiter = env.OPHIS_RELAY_RATE_LIMITER;
  if (action === 'availability') return json({ available: Boolean(key && limiter) });
  if (!key || !limiter) return json({ code: 'unavailable' }, 503);
  let quote: { mint: string; direction: 'buy' | 'sell'; amount: string } | undefined;
  let trader: string | undefined;
  if (action === 'quote' || action === 'prepare') {
    try {
      if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
        throw Error();
      const v = record(JSON.parse(await readLimitedBody(request, 300)));
      if (
        Object.keys(v).length !== (trading ? 4 : 3) ||
        typeof v.mint !== 'string' ||
        !MINT.test(v.mint) ||
        (v.direction !== 'buy' && v.direction !== 'sell') ||
        !amount(v.amount)
      )
        throw Error();
      if (trading) {
        if (typeof v.trader !== 'string' || !MINT.test(v.trader)) throw Error();
        trader = v.trader;
      }
      quote = { mint: v.mint, direction: v.direction, amount: v.amount };
    } catch {
      return json({ code: 'invalid_request' }, 400);
    }
  }
  try {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    if (
      !(await admitted(limiter, action + ':ip:' + ip, !quote && !trading)) ||
      !(await admitted(limiter, action + ':global', !quote && !trading))
    )
      return json({ code: 'rate_limited' }, 429);
    if (action === 'execute' && tradeEnabled(secret)) {
      try {
        return json(await executeStockOrder(request, key, secret));
      } catch (error) {
        if (error instanceof SunriseQuoteExpiredError) return json({ code: 'quote_expired' }, 409);
        return json({ code: 'invalid_submission' }, 400);
      }
    }
    if (action === 'history') return await walletHistory(request, key);
    if (action === 'order') {
      const orders = receipts(await upstream(key, '/v1/orders/' + tx), tx);
      return orders.length ? json({ orders }) : json({ code: 'not_indexed' }, 404);
    }
    const listed = await markets(key);
    if (action === 'stock') {
      const selected = listed.find((m) => m.mint === mintParam);
      if (!selected) return json({ code: 'unknown_market' }, 400);
      return stockDetails(await upstream(key, '/v1/tokens/' + mintParam), selected);
    }
    if (!quote)
      return json({
        markets: listed,
        defaultMint: listed.find((t) => t.mint === SPCX)?.mint ?? listed[0]?.mint,
      });
    const { mint, direction, amount: requested } = quote;
    if (!listed.some((t) => t.mint === mint)) return json({ code: 'unknown_market' }, 400);
    const fromToken = direction === 'buy' ? USDC : mint;
    const toToken = direction === 'buy' ? mint : USDC;
    const previewDeadline = Date.now() + 10_000;
    const supported =
      tradeEnabled(secret) && listed.some((t) => t.mint === mint && t.decimals === 6);
    if (trading && !supported) return json({ code: 'unsupported_order' }, 422);
    const data = await upstream(key, '/v1/quotes', {
      fromToken,
      toToken,
      fromAmount: requested,
      ...(trader && { fromAddress: trader }),
    });
    if (!Array.isArray(data.quotes)) throw Error('Invalid quotes');
    const q = data.quotes.map(record).find((t) => t.routeName === 'rfq-fill');
    if (!q) {
      const reasons = Array.isArray(data.unavailableRoutes)
        ? data.unavailableRoutes.map(record)
        : [];
      const why =
        reasons.find((t) => t.routeName === 'rfq-fill') ?? reasons.find((t) => t.routeName == null);
      return json({ code: providerCode(why?.code) }, 422);
    }
    if (
      q.fromToken !== fromToken ||
      q.toToken !== toToken ||
      !amount(q.fromAmount) ||
      !amount(q.toAmount) ||
      BigInt(q.fromAmount) > BigInt(requested) ||
      (direction === 'sell' && q.fromAmount !== requested)
    )
      throw Error('Invalid quote terms');
    const refreshAt =
      q.expiresAt == null
        ? previewDeadline
        : Math.min(previewDeadline, Date.parse(String(q.expiresAt)));
    if (!Number.isFinite(refreshAt) || refreshAt <= Date.now()) throw Error('Stale quote');
    if (trader && supported) {
      try {
        return json(
          await prepareStockOrder(
            secret,
            { mint, direction, trader, fromAmount: q.fromAmount, toAmount: q.toAmount },
            fromToken,
            toToken,
            q,
          ),
        );
      } catch {
        return json({ code: 'unsupported_order' }, 422);
      }
    }
    return json({
      ...(supported && { canTrade: true }),
      fromAmount: q.fromAmount,
      toAmount: q.toAmount,
      refreshAt,
    });
  } catch (error) {
    return error instanceof SunriseError
      ? json({ code: error.message }, error.status)
      : json({ code: 'unavailable' }, 502);
  }
};
