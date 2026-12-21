import { readLimitedBody } from '../../_shared/readLimitedBody.ts'

interface Env {
  SATORA_API_KEY?: string
  OPHIS_RELAY_RATE_LIMITER?: DurableObjectNamespace
}

const API = 'https://api.satora.io'
const CREATES = new Set(['/swap/bitcoin/evm', '/swap/lightning/evm', '/swap/evm/bitcoin', '/swap/evm/lightning'])
const QUERY = new Set(['source_chain', 'source_token', 'target_chain', 'target_token', 'source_amount',
  'target_amount', 'bridge_target_chain', 'bridge_source_chain', 'bridge_source_token_address'])
const FIELDS = new Set(['hash_lock', 'btc_htlc_script_version', 'refund_pk', 'claim_pk', 'user_id', 'claiming_address',
  'user_address', 'target_address', 'token_address', 'evm_chain_id', 'amount_in', 'amount_out', 'gasless',
  'lightning_invoice', 'target_amount_sats', 'bridge_target_chain', 'bridge_target_token_address',
  'bridge_source_chain', 'bridge_source_token_address'])

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

async function order(request: Request, key: string): Promise<string> {
  const data = JSON.parse(await readLimitedBody(request, 12_288))
  if (data?.referral_code === 'ophis') delete data.referral_code
  if (!data || ![1, 42161].includes(data.evm_chain_id) || !/^0x[\da-f]{40}$/i.test(data.token_address) ||
      Object.keys(data).some(k => !FIELDS.has(k) || !['number', 'boolean', 'string'].includes(typeof data[k]))) {
    throw Error('Invalid order')
  }
  return JSON.stringify({ ...data, referral_code: key })
}

async function upstream(url: URL, headers: Headers, key: string, body?: string): Promise<Record<string, unknown> | Response> {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', headers, body, redirect: 'manual', signal: AbortSignal.timeout(15000),
    cf: { cacheTtlByStatus: { '100-599': -1 } },
  })
  if (response.status >= 300 && response.status < 400) return json({}, 502)
  const data = JSON.parse(await readLimitedBody(response, 131072))
  if (!data || JSON.stringify(data).includes(key)) return json({}, 502)
  if (response.ok) return data
  if (response.status >= 400 && response.status < 500) {
    const error = data.error
    return json(typeof error === 'string' && error.length <= 512 ? { error } : {}, response.status)
  }
  return json({}, 502)
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const path = url.pathname.slice('/api/bitcoin'.length)
  const create = CREATES.has(path)
  if (!create && path !== '/quote' && path !== '/referral-fee') return json({}, 404)
  if (request.method !== (create ? 'POST' : 'GET')) return json({}, 405)
  const origin = request.headers.get('origin')
  if ((create || origin) && origin !== url.origin) return json({}, 403)

  const key = env.SATORA_API_KEY
  const limiter = env.OPHIS_RELAY_RATE_LIMITER
  if (!key || !limiter) return json({}, 503)

  const target = new URL(API + path)
  let body: string | undefined
  try {
    if (create) {
      if (url.search || request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({}, 400)
      body = await order(request, key)
    } else {
      url.searchParams.forEach((value, name) => {
        if (path !== '/quote' || !QUERY.has(name) || target.searchParams.has(name) || !/^[\w-]{1,80}$/.test(value))
          throw Error('Invalid quote')
        target.searchParams.set(name, value)
      })
      target.searchParams.set('ref', key)
    }
  } catch {
    return json({}, 400)
  }

  try {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown'
    const limit = limiter.get(limiter.idFromName('bitcoin:' + (create ? 'orders:' : 'reads:') + ip))
    const result = await limit.fetch('https://bitcoin.internal/' + (create ? '' : 'reads'), { method: 'POST' })
    if (!result.ok || !(await result.json<{ success: boolean }>()).success) return json({}, 429)

    // Preserve the SDK's protocol versions without forwarding browser credentials.
    const headers = new Headers({ 'content-type': 'application/json' })
    request.headers.forEach((v, k) => {
      if (k === 'x-lendaswap-client' || /^x-satora-(?:bitcoin-htlc|arkade-vhtlc|lightning|evm-erc20-htlc|evm-native-htlc)-version$/.test(k)) headers.set(k, v)
    })
    // An unrecognized key can return HTTP 200 with a zero fee.
    const fee = new URL('/referral-fee', API)
    fee.searchParams.set('ref', key)
    const rates = await upstream(fee, headers, key)
    if (rates instanceof Response) return rates
    const { extra_fee_rate, base_fee_rate } = rates
    if (typeof extra_fee_rate !== 'number' || !(extra_fee_rate > 0 && extra_fee_rate < 1)) return json({}, 503)
    if (base_fee_rate != null && (typeof base_fee_rate !== 'number' || base_fee_rate < 0 ||
        base_fee_rate + extra_fee_rate >= 1)) return json({}, 503)
    if (path === '/referral-fee') return json({ extra_fee_rate, base_fee_rate })
    const data = await upstream(target, headers, key, body)
    return data instanceof Response ? data : json(data)
  } catch {
    return json({}, 502)
  }
}
