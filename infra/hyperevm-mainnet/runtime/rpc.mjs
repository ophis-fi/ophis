// Private HyperEVM read path. No URL, upstream selector or write method is
// accepted from clients. Keep the two matching votes even under pressure.
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { isDeepStrictEqual as same } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { verifiedArchive } from './archive.mjs'

const hosts = {
  bloxroute: 'https://hyperliquid.rpc.blxrbdn.com',
  hypurr: 'https://rpc.hypurrscan.io',
  official: 'https://rpc.hyperliquid.xyz/evm',
  publicnode: 'https://hyperliquid-rpc.publicnode.com',
  pocket: 'https://hyperliquid.api.pocket.network/',
  purroof: 'https://rpc.purroofgroup.com',
  drpc: 'https://hyperliquid.drpc.org',
  nodeflare: 'https://rpc.nodeflare.app/hl/public',
  sentio: 'https://hyperevm.rpc.sentio.xyz',
  blockvectra: 'https://api.blockvectra.com/v1/hyperevm_mainnet/public',
  blockreq: 'https://hyperevm-rpc.blockreq.com/v1/rpc/public',
  swift: 'https://rpc.swiftnodes.io/rpc/hyperliquid',
}
// Public endpoints only. Do not spend the dRPC account used for other chains.
const ceilings = { bloxroute: 98, hypurr: 145, official: 78, publicnode: 300, pocket: 90, purroof: 240, drpc: 165, nodeflare: 180, sentio: 40, blockreq: 24, swift: 45, blockvectra: 90 }
// Shared across all methods on each public endpoint, per relay process.
const reserves = {
  drpc: {window:21600000, max:12000, ten:30, second:6},
  nodeflare: {window:86400000, max:16000, ten:36, second:4},
  sentio: {window:3600000, max:600, ten:12, second:3},
  blockvectra: {window:86400000, max:6000, ten:18, second:3},
}
const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/
const HASH = /^0x[0-9a-f]{64}$/
const ADDRESS = /^0x[0-9a-f]{40}$/i
const quantity = x => typeof x === 'string' && QUANTITY.test(x)
const number = x => quantity(x) && Number.isSafeInteger(Number(x))
const state = ['publicnode', 'purroof', 'drpc', 'nodeflare']
// Some public dRPC replicas return only five fee samples.
const fees = ['publicnode', 'purroof', 'nodeflare', 'sentio', 'blockreq']
const recent = ['bloxroute', 'hypurr', 'official']
const fullHeaders = [...recent, 'publicnode']
const historic = ['hypurr', 'official', 'publicnode']
// Purroof returned different transaction lists at 55234448, 55234484 and 55234523.
// Keep it for pinned state only, never for header or log votes.
const catchup = ['publicnode', 'bloxroute', 'hypurr']
const price = ['official', 'hypurr', 'bloxroute']
const gas = ['official', 'publicnode', 'hypurr', 'bloxroute']
// Keep numbered backfills from spending both head providers' budgets at once.
const numbered = [recent, price, catchup]
const methods = new Set([
  'eth_chainId', 'net_version', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getBlockByHash',
  'eth_getLogs', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getCode',
  'eth_gasPrice', 'eth_feeHistory', 'eth_maxPriorityFeePerGas', 'eth_getBalance',
  'eth_getTransactionCount', 'eth_call', 'eth_estimateGas', 'eth_getStorageAt',
])
const bad = (message = 'inconsistent or unavailable RPC') => { throw new Error(message) }
const now = () => Math.floor(Date.now() / 1000)
const short = body => createHash('sha256').update(body).digest('hex')

// Providers count encoded bytes differently. Size isn't in the block header.
function matches(method, a, b) {
  if (method.startsWith('eth_getBlockBy') && a && b)
    return same({ ...a, size:undefined }, { ...b, size:undefined })
  return same(a,b)
}

async function beforeStandby(pair,ms = 800) {
  let timer
  try {
    return await Promise.race([pair,new Promise(done => { timer = setTimeout(done,ms) })])
  } finally { clearTimeout(timer) }
}

