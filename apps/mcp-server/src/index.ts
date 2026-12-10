/**
 * Ophis MCP server (Cloudflare Worker, Streamable HTTP at /mcp).
 *
 * Agent-facing tools for the Ophis DEX:
 *   parse_intent     — natural language -> structured swap intent (LibertAI Qwen)
 *   resolve_token    — trusted token symbol -> canonical address (anti-spoof)
 *   get_quote        — quote from the chain's Ophis orderbook
 *   build_order      — a bounded, ready-to-sign EIP-712 order (receiver pinned)
 *   validate_order   — offline preflight for externally-built orders
 *   submit_order     — relay a PRE-SIGNED order to the orderbook (no keys held here)
 *   get_integrator_earnings: routed volume, Ophis base fee, and integrator own fee on externally hosted chains
 *   list_chains      — supported chains + orderbook host + settlement contract
 *   get_balances     — native + ERC-20 balances on one chain (public RPC multicall)
 *   get_portfolio    — native + ERC-20 balances across many chains
 *   get_gas          — current gas price for a chain (EIP-1559 + legacy)
 *   get_token_chart  — token OHLCV history (keyless GeckoTerminal)
 *   expected_surplus — Ophis vs all-DEX-aggregator beat-the-market bps
 *
 * The server holds NO private keys and never signs. build_order returns a
 * payload the calling agent signs with its own key. Public + unauthenticated:
 * every backing endpoint is already public. submit_order relays caller-signed
 * orders and registers their owners for indexing; the other tools read or build.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { OPHIS_FEE_CHAIN_IDS } from '@ophis/sdk'
import { createMcpHandler } from 'agents/mcp'

import { PUBLIC_RPCS } from './ophis.js'
import { readHostedPoolChart } from './hostedChart.js'
import { OPHIS_TOOL_NAMES, registerOphisTools, SERVER_INFO } from './tools.js'

/** Cloudflare Workers rate-limit binding (unsafe.bindings type "ratelimit"). */
interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/** Cloudflare Workers Analytics Engine dataset binding (minimal shape; the
 *  full type comes from @cloudflare/workers-types once cf-typegen runs, but a
 *  local interface keeps this file self-contained, matching the RateLimit
 *  pattern above). Analytics Engine is available on the Workers free plan. */
interface AnalyticsEngineDataset {
  writeDataPoint(point: { indexes?: string[]; blobs?: string[]; doubles?: number[] }): void
}

interface Env {
  MCP_RATE_LIMIT?: RateLimit
  /** Optional server-wide default affiliate referral code. When set, build_order
   *  embeds it in appData unless the call passes its own referrerCode. Lets an
   *  operator attribute every order from their MCP instance to their own code. */
  OPHIS_DEFAULT_REFERRER_CODE?: string
  /** Rebate-indexer base URL. submit_order pings {base}/tier/<owner> to register
   *  a referrer-tagged order's owner for indexing (so the affiliate is actually
   *  credited). Defaults to the production indexer. */
  OPHIS_REBATES_API?: string
  /** Optional funnel-telemetry dataset. When bound, each /mcp JSON-RPC call
   *  writes one privacy-preserving data point (tool name, a hashed consumer id,
   *  user-agent presence, origin presence, chain ID). Absent binding = no-op. */
  MCP_ANALYTICS?: AnalyticsEngineDataset
}

const TELEMETRY_METHODS = new Set(['initialize', 'notifications/initialized', 'notifications/cancelled', 'ping', 'tools/list'])

/**
 * Record one funnel data point per JSON-RPC item, fully non-blocking and
 * failure-swallowed. Distinguishes real quote/build consumers from crawlers and
 * health-checks so the anonymous ~2k req/day on this endpoint can be measured
 * (strategy experiment 1). The consumer id is the first 16 hex of a SHA-256 of
 * `ip|ua`; the raw IP is never stored.
 */
async function recordTelemetry(
  analytics: AnalyticsEngineDataset,
  items: unknown[],
  ip: string,
  ua: string,
  hasOrigin: boolean,
): Promise<void> {
  const enc = new TextEncoder()
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(`${ip}|${ua}`))
  const consumer = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16)
  const userAgent = ua ? 'user-agent' : 'no-user-agent'
  const browser = hasOrigin ? 'origin' : 'no-origin'
  for (const item of items) {
    const it = item as { method?: unknown; params?: { name?: unknown; arguments?: { chainId?: unknown } } }
    if (typeof it?.method !== 'string') continue
    const isToolCall = it.method === 'tools/call'
    const tool = isToolCall ? OPHIS_TOOL_NAMES.find((name) => name === it.params?.name) : undefined
    const method = TELEMETRY_METHODS.has(it.method) ? it.method : 'unknown'
    const label = isToolCall ? tool ?? 'unknown' : `rpc:${method}`
    const chain = it.params?.arguments?.chainId
    const chainId = tool && typeof chain === 'number' && (OPHIS_FEE_CHAIN_IDS.includes(chain) || Object.hasOwn(PUBLIC_RPCS, chain))
      ? String(chain) : ''
    analytics.writeDataPoint({
      indexes: [label],
      blobs: [label, consumer, userAgent, browser, chainId],
      doubles: [1],
    })
  }
}

