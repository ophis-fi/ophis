// Local log pages for Ophis's two contracts only. An unknown filter, address
// or block range must go to the upstream voters. Never supply fake empties.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export const contracts = [
  '0x0864b65f1efe752a699d119ae0419e7331a8bfce',
  '0xd031ce1c577cad1530bd8283caa6a6a106a5b61b',
]
const tag = n => '0x' + n.toString(16)
const digest = '3e45ad31e80974efba07ee4ca428f9c3c6e4c323b5eb2fc35d831af55c13fc64'
const topic = v => typeof v === 'string' && /^0x[a-fA-F0-9]{64}$/.test(v)
export function logPages({first, last, logs}) {
  const events = new Map()
  for (const log of logs) {
    const n = Number(log.blockNumber)
    assert(Number.isSafeInteger(n) && first <= n && n <= last && log.removed === false)
    assert(contracts.includes(log.address) && topic(log.transactionHash) && topic(log.blockHash))
    assert(log.topics.length && log.topics.every(topic))
    const id = n + '/' + Number(log.logIndex)
    assert(!events.has(id))
    events.set(id, log)
  }
  const sorted = [...events.values()].sort((a,b) => a.blockNumber-b.blockNumber || a.logIndex-b.logIndex)
  return f => {
    if (Object.keys(f).some(k => !['fromBlock','toBlock','address','topics'].includes(k))) return
    const a=Number(f.fromBlock), b=Number(f.toBlock)
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a<first || b>last || a>b) return
    const addresses = [f.address].flat().map(x => String(x).toLowerCase())
    if (!addresses.length || !addresses.every(x => contracts.includes(x))) return
    const topics = f.topics ?? []
    if (!Array.isArray(topics) || topics.length>4 || topics.some(x =>
      x!==null && !(topic(x) || Array.isArray(x) && x.length && x.every(topic)))) return
    return sorted.filter(r => Number(r.blockNumber)>=a && Number(r.blockNumber)<=b && addresses.includes(r.address) &&
      topics.length<=r.topics.length && topics.every((v,i) =>
        v === null || [v].flat().some(t => t.toLowerCase()===r.topics[i])))
  }
}

export async function verifiedArchive(file, read, resume = false) {
  const data = readFileSync(file)
  assert.equal(createHash('sha256').update(data).digest('hex'),digest,'unrecognized historical data')
  const history = JSON.parse(data)
  assert.equal(history.chain,999)
  assert.equal(history.logs.length,28)
  const header = (n, fresh = false) => read('eth_getBlockByNumber',[tag(n),false],fresh)
  assert.equal((await header(history.last)).hash,history.hash)
  // Receipt logs may omit "removed". Confirm their block against both voters first.
  for (const n of new Set(history.logs.map(row => Number(row.blockNumber)))) {
    const block = await header(n)
    for (const row of history.logs.filter(row => Number(row.blockNumber) === n)) {
      assert.equal(row.blockHash,block.hash)
      if (row.removed === undefined) row.removed = false
    }
  }
  // On restart PostgreSQL already has each consumer's cursor. Never extend the
  // cached range over an unchecked gap. Catch-up uses the ordinary live voters.
  const end = resume ? history.last : Number(await read('eth_blockNumber',[]))-128
  assert(end>=history.last)
  for (let start=history.last+1;start<=end;start+=1000) {
    const hi = Math.min(end,start+999)
    const before = await header(hi)
    const next = await read('eth_getLogs',[{fromBlock:tag(start),toBlock:tag(hi),address:contracts}])
    for (const row of next) assert.equal((await header(Number(row.blockNumber))).hash,row.blockHash)
    assert.equal((await header(hi,true)).hash,before.hash)
    history.logs.push(...next)
    history.hash = before.hash
    history.last = hi
    await delay(1550)
  }
  return { read:logPages(history), last:history.last, count:history.logs.length }
}