async function transport(host, method, params, timeout = 3200) {
  const r = await fetch(hosts[host], {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
    headers: { 'content-type': 'application/json', 'user-agent': 'Ophis/1.0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!r.ok) {
    await r.body?.cancel()
    throw Object.assign(new Error('upstream refused'), { status: r.status, retry: Number(r.headers.get('retry-after')) })
  }
  const chunks = []
  let size = 0
  for await (const chunk of r.body) {
    if ((size += chunk.length) > 4_194_304) bad('oversized response')
    chunks.push(chunk)
  }
  const row = JSON.parse(Buffer.concat(chunks).toString())
  if (row.id !== 1 || row.jsonrpc !== '2.0' || ('error' in row) === ('result' in row)) bad('bad response')
  if ('result' in row) {
    if (row.result?.revert !== undefined) bad('invalid byte result')
    return row.result
  }
  if ((row.error?.code === -32001 && /^block not found:/.test(row.error.message)) ||
      (row.error?.code === -32602 && /^request beyond head block:/.test(row.error.message)))
    throw Object.assign(new Error('missing block'), {missingBlock:true})
  if (['eth_call','eth_estimateGas'].includes(method) && row.error?.code === 3 &&
      typeof row.error.data === 'string' && /^0x(?:[a-fA-F0-9]{2})*$/.test(row.error.data)) {
    return { revert: row.error.data }
  }
  bad('upstream error')
}

export function router(send = transport, archive = () => undefined) {
  const pending = new Map(), cache = new Map(), byHash = new Map(), limits = new Map()
  let generation = randomUUID()
  const stats = { calls: {}, sent: {}, errors: {}, held: 0, joined: 0, hits: 0, archive: 0, fallback: 0, hedged: 0 }
  let tip, tipAt = 0, lastHeight = 0
  const bump = (m,k) => { m[k] = (m[k] || 0) + 1 }
  function available(host,t) {
    const budget = limits.get(host)
    if (!budget) return true
    if (host === 'pocket' && t - budget.times.at(-4) < 1000) return false
    if (host === 'blockreq' && t - budget.times.at(-2) < 1000) return false
    if (host === 'swift' && t - budget.times.at(-1) < 1000) return false
    const cap = reserves[host]
    if (cap && (t - budget.times.at(-cap.max) < cap.window || t - budget.times.at(-cap.ten) < 10000)) return false
    const oldest = budget.times.at(-ceilings[host])
    return t >= budget.until && (oldest === undefined || t - oldest >= 60000)
  }
  function ranked(hosts,near = false,t = performance.now()) {
    const slow = h => Number(hosts === state || hosts === gas || hosts === fees
      ? t < limits.get(h)?.stateLagUntil
      : t < limits.get(h)?.slowUntil || (near && t < limits.get(h)?.lagUntil))
    const pool = hosts.filter(h => available(h,t))
    // Keep the fee provider out of normal state traffic.
    if (hosts === state && (!pool.includes('publicnode') || slow('publicnode')) &&
        ['purroof','nodeflare'].some(h => t < limits.get(h)?.until) && available('sentio',t))
      pool.push('sentio')
    return { pool:pool.sort((a,b) => slow(a)-slow(b)), slow }
  }
  function headerPool(preferred,near = true,depth = 0) {
    // A held peer cannot vote. Use the other full-block providers for the same height.
    const t = performance.now()
    const behind = t < limits.get('publicnode')?.stateLagUntil
    // Pocket can share a delayed tip with PublicNode. Never count them together.
    const usePocket = preferred === catchup && depth >= 64 && behind && available('pocket',t)
    const recovering = (near || (preferred === catchup && depth <= 64)) && behind
    const providers = usePocket ? ['pocket',...recent] : [...new Set([...preferred,...fullHeaders])]
    const {pool,slow} = ranked(providers,near,t)
    // Let a healthy peer verify missing heights without using the delayed state replica.
    // This reserve only handles recent numbered headers, never logs or archive checks.
    const index = pool.indexOf('publicnode')
    if (recovering && index !== -1) {
      pool.splice(index,1)
      if (available('swift',t) && !slow('swift')) pool.splice(index,0,'swift')
      pool.push('publicnode')
    }
    if (pool.length < 2) bad('header budget held')
    // Prefer a healthy tie-breaker for 30 seconds after a timed-out peer rejoins.
    if (pool[3] && !slow(pool[3]) && t < limits.get(pool[2])?.slowUntil + 30000)
      [pool[2],pool[3]] = [pool[3],pool[2]]
    // The public trial only serves recent blocks. Keep at least one regular source.
    // Two held sources are already absent from the pool. Preserve the same reserve as for slow peers.
    const delayed = pool.findIndex(slow)
    if (near && !pool.includes('swift') && delayed !== 0 && (delayed > 0 || pool.length === 2) &&
        available('blockreq',t) && !slow('blockreq')) {
      const i = delayed > 0 ? delayed : pool.length
      pool.splice(i,0,'blockreq')
      // Prefer other header sources after 60 official requests to leave room for gas votes.
      const j = pool.indexOf('official')
      if (i >= 2 && j >= 0 && j < i && t - limits.get('official')?.times.at(-60) < 60000) {
        pool.splice(j,1)
        pool.splice(i,0,'official')
      }
    }
    return pool
  }
  async function read(host, method, params, propagating = false, timeout) {
    const budget = limits.get(host) || { times: [], until: 0 }
    limits.set(host, budget)
    const t = performance.now()
    const cap = reserves[host]
    const times = budget.times
    const window = cap?.window ?? 60000
    while (times.length && t - times[0] >= window) times.shift()
    // Reserve capacity for short outages without consuming shared IP quotas.
    const feeReserve = host === 'sentio' && method !== 'eth_feeHistory' &&
      t - times.at(-cap.max / 2) < cap.window
    // Keep a slot for chain, balance and code checks during quote bursts.
    const healthReserve = host === 'blockvectra' && (method === 'eth_call' || method === 'eth_feeHistory') &&
      (t - times.at(-2) < 1000 || t - times.at(-12) < 10000 || t - times.at(-3000) < cap.window)
    if (feeReserve || healthReserve || !available(host,t) || (cap && t - times.at(-cap.second) < 1000)) {
      bump(stats.errors,host + '.budget')
      bad('budget held')
    }
    budget.times.push(t)
    bump(stats.sent,host + '.' + method)
    const header = method.startsWith('eth_getBlockBy')
    const defer = () => { budget.slowUntil = performance.now() + 30000 }
    const timer = header && setTimeout(defer,1600)
    try {
      const result = await send(host,method,params,timeout)
      if (header && !result) {
        const depth = Number(tip?.number) - Number(params[0])
        if (method === 'eth_getBlockByNumber' && (params[0] === 'latest' || (depth >= 0 && depth <= 10)))
          budget.lagUntil = performance.now() + 15000
        bad('missing header')
      }
      if (['eth_getBalance','eth_getTransactionCount','eth_maxPriorityFeePerGas'].includes(method) &&
          !quantity(result)) bad('invalid quantity')
      if (method === 'eth_call' || method === 'eth_getCode') {
        const bytes = method === 'eth_call' ? result?.revert ?? result : result
        if (typeof bytes !== 'string' || bytes.length%2 || !/^0x[0-9a-fA-F]*$/.test(bytes)) bad('invalid byte result')
      }
      if (method === 'eth_gasPrice' && (!number(result) || !Number(result))) bad('invalid gas estimate')
      if (method === 'eth_estimateGas' && !result?.revert &&
          (!number(result) || Number(result)<21000)) bad('invalid gas limit')
      if (method === 'eth_feeHistory') {
        const [count,end,percentiles] = params
        if (result?.baseFeePerGas?.length !== Number(count)+1 ||
            !Array.isArray(result.baseFeePerGas) || !result.baseFeePerGas.every(number) ||
            !number(result.oldestBlock) || Number(result.oldestBlock) !== Number(end)-Number(count)+1 ||
            (percentiles.length && (result?.reward?.length !== Number(count) ||
              !result.reward.every(row => Array.isArray(row) && row.length === percentiles.length && row.every(number))))) {
          bump(stats.errors,host + '.incomplete')
          bad('short fee history')
        }
      }
      return result
    } catch (e) {
      bump(stats.errors,host + (Number.isInteger(e.status) ? '.' + e.status : '.read'))
      if (e.missingBlock && !header && state.includes(host)) {
        if (!propagating) budget.stateLagUntil = performance.now() + 15000
        bump(stats.errors,host + '.missingBlock')
      }
      if ([429,403].includes(e.status)) budget.until = performance.now() + Math.max(e.retry || 0, 60) * 1000
      if (header && ['TimeoutError','AbortError','TypeError'].includes(e.name)) defer()
      throw e
    } finally { if (timer) clearTimeout(timer) }
  }
  // Re-rank after both primaries fail. Keep the gas reserve and never re-use a voter.
  const untried = (pool, peers) => peers.filter(h => h !== pool[0] && h !== pool[1])
  async function agree(pool,method,params,refreshHeaders,healthUntil) {
    const block = params[method === 'eth_getStorageAt' ? 2 : 1]
    const snapshot = pool === state || pool === fees
    const pinned = snapshot && (block?.requireCanonical || number(block))
    const started = performance.now()
    // Two accounts, three code reads and authorization can span three reserve windows.
    const extraWindow = ['eth_getCode','eth_getBalance','eth_getTransactionCount'].includes(method)
    const deadline = h => Math.min(started+(h === 'blockvectra' && extraWindow ? 2100 : 1050),healthUntil ?? Infinity)
    const epoch = generation
    const pendingNonce = method === 'eth_getTransactionCount' && block === 'pending'
    let usedReserve = false
    function recentPin() {
      if (epoch !== generation || !tip || now()-Number(tip.timestamp) > 5) return false
      if (method === 'eth_chainId') return true
      if (!['eth_call','eth_getCode','eth_getBalance','eth_feeHistory'].includes(method) &&
          !(method === 'eth_getTransactionCount' && number(block))) return false
      const height = number(block) ? block : byHash.get(block?.blockHash)?.number
      const depth = Number(tip.number)-Number(height)
      return depth >= 0 && depth <= 8 && (height === block || ancestor(height)?.hash === block.blockHash)
    }
    const equal = (a,b) => (!usedReserve || recentPin()) && matches(method,a,b)
    if (snapshot) {
      const peers = pool
      const {pool:active,slow} = ranked(peers,true)
      pool = active
      // Preserve the pending tag and fee reserve if the normal nonce peers are held.
      if (pendingNonce && !pool.includes('sentio') && available('sentio',started)) pool.push('sentio')
      // Queue only a near ten-second slot, never a provider refusal.
      const standbys = recentPin() ? [...peers,'blockvectra'] : peers
      if (pinned || healthUntil) for (const host of standbys) {
        if (!reserves[host] || pool.includes(host)) continue
        const budget = limits.get(host)
        if (available(host,started) || (budget && started >= budget.until && available(host,deadline(host)) &&
            budget.times.at(-reserves[host].ten) + 10000 > started)) pool.push(host)
      }
      // A late pair can consume the whole freshness window before the reserve is tried.
      if (pinned && pool.includes('blockvectra') && state.slice(0,2).every(h => started < limits.get(h)?.stateLagUntil)) {
        if (peers === fees && available('drpc',started)) pool.splice(pool.indexOf('blockvectra'),0,'drpc')
        pool.sort((a,b) => slow(a)-slow(b))
      }
      if (pool.length < 2) bad('state budget held')
    }
    async function vote(host) {
      // Other header reads can use a slot or time out during the primary wait.
      if (method === 'eth_chainId' && host === 'swift') {
        host = ranked(['swift','blockreq']).pool[0]
        if (!host) bad('header budget held')
      }
      // During a primary hold, wait for the next burst slot without exceeding the standby's limits.
      if ((pinned || healthUntil) && reserves[host] && (host === 'blockvectra' || !available(host,performance.now()) || state.slice(0,2).some(h => {
        const peer = limits.get(h)
        return performance.now() < peer?.until || performance.now() < peer?.stateLagUntil
      }))) {
        // Recheck the sliding window after another simultaneous waiter wakes up.
        for (;;) {
          const times = limits.get(host)?.times, cap = reserves[host]
          const next = Math.max(times?.at(-cap.second) + 1000 || 0, times?.at(-cap.ten) + 10000 || 0)
          const wait = next - performance.now()
          if (!(wait > 0 && next <= deadline(host))) break
          await delay(Math.ceil(wait)+1)
        }
      }
      const propagating = pinned && host === 'publicnode' && tip &&
        (block === tip.number || block.blockHash === tip.hash) && now()-Number(tip.timestamp) <= 2
      if (host === 'blockvectra') {
        if (!recentPin()) bad('stale pin')
        usedReserve = true
      }
      const submit = lag => {
        const timeout = healthUntil ? Math.min(reserves[host] ? 1200 : 2400,Math.floor(healthUntil-performance.now()))
          : method === 'eth_gasPrice' ? 1000 : pendingNonce ? 1100 : 3200
        if (timeout <= 0) bad('health deadline')
        return read(host,method,params,lag,timeout)
      }
      try {
        return await submit(propagating)
      } catch (e) {
        // A replica may briefly lag a pinned block. Spare the solver a second full timeout.
        if (host === 'blockvectra' || !pinned || e.status || (e.missingBlock && !reserves[host] && !propagating) || e.message === 'budget held' ||
            e.message === 'invalid byte result' || e.message === 'health deadline' ||
            e.name === 'TimeoutError' || e.name === 'AbortError') throw e
        const wait = propagating && e.missingBlock ? 450 : 700
        if (healthUntil && performance.now()+wait >= healthUntil) throw e
        await delay(wait)
        return submit(false)
      }
    }
    // Fill only missing votes, never arbitrate a disagreement with a reserve.
    async function complete(votes,start) {
      while (votes.length < 2) {
        const end = start + (2 - votes.length)
        if (end > pool.length) bad()
        const round = pool.slice(start,end).map(vote)
        votes.push(...fulfilled(await Promise.allSettled(round)))
        start = end
      }
      if (!equal(...votes)) bad()
      return votes[0]
    }
    const primary = pool.slice(0,2).map(vote)
    const settled = Promise.allSettled(primary)
    const header = method.startsWith('eth_getBlockBy')
    const fulfilled = rows => rows.filter(r => r.status === 'fulfilled').map(r => r.value)
    // Wait for a real failure before using the emergency state reserve.
    const feeReserve = method === 'eth_feeHistory' && pool.slice(0,3).includes('drpc')
    const emergency = feeReserve || pool.slice(0,3).includes('blockvectra') ||
      (pool[2] === 'sentio' && method !== 'eth_feeHistory')
    if (pool.length >= 3 && !emergency && (pinned || header || healthUntil)) {
      // A full transport timeout can consume most of a solver's five-second snapshot.
      // Keep both original votes eligible if the standby is throttled or disagrees.
      if (!await beforeStandby(settled,header ? 800 : 1200)) {
        stats.hedged++
        const [left,right] = primary, spare = vote(pool[2])
        async function pair(a,b) {
          const [x,y] = await Promise.all([a,b])
          if (!equal(x,y)) bad()
          return x
        }
        try {
          const result = Promise.any([pair(left,right),pair(left,spare),pair(right,spare)])
          // A quick rejection still leaves time to replace missing votes.
          const settledEarly = () => true
          if (!header || await beforeStandby(result.then(settledEarly,settledEarly))) {
            try { return await result } catch {
              // Only replace an absent vote. Two different replies remain a conflict.
              const votes = fulfilled(await Promise.allSettled([left,right,spare]))
              if (votes.length >= 2) bad()
              return await complete(votes,3)
            }
          }
          // A second stall can also block backfill. Keep all comparisons on the same numbered block.
          const extra = pool[3] || ranked(pool.includes('pocket') ? recent : fullHeaders).pool.find(h => !pool.includes(h))
          if (!extra) return await result
          const last = vote(extra)
          return await Promise.any([result,pair(left,last),pair(right,last),pair(spare,last)])
        } catch {
          bump(stats.errors,'noQuorum.'+method)
          bad()
        }
      }
    }
    const first = await settled
    const votes = fulfilled(first)
    if (refreshHeaders && !votes.length)
      pool = [...pool.slice(0,2),...untried(pool,refreshHeaders())]
    if (votes.length === 2 && equal(...votes)) return votes[0]
    if (votes.length === 2 && (usedReserve || feeReserve)) bad()
    // Neither pending read returned data. Ask unused peers only, with the original pending tag.
    const unavailablePair = pendingNonce && first.every(r => r.status === 'rejected' &&
      ([429,403].includes(r.reason?.status) || ['TimeoutError','AbortError'].includes(r.reason?.name)))
    const canReplace = header || healthUntil || method === 'eth_gasPrice'
    if ((!votes.length && (pinned || unavailablePair || canReplace)) || (votes.length === 1 && (snapshot || canReplace))) {
      const match = await complete(votes,2).catch(() => undefined)
      if (match !== undefined) {
        stats.fallback++
        return match
      }
    } else if (pool.length >= 3 && votes.length &&
        !(votes.length === 2 && (pool[2] === 'blockvectra' || pendingNonce && pool[2] === 'sentio'))) {
      const third = await vote(pool[2]).catch(() => undefined)
      if (third !== undefined && votes.some(v => equal(v,third))) {
        stats.fallback++
        return third
      }
      // The unpinned price can move between requests. Discard the whole
      // round and require a new pair. Never mix rounds or retry a refusal.
      if (method === 'eth_gasPrice' && votes.length === 2 && third !== undefined) {
        bump(stats.errors,'price.split')
        // A new block can land during a refresh. Only retry complete, split
        // rounds, adding the fourth price source if it is healthy.
        for (const wait of [350,450,600]) {
          if (performance.now()+wait > started+2300) break
          await delay(wait)
          if (performance.now() > started+2300) break
          const peers = wait === 350 ? pool.slice(0,3) : ranked(gas).pool
          if (peers.length < 3) break
          const prices = fulfilled(await Promise.allSettled(peers.map(vote)))
          const agreed = new Set(prices.filter((p,i) => prices.indexOf(p) !== i))
          if (agreed.size === 1) {
            stats.fallback++
            return agreed.values().next().value
          }
          if (agreed.size || prices.length !== peers.length) break
        }
      }
    }
    bump(stats.errors,'noQuorum.'+method)
    bad()
  }
  function once(key, life, task) {
    const started = generation
    // Keep old work in the concurrency limit, but never join it after a reorg.
    key = started+':'+key
    const old = cache.get(key)
    if (old && performance.now() < old.until) {
      stats.hits++
      return Promise.resolve(old.value)
    }
    if (pending.has(key)) {
      stats.joined++
      return pending.get(key)
    }
    if (pending.size >= 100) bad('busy')
    const p = Promise.resolve().then(task).then(value => {
      if (started !== generation) bad('changed chain')
      if (life && value != null && !value.revert) {
        if (cache.size >= 256) cache.delete(cache.keys().next().value)
        cache.set(key, { value, until: performance.now()+life })
      }
      return value
    }).finally(() => pending.delete(key))
    pending.set(key,p)
    return p
  }
  function verify(b, expected) {
    if (!b || !HASH.test(b.hash) || !HASH.test(b.parentHash) ||
        !number(b.number) || !number(b.timestamp) || !/^0x[0-9a-f]{512}$/.test(b.logsBloom) ||
        (expected !== 'latest' && expected !== b.hash && expected !== b.number)) bad('invalid header')
    return b
  }
  function remember(b) {
    if (byHash.size >= 384) byHash.delete(byHash.keys().next().value)
    byHash.set(b.hash,b)
    return b
  }
  async function latest() {
    if (tip && performance.now() - tipAt < 1100 && now() - Number(tip.timestamp) <= 4) return tip
    return once('tip',0,async () => {
      const m = 'eth_getBlockByNumber'
      // The leading replica verifies the older tip when the two calls straddle a block.
      const pool = headerPool(recent)
      const fresh = (v,age = 4) => v && number(v.number) && number(v.timestamp) && now()-Number(v.timestamp) <= age &&
        now()-Number(v.timestamp) >= -1 && Number(v.number) >= lastHeight
      const request = h => read(h,m,['latest',false]).then(v => {
        if (!fresh(v)) limits.get(h).lagUntil = performance.now() + 15000
        return v
      }).catch(() => null)
      const primary = pool.slice(0,2).map(request)
      const both = Promise.all(primary)
      let votes = pool[2] ? await beforeStandby(both) : await both
      let first, spare, block
      // Only a matching pair may use the last second of the freshness window.
      if (votes && !votes.some(v => fresh(v)) && !(fresh(votes[0],5) && matches(m,...votes))) {
        const backup = untried(pool,headerPool(recent)).slice(0,2)
        if (backup.length === 2) block = await confirm(backup,await Promise.all(backup.map(request)))
      }
      if (!votes) {
        first = await Promise.race([...primary,null])
        if (fresh(first)) {
          // Verify the exact height already seen, even if the standby is one block ahead.
          stats.hedged++
          spare = read(pool[2],m,[first.number,false]).catch(() => null)
          votes = await Promise.race([both,spare.then(v => matches(m,v,first) ? [first,v] : both)])
        } else if (pool[3]) {
          // Neither primary supplied a usable head. Race two independent pairs without mixing their votes.
          stats.hedged++
          const backup = pool.slice(2,4)
          block = await Promise.any([
            both.then(v => confirm(pool.slice(0,2),v)),
            Promise.all(backup.map(request)).then(v => confirm(backup,v)),
          ])
        }
      }
      async function confirm(peers,[a,b]) {
        if (a && b && matches(m,a,b)) {
          if (!fresh(a,5)) bad('stale head')
          return a
        }
        const choices = [a,b].filter(v => fresh(v))
        const candidate = choices.sort((x,y) => Number(x.number)-Number(y.number))[0]
        if (!candidate) bad('missing head')
        const other = candidate === a ? 1 : 0
        const peer = other ? b : a
        const different = number(peer?.number) && number(peer.timestamp) && peer.number !== candidate.number
        const deferred = different && peers[2] && !fresh(peer,5)
        const check = different && !deferred && await read(peers[other],m,[candidate.number,false]).catch(() => null)
        if (!matches(m,check,candidate)) {
          if (!peers[2]) bad()
          let third = await (spare && first.number === candidate.number ? spare :
            read(peers[2],m,[candidate.number,false]).catch(() => null))
          if (!third && !check && peer?.number !== candidate.number) {
            const extra = headerPool(recent).find(h => !peers.includes(h))
            if (extra) third = await read(extra,m,[candidate.number,false]).catch(() => null)
            // A stale latest response may be cached separately from numbered blocks.
            if (!third && deferred && fresh(candidate,5)) third = await read(peers[other],m,[candidate.number,false])
          }
          if (!matches(m,third,candidate)) bad()
          stats.fallback++
        }
        return candidate
      }
      if (!block) block = await confirm(pool.slice(0,3),votes || await both)
      verify(block,'latest')
      const age = now()-Number(block.timestamp)
      if (age < -1 || age > 5 || Number(block.number) < lastHeight) bad('stale head')
      // When polling skips blocks, the new parent cannot prove continuity.
      // Bypass both the tip cache and coalesced reads of the old height.
      const gap = Number(block.number)-lastHeight
      let previous = gap===0 ? block.hash : block.parentHash
      if (tip && gap>1) previous = (await header(m,[tip.number,false],true)).hash
      if (tip && tip.hash !== previous) {
        generation = randomUUID()
        cache.clear()
        byHash.clear()
        tip = undefined
        bad('changed chain')
      }
      if (now()-Number(block.timestamp)>5) bad('stale head')
      tip = remember(block)
      lastHeight = Number(tip.number)
      tipAt = performance.now()
      return tip
    })
  }
  function ancestor(key) {
    let b = tip
    while (b && Number(b.number) > Number(key)) {
      const parent = byHash.get(b.parentHash)
      if (parent && Number(parent.number)+1 !== Number(b.number)) bad('broken ancestry')
      b = parent
    }
    return b?.number === key ? b : undefined
  }
  async function header(method,p,fresh) {
    const [key,full] = p
    if (p.length !== 2 || full !== false) bad('headers only')
    if (method === 'eth_getBlockByHash') {
      if (!HASH.test(key)) bad('invalid block hash')
      if (byHash.has(key)) {stats.hits++;return byHash.get(key)}
    } else {
      if (key === 'latest') return latest()
      if (!number(key)) bad('invalid height')
      // Reuse an ancestor only through its verified child hash.
      const b = ancestor(key)
      if (!fresh && b && performance.now() - tipAt < 2000) {stats.hits++;return b}
    }
    const depth = number(key) && tip ? Number(tip.number)-Number(key) : 0
    const pool = depth > 10000 ? historic : depth > 10 ? catchup :
      number(key) ? numbered[Number(key) % numbered.length] : recent
    // Three indexers can request the same missing parent before the rest of the
    // ancestry arrives. A new tip invalidates that short-lived result.
    const anchor = depth <= 64 ? ':' + (tip?.hash || 'startup') : ''
    const near = number(key) && !!tip && depth >= 0 && depth <= 10
    const started = generation
    const fetchHeader = async () => {
      const peers = () => headerPool(pool,near,depth)
      const value = await agree(peers(),method,p,peers)
      if (started !== generation) bad('changed chain')
      return remember(verify(value,key))
    }
    return fresh ? fetchHeader() : once('block:'+key+anchor,depth>64?45000:2000,fetchHeader)
  }
  async function dispatch(method, params = [], fresh = false) {
    if (!['eth_chainId','net_version','eth_getBalance'].includes(method)) return query(method,params,fresh)
    // Bound the caller's entire wait without cancelling a tip lookup shared with indexers.
    const until = performance.now()+4500
    const result = await beforeStandby(query(method,params,fresh,until),4500)
    if (result === undefined || performance.now() >= until) bad('health deadline')
    return result
  }
  async function query(method,params,fresh,healthUntil) {
    if (!methods.has(method) || !Array.isArray(params)) bad('unsupported RPC')
    bump(stats.calls,method)
    const p = params.slice()
    if (method === 'eth_chainId' || method === 'net_version') {
      if (p.length) bad('unexpected parameter')
      return once('chain',30000,async () => {
        // Keep header and state voters disjoint. At least one regular header source must agree.
        const headers = [...recent,'swift']
        const ids = await Promise.all([headers,state].map(pair => agree(pair,'eth_chainId',[],undefined,healthUntil)))
        if (!ids.every(id => id === '0x3e7')) bad('wrong chain')
        return '0x3e7'
      }).then(chain => method === 'net_version' ? '999' : chain)
    }
    if (method === 'eth_blockNumber') return (await latest()).number
    if (method === 'eth_getBlockByNumber' || method === 'eth_getBlockByHash') return header(method,p,fresh)
    let pair = state, ttl = 0
    if (method === 'eth_getLogs') {
      const [f] = p
      if (p.length !== 1 || !f || typeof f !== 'object') bad('invalid filter')
      const list = Array.isArray(f.address) ? f.address : [f.address]
      if (!list.length || list.length>8 || !list.every(a=>ADDRESS.test(a))) bad('filter requires addresses')
      if (f.blockHash) {
        if (!HASH.test(f.blockHash) || f.fromBlock || f.toBlock) bad('invalid hash filter')
        ttl = 15000
      } else {
        if (!number(f.fromBlock) || !number(f.toBlock) || Number(f.fromBlock)>Number(f.toBlock)) bad('invalid range')
        const found = archive(f)
        if (found !== undefined) {stats.archive++;return found}
        if (Number(f.toBlock)-Number(f.fromBlock) >= 1000) bad('unverified range')
      }
      pair = f.toBlock && tip && Number(tip.number)-Number(f.toBlock)>10000 ? historic : recent
    } else if (method === 'eth_getTransactionReceipt' || method === 'eth_getTransactionByHash') {
      if (p.length!==1 || !HASH.test(p[0])) bad('invalid transaction')
      pair = historic
      ttl = 500
    } else if (method === 'eth_gasPrice' || method === 'eth_maxPriorityFeePerGas') {
      if (p.length) bad('unexpected parameter')
      pair = method === 'eth_gasPrice' ? ranked(gas).pool : price
      if (pair.length < 2) bad('gas budget held')
      ttl = 1000
    } else if (method === 'eth_feeHistory') {
      if (!number(p[0]) || !Number(p[0]) || Number(p[0])>128 || !Array.isArray(p[2]) || p[2].length>10) bad('invalid fee history')
      if (p[1] === 'latest') p[1]=(await latest()).number
      if (!number(p[1])) bad('invalid fee height')
      pair = fees
      ttl = 1200
    } else {
      const i = method === 'eth_getStorageAt' ? 2 : 1
      if (p.length > i+2 || p.length < i || (['eth_call','eth_estimateGas'].includes(method)
        ? !p[0] || typeof p[0] !== 'object' : !ADDRESS.test(p[0]))) bad('invalid read')
      const block = p[i]
      if (block === 'latest' || block == null) {
        const b = await latest()
        if (healthUntil && performance.now() >= healthUntil) bad('health deadline')
        p[i] = ['eth_call','eth_getCode'].includes(method) ? { blockHash:b.hash, requireCanonical:true } : b.number
      } else if (typeof block === 'object') {
        if (!HASH.test(block.blockHash) || block.requireCanonical!==true || Object.keys(block).length!==2) bad('require canonical hash')
      } else if (block === 'pending') {
        // Alloy requests pending for settlement gas. Keep that tag on both votes and never cache it.
        if (p.length !== 2 || !['eth_getTransactionCount','eth_estimateGas'].includes(method)) bad('invalid selector')
      } else if (!number(block)) bad('invalid selector')
      if (p[i] !== 'pending' && typeof p[i] === 'object') ttl = 1000
    }
    const key = method+':'+short(JSON.stringify(p))
    return once(key,ttl,async () => {
      const result = await agree(pair,method,p,undefined,healthUntil)
      if (method === 'eth_getLogs' && (!Array.isArray(result) || !result.every(log => log.removed === false &&
          (p[0].blockHash ? log.blockHash===p[0].blockHash : Number(log.blockNumber)>=Number(p[0].fromBlock) && Number(log.blockNumber)<=Number(p[0].toBlock))))) bad('invalid logs')
      return result
    })
  }
  function unavailable(response,method) {
    stats.held++
    bump(stats.errors,method)
    return {jsonrpc:'2.0',id:response.id,error:{code:-32000,message:'Verified read unavailable'}}
  }
  async function rpc(q) {
    const id = q?.id
    const goodId = typeof id === 'string' && id.length<=128 || Number.isSafeInteger(id)
    const response = { jsonrpc:'2.0', id: goodId ? id : null }
    if (!goodId || q.jsonrpc !== '2.0' || !methods.has(q.method)) return { ...response,error:{code:-32601,message:'Read-only RPC'} }
    try {
      const result = await dispatch(q.method,q.params)
      if (result?.revert) return { ...response,error:{code:3,message:'execution reverted',data:result.revert} }
      return { ...response,result }
    } catch (e) {
      return unavailable(response,q.method)
    }
  }
  async function encode(q) {
    const started = generation
    const calls = Array.isArray(q) ? q : [q]
    const answers = await Promise.all(calls.map(rpc))
    // A cached result may have completed before a slower sibling observed a fork.
    if (started !== generation) answers.forEach((v,i) => {
      if ('result' in v || v.error?.code === 3) answers[i] = unavailable(v,calls[i].method)
    })
    return JSON.stringify(Array.isArray(q) ? answers : answers[0])
  }
  return { dispatch, rpc, encode, report: () => ({ ...stats, generation, height:Number(tip?.number || 0), age:tip?now()-Number(tip.timestamp):null }) }
}

export function listen(service, port = 18599) {
  let active = 0
  const server = createServer({requestTimeout:12000,headersTimeout:5000}, async (req,res) => {
    res.setHeader('content-type','application/json')
    res.setHeader('cache-control','no-store')
    if (req.headers.host !== '127.0.0.1:'+req.socket.localPort || req.headers.origin) return res.writeHead(403).end()
    if (req.method === 'GET' && req.url === '/metrics.json') return res.end(JSON.stringify(service.report()))
    if (req.url!=='/' || req.method!=='POST' || !/^application\/json(?:$|;)/i.test(req.headers['content-type']||'')) return res.writeHead(405).end()
    if (active >= 48) return res.writeHead(503).end()
    active++
    try {
      const parts = []
      let size = 0
      for await (const part of req) {
        if ((size+=part.length)>1048576) return res.writeHead(413).end()
        parts.push(part)
      }
      const q = JSON.parse(Buffer.concat(parts).toString())
      if (Array.isArray(q) && (!q.length || q.length>64)) return res.writeHead(400).end()
      res.end(await service.encode(q))
    } catch {
      res.writeHead(400).end()
    } finally {active--}
  })
  // Solver quotes often arrive five seconds apart, at Node's default idle cutoff.
  server.keepAliveTimeout = 30_000
  server.maxConnections = 100
  return server.listen(port,'127.0.0.1')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let pages
  const service = router(transport,filter=>pages?.(filter))
  await service.dispatch('eth_chainId')
  await service.dispatch('eth_blockNumber')
  if (process.argv[2]) {
    if (process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--resume')) bad('invalid startup mode')
    const data = await verifiedArchive(process.argv[2],service.dispatch,process.argv[3] === '--resume')
    pages = data.read
    console.log(JSON.stringify({archiveThrough:data.last,logs:data.count}))
  }
  listen(service)
}