function serveMcp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  // Each request gets its own transport; the tools carry no session state.
  const server = new McpServer(SERVER_INFO)
  registerOphisTools(server, {
    readPoolChart: readHostedPoolChart,
    defaultReferrerCode: env.OPHIS_DEFAULT_REFERRER_CODE,
    rebatesApi: env.OPHIS_REBATES_API,
  })
  return createMcpHandler(server, { enableJsonResponse: true })(request, env, ctx)
}

const INFO = {
  name: 'Ophis MCP',
  version: SERVER_INFO.version,
  description: 'Agent-facing tools for the Ophis DEX: parse swap intents, resolve token symbols to canonical addresses (anti-spoof), fetch quotes, build bounded signable orders, submit signed orders, look up routed volume, the Ophis base fee, and integrator own fees on externally hosted chains, read balances and portfolios, gas, token OHLCV charts, and beat-the-market surplus.',
  transport: { type: 'streamable-http', endpoint: '/mcp' },
  tools: OPHIS_TOOL_NAMES,
  docs: 'https://docs.ophis.fi/',
  source: 'https://github.com/ophis-fi/ophis',
  security:
    'Holds no private keys. The order receiver is unconditionally pinned to the owner (no custom-receiver option is exposed): build_order only builds owner-receiver orders and submit_order refuses to relay any non-owner-receiver order. The agent signs locally.',
} as const

// Abuse caps for the public, unauthenticated endpoint (audit finding #1/#2):
// the agents SDK forwards a JSON-RPC batch array bounded only by 4 MiB, so one
// POST could fan out to thousands of upstream LLM/orderbook hits. Cap the batch
// size and total body, and rate-limit per IP, BEFORE delegating to the transport.
const MAX_BATCH = 8
const MAX_BODY_BYTES = 256 * 1024
const RATE_KEY_FALLBACK = 'anon'

function rpcError(httpStatus: number, code: number, message: string): Response {
  return Response.json({ jsonrpc: '2.0', error: { code, message }, id: null }, { status: httpStatus })
}

/** Count bytes while reading, so undeclared/chunked bodies cannot exhaust the Worker. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let body = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return body + decoder.decode()
      size += value.byteLength
      if (size > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {})
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/health') {
      return Response.json({ status: 'ok', name: SERVER_INFO.name, version: SERVER_INFO.version })
    }
    if (url.pathname === '/' || url.pathname === '/.well-known/mcp') {
      return Response.json(INFO, { headers: { 'cache-control': 'public, max-age=300' } })
    }

    // RFC 9116 disclosure path (mcp.ophis.fi is a Worker, not a Pages static host).
    if (url.pathname === '/.well-known/security.txt') {
      return new Response(
        [
          '# Ophis security disclosure',
          '# Full policy: https://github.com/ophis-fi/ophis/blob/main/SECURITY.md',
          'Contact: mailto:clement@aleph.cloud',
          'Expires: 2027-06-05T00:00:00.000Z',
          'Preferred-Languages: en',
          'Canonical: https://mcp.ophis.fi/.well-known/security.txt',
          'Policy: https://github.com/ophis-fi/ophis/blob/main/SECURITY.md',
          '',
        ].join('\n'),
        { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } },
      )
    }

    if (url.pathname === '/mcp' || url.pathname.startsWith('/mcp/')) {
      // Per-IP rate limit (per-colo, best-effort) — caps brute abuse of the
      // public proxy; combined with the batch cap below it closes the
      // one-POST-to-many-upstream-calls amplification path.
      const ip = request.headers.get('cf-connecting-ip') ?? RATE_KEY_FALLBACK
      if (env.MCP_RATE_LIMIT) {
        const { success } = await env.MCP_RATE_LIMIT.limit({ key: ip })
        if (!success) return rpcError(429, -32000, 'Rate limit exceeded. Slow down.')
      }

      // Stateless tools never send unsolicited events; do not open idle SSE streams.
      if (request.method === 'GET') return new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS' } })

      if (request.method === 'POST') {
        const body = await readBody(request)
        if (body === null) {
          return rpcError(413, -32600, `Request body exceeds ${MAX_BODY_BYTES} bytes.`)
        }
        try {
          const parsed = JSON.parse(body)
          if (Array.isArray(parsed) && parsed.length > MAX_BATCH) {
            return rpcError(429, -32600, `JSON-RPC batch too large (max ${MAX_BATCH} requests per call).`)
          }
          // Funnel telemetry: fully non-blocking (ctx.waitUntil) and
          // failure-swallowed, so the request path never waits on or fails from
          // it. No-op when MCP_ANALYTICS is unbound.
          if (env.MCP_ANALYTICS) {
            const items = Array.isArray(parsed) ? parsed : [parsed]
            const ua = request.headers.get('user-agent') ?? ''
            const hasOrigin = request.headers.get('origin') !== null
            ctx.waitUntil(recordTelemetry(env.MCP_ANALYTICS, items, ip, ua, hasOrigin).catch(() => {}))
          }
        } catch {
          // Malformed JSON — let the MCP transport return the proper parse error.
        }
        // The body stream is consumed above; hand the transport an equivalent request.
        const rebuilt = new Request(request.url, { method: 'POST', headers: request.headers, body })
        return serveMcp(rebuilt, env, ctx)
      }

      return serveMcp(request, env, ctx)
    }

    return new Response('Not found. MCP endpoint: /mcp', { status: 404 })
  },
}
