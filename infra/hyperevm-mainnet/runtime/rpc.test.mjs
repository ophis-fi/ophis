import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { router, listen } from './rpc.mjs'
import { contracts, logPages, verifiedArchive } from './archive.mjs'

const block = (n=20) => ({
  hash:'0x'+n.toString(16).padStart(64,'0'), parentHash:'0x'+(n-1).toString(16).padStart(64,'0'),
  number:'0x'+n.toString(16), timestamp:'0x'+Math.floor(Date.now()/1000).toString(16),logsBloom:'0x'+'0'.repeat(512),
})
const log = {blockHash:block().hash,blockNumber:'0x14',removed:false,transactionHash:block(5).hash,
  logIndex:'0x0',address:contracts[0],topics:[block(6).hash]}
const filter = { fromBlock:'0x1',toBlock:'0x1e',address:contracts,topics:[] }
const call = [{to:contracts[0],data:'0x1234'},'latest']

test('coalesces reads, verifies the common header and pins the state by hash',async()=>{
  const counts={}
  const r=router(async (h,m,p)=>{
    counts[m]=(counts[m]||0)+1
    if(m==='eth_getBlockByNumber')return block()
    assert.equal(m,'eth_call')
    assert.deepEqual(p[1],{blockHash:block().hash,requireCanonical:true})
    return '0x1234'
  })
  const results=await Promise.all(Array.from({length:10},()=>r.dispatch('eth_call',call)))
  assert.deepEqual(results,Array(10).fill('0x1234'))
  assert.deepEqual(counts,{eth_getBlockByNumber:2,eth_call:2})
  assert.equal((await r.dispatch('eth_getBlockByHash',[block().hash,false])).number,'0x14')
  assert.deepEqual(counts,{eth_getBlockByNumber:2,eth_call:2})
})
test('clearing a conflicting tip cannot lower the last accepted height',async t=>{
  let time=1000, head=block(20)
  t.mock.method(performance,'now',()=>time)
  const r=router(async()=>head)
  const read=()=>r.dispatch('eth_getBlockByNumber',['latest',false])
  assert.equal((await read()).number,'0x14')
  time+=1500
  head={...block(20),hash:block(222).hash}
  await assert.rejects(read(),/changed chain/)
  head=block(19)
  await assert.rejects(read(),/stale head/)
  head=block(21)
  assert.equal((await read()).number,'0x15')
})
test('skipped heights require fresh agreement at the previous tip',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  for(const mode of ['same','fork','unavailable']) {
    let head=block(20)
    const peers=new Set()
    const r=router(async (h,m,[key])=>{
      if(key==='latest')return head
      assert.equal(key,'0x14')
      peers.add(h)
      if(mode==='unavailable')throw Error('offline')
      return mode==='fork'?{...block(20),hash:block(222).hash}:block(20)
    })
    const read=()=>r.dispatch('eth_blockNumber')
    assert.equal(await read(),'0x14')
    const before=r.report().generation
    time+=1500
    head=block(22)
    if(mode==='same')assert.equal(await read(),'0x16')
    else if(mode==='fork')await assert.rejects(read(),/changed chain/)
    else await assert.rejects(read())
    assert.ok(peers.size>=2)
    assert.equal(r.report().generation!==before,mode==='fork')
    assert.equal(r.report().height,mode==='same'?22:mode==='fork'?0:20)
  }
})
test('a replaced head invalidates unfinished state and header requests',async t=>{
  let time=1000,head=block(20),old=true
  t.mock.method(performance,'now',()=>time)
  let release
  const gate=new Promise(resolve=>{ release=resolve })
  const r=router(async (h,m,[key])=>{
    if(key==='latest')return head
    if(!old)throw Error('orphan')
    await gate
    return m==='eth_call'?'0x1234':block(19)
  })
  const tip=()=>r.dispatch('eth_blockNumber')
  const state=()=>r.dispatch('eth_call',[call[0],{blockHash:block(20).hash,requireCanonical:true}])
  await tip()
  const pending=[state(),r.dispatch('eth_getBlockByNumber',['0x13',false])]
  await new Promise(resolve=>setImmediate(resolve))
  time+=1500
  head={...block(20),hash:block(222).hash}
  await assert.rejects(tip(),/changed chain/)
  old=false
  const after=state()
  release()
  for(const p of [...pending,after])await assert.rejects(p)
  await assert.rejects(state())
  await assert.rejects(r.dispatch('eth_getBlockByHash',[block(19).hash,false]))
})
test('compares a common height when providers straddle a new block',async()=>{
  const r=router(async(h,m,p)=>block(h==='hypurr'&&p[0]==='latest'?21:20))
  assert.equal(await r.dispatch('eth_blockNumber'),'0x14')
})
test('a trailing tip cannot drag the verified head backwards when two other peers agree',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const headers=new Map([19,20,21].map(n=>[n,block(n)]))
  const r=router(async(h,m,[key])=>{
    if(time===1000)return headers.get(20)
    if(h==='hypurr')return key==='latest'?headers.get(19):null
    return headers.get(key==='latest'?21:Number(key))
  })
  assert.equal(await r.dispatch('eth_blockNumber'),'0x14')
  time+=1200
  assert.equal(await r.dispatch('eth_blockNumber'),'0x15')
})
test('two missing recent votes can use one untried source at the exact height, never an old or split block',async()=>{
  for(const mode of ['match','old','split','missing']){
    const header=block(21),seen=[]
    const r=router(async(h,m,[key])=>{
      seen.push([h,key])
      if(h==='bloxroute')return header
      if(h==='hypurr'||h==='official')return null
      if(mode==='missing')return null
      if(mode==='old')return block(20)
      return mode==='split'?{...header,transactions:['different']}:header
    })
    if(mode==='match')assert.equal(await r.dispatch('eth_blockNumber'),'0x15')
    else await assert.rejects(r.dispatch('eth_blockNumber'))
    assert.deepEqual(seen,[['bloxroute','latest'],['hypurr','latest'],['official','0x15'],['publicnode','0x15']])
  }
})
test('two held header sources yield to two fresh peers without spending the held budgets',async()=>{
  const seen=[]
  const headers=new Map([15,20,21].map(n=>[n,block(n)]))
  const r=router(async(h,m,[key])=>{
    seen.push(h)
    if(['bloxroute','hypurr'].includes(h))throw Object.assign(Error(),{status:429})
    if(key==='latest')return headers.get(h==='official'?21:20)
    return headers.get(Number(key))
  })
  // Both primary requests fail immediately. Do not lose the first poll.
  assert.equal(await r.dispatch('eth_blockNumber'),'0x14')
  assert.equal(await r.dispatch('eth_blockNumber'),'0x14')
  assert.equal((await r.dispatch('eth_getBlockByNumber',['0xf',false])).number,'0xf')
  assert.deepEqual(seen,['bloxroute','hypurr','official','publicnode','official','official','publicnode'])
  const split=router(async h=>{
    if(['bloxroute','hypurr'].includes(h))throw Object.assign(Error(),{status:429})
    return {...block(),transactions:[h]}
  })
  await assert.rejects(split.dispatch('eth_blockNumber'))
  await assert.rejects(split.dispatch('eth_blockNumber'))
})
test('backfill stops at the last two available header providers',async()=>{
  const fixed=block(15)
  const r=router(async()=>fixed)
  const read=()=>r.dispatch('eth_getBlockByNumber',['0xf',false],true)
  for(let i=0;i<176;i++)assert.equal((await read()).number,'0xf')
  await assert.rejects(read(),/header budget held/)
  assert.deepEqual(r.report().sent,{
    'bloxroute.eth_getBlockByNumber':98,'hypurr.eth_getBlockByNumber':145,
    'official.eth_getBlockByNumber':78,'publicnode.eth_getBlockByNumber':31,
  })
})
test('catches up from two sources, tolerates only encoded size differences',async()=>{
  const calls=[]
  const header = block(100)
  const r=router(async (h,m,p)=>{
    calls.push(h)
    if(p[0]==='latest')return header
    return {...block(8),size:h==='bloxroute'?'0x9':'0x8'}
  })
  await r.dispatch('eth_blockNumber')
  for(let i=0;i<2;i++)await r.dispatch('eth_getBlockByNumber',['0x8',false])
  assert.deepEqual(calls,['bloxroute','hypurr','publicnode','bloxroute'])
  const conflict=router(async h=>({...header,transactions:[h]}))
  await assert.rejects(conflict.dispatch('eth_blockNumber'))
})
test('the archive end check gets a second quorum even for a cached block',async()=>{
  let head = block(8)
  let reads = 0
  const r=router(async (h,m,p)=>{
    if(p[0]==='latest')return block(200)
    reads++
    return head
  })
  await r.dispatch('eth_blockNumber')
  const read = fresh => r.dispatch('eth_getBlockByNumber',['0x8',false],fresh)
  const before = await read()
  head = {...head,hash:block(9).hash}
  assert.equal((await read()).hash,before.hash)
  assert.notEqual((await read(true)).hash,before.hash)
  assert.equal(reads,4)
})
test('three indexers share verified gaps only under the same tip',async()=>{
  const calls=[]
  const r=router(async (h,m,p)=>{
    calls.push(h)
    if (p[0]==='latest')return block(20)
    return block(Number(p[0]))
  })
  for(let n=0;n<3;n++)for(const key of ['0xf','0x10','0x11'])
    assert.equal((await r.dispatch('eth_getBlockByNumber',[key,false])).number,key)
  assert.deepEqual(calls,['bloxroute','hypurr','official','hypurr','publicnode','bloxroute'])
  await r.dispatch('eth_blockNumber')
  await r.dispatch('eth_getBlockByNumber',['0xf',false])
  assert.equal(calls.length,10)
})
test('a missing numbered header needs two complete matching transaction lists',async()=>{
  const seen=[]
  const header={...block(55234448),transactions:[log.transactionHash]}
  const key=[header.number,false]
  const r=router(async h=>{seen.push(h);return h==='publicnode'?null:header})
  assert.deepEqual(await r.dispatch('eth_getBlockByNumber',key),header)
  assert.deepEqual(seen,['publicnode','bloxroute','hypurr'])
  const split=router(async h=>h==='publicnode'?null:h==='hypurr'?header:{...header,transactions:[]})
  await assert.rejects(split.dispatch('eth_getBlockByNumber',key))
})
test('a late PublicNode header yields recent reads only, then rejoins after 15 seconds',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async (h,m,[k])=>{
    seen.push(h)
    if(m==='eth_getBalance') return '0x1'
    if(k==='latest') return block(30)
    if(h==='publicnode' && k==='0x1d') return null
    return block(Number(k))
  })
  const fetch=async (key,expected)=>{
    seen.length=0
    assert.equal((await r.dispatch('eth_getBlockByNumber',[key,false])).number,key)
    assert.deepEqual(seen,expected)
  }
  await r.dispatch('eth_blockNumber')
  await fetch('0x1d',['publicnode','bloxroute','hypurr'])
  await fetch('0x1a',['bloxroute','hypurr'])
  await fetch('0x8',['publicnode','bloxroute'])
  seen.length=0
  assert.equal(await r.dispatch('eth_getBalance',[contracts[0],'0x1a']),'0x1')
  assert.deepEqual(seen,['publicnode','purroof'])
  time+=15000
  await fetch('0x17',['publicnode','bloxroute'])
})
test('unavailable recent headers never turn a single reply into a verified read',async()=>{
  const r=router(async(h,m,[key])=>{
    if(key==='latest')return block(30)
    if(h==='publicnode'||h==='official')return null
    return {...block(Number(key)),transactions:key==='0x1d'?[]:[h]}
  })
  await r.dispatch('eth_blockNumber')
  await r.dispatch('eth_getBlockByNumber',['0x1d',false])
  await assert.rejects(r.dispatch('eth_getBlockByNumber',['0x1a',false]))
})
test('a stalled header yields to a matching backup at the exact height, keeping late votes eligible',{timeout:4400},async()=>{
  await Promise.all(['latest','0xf'].flatMap(key=>['match','late','split','held'].map(async mode=>{
    const header=block(15), calls=[]
    let release
    const stalled = new Promise(done=>{ release=done })
    const r=router(async(h,m,[k])=>{
      calls.push([h,k])
      if(h==='bloxroute')return header
      if(h==='hypurr')return stalled
      if(mode==='match')return header
      release(mode==='split'?{...header,transactions:['other']}:header)
      if(mode==='held')throw Object.assign(Error(),{status:429})
      return {...header,transactions:['different']}
    })
    const result=r.dispatch('eth_getBlockByNumber',[key,false])
    if(mode==='split')await assert.rejects(result)
    else assert.deepEqual(await result,header)
    release(null)
    assert.equal(r.report().hedged,1)
    assert.deepEqual(calls,[['bloxroute',key],['hypurr',key],['official','0xf']])
  })))
})
test('a joint primary outage needs a new pair with a common height and never four different votes',{timeout:3200},async()=>{
  await Promise.all(['match','split','late'].map(async mode=>{
    const calls=[],headers=new Map([20,21].map(n=>[n,block(n)]))
    let release
    const stalled=new Promise(done=>{release=done})
    const r=router(async(h,m,[key])=>{
      calls.push([h,key])
      if(h==='bloxroute'||h==='hypurr')return stalled
      if(h==='official')return headers.get(key==='latest'?21:Number(key))
      if(mode==='match')return headers.get(20)
      release(mode==='late'?headers.get(21):null)
      return {...headers.get(20),transactions:['different']}
    })
    const safety=setTimeout(()=>release(null),2050)
    try {
      if(mode==='split')await assert.rejects(r.dispatch('eth_blockNumber'))
      else assert.equal(await r.dispatch('eth_blockNumber'),mode==='late'?'0x15':'0x14')
      assert.deepEqual(calls.slice(0,4).map(([h])=>h),['bloxroute','hypurr','official','publicnode'])
      if(mode==='match')assert.deepEqual(calls.at(-1),['official','0x14'])
    } finally {clearTimeout(safety);release(null)}
  }))
})
test('fast header failures only replace missing votes at the original height',async()=>{
  const header=block(15),split={...header,transactions:['other']}
  for(const [answers,ok] of [
    [[null,null,header,header],true],[[header,null,null,header],true],
    [[null,null,header,null],false],[[null,null,header,split],false],
    [[header,null,split],false],[[null,null,block(14),block(14)],false],
  ]){
    const seen=[]
    const r=router(async(h,m,[key])=>{
      seen.push([h,key])
      return answers[seen.length-1]
    })
    const read=r.dispatch('eth_getBlockByNumber',['0xf',false])
    if(ok)assert.deepEqual(await read,header)
    else await assert.rejects(read)
    assert.deepEqual(seen,['bloxroute','hypurr','official','publicnode'].slice(0,answers.length).map(h=>[h,'0xf']))
  }
})
test('a late missing header can still use the remaining untried source',{timeout:3200},async()=>{
  const header=block(15),seen=[]
  let release
  const slow=new Promise(done=>{release=done})
  const r=router(async h=>{
    seen.push(h)
    if(h==='bloxroute')return slow
    if(h==='hypurr')return null
    release(null)
    return header
  })
  const safety=setTimeout(()=>release(null),2100)
  try {
    assert.deepEqual(await r.dispatch('eth_getBlockByNumber',['0xf',false]),header)
    assert.deepEqual(seen,['bloxroute','hypurr','official','publicnode'])
  } finally {clearTimeout(safety);release(null)}
})
test('a numbered block can use two agreeing standbys after two stalls, never one',{timeout:4400},async()=>{
  await Promise.all(['match','split','missing'].map(async mode=>{
    const header=block(15),calls=[]
    let release
    const stalled=new Promise(done=>{release=done})
    const r=router(async(h,m,[key])=>{
      calls.push([h,key])
      if(h==='bloxroute'||h==='hypurr')return stalled
      if(h==='publicnode'){
        release(null)
        if(mode==='missing')return null
        if(mode==='split')return {...header,transactions:['other']}
      }
      return header
    })
    const safety=setTimeout(()=>release(null),2400)
    try {
      const read=r.dispatch('eth_getBlockByNumber',['0xf',false])
      if(mode==='match')await assert.doesNotReject(read)
      else await assert.rejects(read)
      assert.deepEqual(calls,['bloxroute','hypurr','official','publicnode'].map(h=>[h,'0xf']))
    } finally {clearTimeout(safety);release(null)}
  }))
})
test('a provider missing the tip yields recent reads for 15 seconds but still serves history',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async(h,m,[key])=>{
    seen.push(h)
    if(h==='hypurr'&&key==='latest'&&time===1000)return null
    return block(key==='latest'?20000:Number(key))
  })
  await r.dispatch('eth_blockNumber')
  assert.deepEqual(seen.splice(0),['bloxroute','hypurr','official'])
  await r.dispatch('eth_getBlockByNumber',['0xf',false])
  assert.deepEqual(seen.splice(0),['hypurr','official'])
  time=15999
  await r.dispatch('eth_blockNumber')
  assert.deepEqual(seen.splice(0),['bloxroute','official'])
  time=18000
  await r.dispatch('eth_blockNumber')
  assert.deepEqual(seen,['bloxroute','hypurr'])
})
test('a timed-out provider yields header priority and remains a last resort',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async(h,m,[key])=>{
    seen.push(h)
    if(h==='hypurr'&&time===1000)throw new DOMException('slow read','TimeoutError')
    if(time===4000&&['publicnode','official','blockreq'].includes(h))throw Object.assign(Error(),{status:429})
    return block(key==='latest'?30:Number(key))
  })
  assert.equal(await r.dispatch('eth_blockNumber'),'0x1e')
  assert.deepEqual(seen.splice(0),['bloxroute','hypurr','official'])
  time=3000
  assert.equal(await r.dispatch('eth_blockNumber'),'0x1e')
  assert.deepEqual(seen.splice(0),['bloxroute','official'])
  time=4000
  assert.equal((await r.dispatch('eth_getBlockByNumber',['0x1d',false])).number,'0x1d')
  assert.deepEqual(seen.splice(0),['publicnode','bloxroute','official','blockreq','hypurr'])
  assert.equal((await r.dispatch('eth_getBlockByNumber',['0x1d',false],true)).number,'0x1d')
  assert.deepEqual(seen.splice(0),['bloxroute','hypurr'])
  time=66000
  assert.equal(await r.dispatch('eth_blockNumber'),'0x1e')
  assert.deepEqual(seen,['bloxroute','hypurr'])
})
test('only recent heights can use the extra header vote, with two calls per second and 24 per minute',async t=>{
  let time=1000,split=false
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async(h,m,[key])=>{
    if(h==='hypurr')throw new DOMException('slow read','TimeoutError')
    if(h==='publicnode')throw Object.assign(Error(),{status:429})
    if(h==='official'&&time!==1000)throw Object.assign(Error(),{status:403})
    if(h==='blockreq'){
      assert.equal(m,'eth_getBlockByNumber')
      assert.equal(key,'0x1d')
      seen.push(time)
      if(split)return {...block(29),transactions:['different']}
    }
    return block(key==='latest'?30:Number(key))
  })
  await r.dispatch('eth_blockNumber')
  const recent=()=>r.dispatch('eth_getBlockByNumber',['0x1d',false],true)
  time=2000
  assert.equal((await recent()).number,'0x1d')
  await assert.rejects(r.dispatch('eth_getBlockByNumber',['0x8',false]))
  assert.deepEqual(seen,[2000])
  split=true
  await assert.rejects(recent())
  split=false
  await assert.rejects(recent())
  assert.deepEqual(seen,[2000,2000])
  for(let n=0;n<11;n++){
    time+=1000
    await recent()
    await recent()
  }
  time+=1000
  await assert.rejects(recent())
  assert.equal(seen.length,24)
})
test('a moving gas estimate needs two equal prices in the same round',async()=>{
  const prices=['0x1','0x2','0x3','0x2','0x4','0x4']
  assert.equal(await router(async()=>prices.shift()).dispatch('eth_gasPrice'),'0x4')
  let reads=0
  await assert.rejects(router(async()=>'0x'+ ++reads).dispatch('eth_gasPrice'))
  assert.equal(reads,14)
  await assert.rejects(router(async()=>null).dispatch('eth_gasPrice'))
})
for(const failure of ['timeout','throttle'])for(const selector of ['latest','0x1b'])
test('a joint '+failure+' preserves official gas capacity for '+selector,async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async(h,m,[key])=>{
    seen.push(h)
    if(m==='eth_gasPrice')return '0x1'
    if(time>1000&&['bloxroute','hypurr'].includes(h)){
      if(failure==='throttle')throw Object.assign(Error(),{status:429})
      throw new DOMException('slow','TimeoutError')
    }
    return block(key==='latest'?30:Number(key))
  })
  await r.dispatch('eth_blockNumber')
  const read=()=>r.dispatch('eth_getBlockByNumber',['0x1c',false],true)
  for(let n=0;n<60;n++)await read()
  time+=1200
  seen.length=0
  const head=await r.dispatch('eth_getBlockByNumber',[selector,false],true)
  assert.equal(head.number,selector==='latest'?'0x1e':selector)
  assert.deepEqual(seen.splice(0),['bloxroute','hypurr','publicnode','blockreq'])
  await read()
  assert.deepEqual(seen.splice(0),['publicnode','blockreq'])
  assert.equal(await r.dispatch('eth_gasPrice'),'0x1')
  assert.deepEqual(seen,['official','publicnode'])
  assert.equal(r.report().sent['official.eth_getBlockByNumber'],60)
})
test('gas voting avoids a held header provider without dropping a vote or retrying the refusal',async()=>{
  for(const split of [false,true]){
    const seen=[]
    const r=router(async(h,m)=>{
      if(h==='official')throw Object.assign(Error(),{status:429})
      if(m==='eth_getBlockByNumber')return block(16)
      seen.push(h)
      return split?'0x'+seen.length:h==='hypurr'?'0x2':'0x1'
    })
    await r.dispatch('eth_getBlockByNumber',['0x10',false])
    if(split)await assert.rejects(r.dispatch('eth_gasPrice'))
    else assert.equal(await r.dispatch('eth_gasPrice'),'0x1')
    assert.deepEqual(seen.slice(0,3),['publicnode','hypurr','bloxroute'])
    assert.equal(r.report().errors['official.429'],1)
    assert.equal(r.report().errors['official.budget'],undefined)
  }
})
test('quantity votes must be strings even if two providers agree on a singleton array',async()=>{
  const r=router(async()=>['0x1'])
  await assert.rejects(r.dispatch('eth_gasPrice'))
  await assert.rejects(r.dispatch('eth_maxPriorityFeePerGas'))
  await assert.rejects(r.dispatch('eth_getTransactionCount',[contracts[0],'pending']))
  await assert.rejects(r.dispatch('eth_getBlockByNumber',[['0x1'],false]),/invalid height/)
  const fee=router(async()=>({oldestBlock:['0x1'],baseFeePerGas:['0x1','0x1']}))
  await assert.rejects(fee.dispatch('eth_feeHistory',['0x1','0x1',[]]))
  const balance='0x100000000000000000'
  assert.equal(await router(async()=>balance).dispatch('eth_getBalance',[contracts[0],'0x1']),balance)
})
test('a late timer cannot start a gas retry after the deadline',async t=>{
  let time=0,calls=0
  t.mock.method(performance,'now',()=>time)
  const r=router(async()=> '0x'+(++calls))
  const timer=setTimeout(()=>{time=2450},20)
  try { await assert.rejects(r.dispatch('eth_gasPrice')) } finally { clearTimeout(timer) }
  assert.equal(calls,3)
})
test('a split gas price refreshes all three peers together and discards the old votes',async()=>{
  const calls=[]
  const r=router(async h=>{
    calls.push(h)
    if(calls.length<=3)return '0x'+calls.length
    await Promise.resolve()
    return calls.length===6 && h!=='official'?'0x4':'0x'+(h==='official'?5:6)
  })
  assert.equal(await r.dispatch('eth_gasPrice'),'0x4')
  assert.deepEqual(calls,['official','publicnode','hypurr','official','publicnode','hypurr'])
  const split=['0x1','0x2','0x3','0x2','0x3','0x1']
  await assert.rejects(router(async()=>split.shift()).dispatch('eth_gasPrice'))
})
test('a persistent gas split gets fresh simultaneous votes, never a cross-round match or a tied pair',async()=>{
  await Promise.all(['recover','tie','refusal','no-match'].map(async mode=>{
    const calls=[]
    const r=router(async (h,m)=>{
      assert.equal(m,'eth_gasPrice')
      calls.push(h)
      const i=calls.length
      if(i===6&&mode==='refusal')throw Object.assign(Error(),{status:429})
      if(i<=6)return ['0x1','0x2','0x3','0x3','0x1','0x2'][i-1]
      if(mode==='tie')return ['0x1','0x1','0x2','0x2'][(i-7)%4]
      if(mode==='recover'&&i>10)return h==='bloxroute'?'0x2':'0x'+(i-10)
      return ['0x1','0x2','0x3','0x4'][(i-7)%4]
    })
    if(mode==='recover')assert.equal(await r.dispatch('eth_gasPrice'),'0x2')
    else await assert.rejects(r.dispatch('eth_gasPrice'))
    assert.equal(calls.length,mode==='refusal'?6:mode==='tie'?10:14)
    if(calls.length>=10)assert.equal(new Set(calls.slice(6,10)).size,4)
  }))
})
test('a stale state source yields recent numbered reads to a bounded header-only reserve',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async (h,m,[key])=>{
    if(m==='eth_getBalance'){
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      return '0x1'
    }
    if(h==='swift')seen.push([m,key])
    return block(key==='latest'?90:Number(key))
  })
  await r.dispatch('eth_blockNumber')
  const read=k=>r.dispatch('eth_getBlockByNumber',[k,false],true)
  for(let n=0;n<46;n++){
    await r.dispatch('eth_getBalance',[contracts[0],'0x5a'])
    if(n===0)await read('0x1')
    await read('0x30')
    await read('0x2f')
    time+=1000
  }
  assert.deepEqual(seen,Array(45).fill(['eth_getBlockByNumber','0x30']))
  time=61001
  await r.dispatch('eth_getBalance',[contracts[0],'0x5a'])
  await read('0x30')
  assert.equal(seen.length,46)
})
test('one propagation delay at the verified tip does not consume the standby reserve',async()=>{
  const seen=[]
  const r=router(async (h,m,p)=>{
    if(m==='eth_getBlockByNumber')return block()
    seen.push([h,p[1]])
    if(h==='publicnode'&&seen.length===1)throw Object.assign(Error(),{missingBlock:true})
    return m==='eth_call'?'0x01':'0x1'
  })
  assert.equal(await r.dispatch('eth_call',call),'0x01')
  assert.equal(await r.dispatch('eth_getBalance',[contracts[0],'0x14']),'0x1')
  assert.deepEqual(seen.map(([h])=>h),['publicnode','purroof','publicnode','publicnode','purroof'])
  assert.deepEqual(seen[2][1],{blockHash:block().hash,requireCanonical:true})
})
test('a late missing vote can be replaced once without arbitrating any disagreement',async()=>{
  const pin={blockHash:log.blockHash,requireCanonical:true}
  await Promise.all(['missing','split','different'].map(async mode=>{
    const seen=[]
    let release
    const late=new Promise(done=>{release=done})
    const r=router(async (h,m,p)=>{
      assert.deepEqual(p,[call[0],pin])
      seen.push(h)
      if(h==='purroof')return '0x01'
      if(h==='publicnode')await late
      if(h==='drpc'){
        release()
        if(mode==='split')return '0x02'
      }
      if(h==='nodeflare')return mode==='different'?'0x02':'0x01'
      throw Object.assign(Error(),{status:429})
    })
    const result=r.dispatch('eth_call',[call[0],pin])
    if(mode==='missing')assert.equal(await result,'0x01')
    else await assert.rejects(result)
    assert.equal(seen.join(','),'publicnode,purroof,drpc'+(mode==='split'?'':',nodeflare'))
  }))
})
test('loss of both primary responses requires the two remaining votes to agree',async()=>{
  for(const answer of ['0x01','0x02']){
    const r=router(async h=>{
      if(h==='publicnode'||h==='purroof')throw Object.assign(Error(),{status:429})
      return h==='drpc'?'0x01':answer
    })
    const result=r.dispatch('eth_getCode',[contracts[0],{blockHash:log.blockHash,requireCanonical:true}])
    if(answer==='0x01')assert.equal(await result,answer)
    else await assert.rejects(result)
    assert.equal(r.report().sent['nodeflare.eth_getCode'],1)
  }
})
test('BlockVectra can replace a missing recent state vote, without downgrading the block',async()=>{
  for(const answer of ['0x1234','0x5678']){
    const head=block(), calls=[]
    const r=router(async (h,m,p)=>{
      if(m==='eth_getBlockByNumber')return head
      if(h==='publicnode')return '0x1234'
      if(h==='blockvectra'){calls.push(p);return answer}
      throw Object.assign(Error(),{status:429})
    })
    await r.dispatch('eth_blockNumber')
    const params=[call[0],{blockHash:head.hash,requireCanonical:true}]
    const result=r.dispatch('eth_call',params)
    if(answer==='0x1234')assert.equal(await result,answer)
    else await assert.rejects(result)
    assert.deepEqual(calls,[params])
    assert.equal(r.report().sent['blockvectra.eth_call'],1)
  }
})
test('BlockVectra protects driver health while the other state sources are held',{timeout:3500},async()=>{
  const head=block(), times=[]
  const r=router(async (h,m)=>{
    if(m==='eth_getBlockByNumber')return head
    if(h==='purroof'||h==='drpc'||h==='nodeflare'||h==='sentio')throw Object.assign(Error(),{status:429})
    if(h==='blockvectra')times.push(performance.now())
    return m==='eth_chainId'?'0x3e7':'0x1'
  })
  await r.dispatch('eth_blockNumber')
  const balance=()=>r.dispatch('eth_getBalance',[contracts[0],head.number])
  assert.equal(await balance(),'0x1')
  assert.equal(await r.dispatch('eth_chainId'),'0x3e7')
  assert.equal(await balance(),'0x1')
  assert.equal(r.report().sent['blockvectra.eth_getBalance'],2)
  assert.equal(r.report().sent['blockvectra.eth_chainId'],1)
  for(const h of ['purroof','nodeflare','drpc'])assert.equal(r.report().sent[h+'.eth_getBalance'],1)
  assert.equal(await balance(),'0x1')
  assert.ok(times[3]-times[0]>=999)
  for(const params of [[contracts[0],'0x1'],[contracts[0],{blockHash:block(6).hash,requireCanonical:true}]])
    await assert.rejects(r.dispatch('eth_getBalance',params))
  await assert.rejects(r.dispatch('eth_getTransactionCount',[contracts[0],'pending']))
  assert.equal(r.report().sent['blockvectra.eth_getBalance'],3)
  assert.equal(r.report().sent['sentio.eth_getTransactionCount'],1)
  assert.equal(r.report().sent['blockvectra.eth_getTransactionCount'],undefined)
})
test('BlockVectra preserves health capacity and stops when the tip expires',async t=>{
  const head=block(), pin={blockHash:head.hash,requireCanonical:true}
  const r=router(async (h,m)=>{
    if(m==='eth_getBlockByNumber')return head
    if(['publicnode','blockvectra'].includes(h))return m==='eth_call'?'0x01':'0x1'
    throw Object.assign(Error(),{status:429})
  })
  await r.dispatch('eth_blockNumber')
  const simulate=n=>r.dispatch('eth_call',[{...call[0],data:'0x0'+n},pin])
  assert.equal(await simulate(1),'0x01')
  assert.equal(await simulate(2),'0x01')
  await assert.rejects(simulate(3))
  assert.equal(await r.dispatch('eth_getBalance',[contracts[0],head.number]),'0x1')
  t.mock.method(Date,'now',()=>(Number(head.timestamp)+6)*1000)
  await assert.rejects(simulate(4))
  assert.equal(r.report().sent['blockvectra.eth_call'],2)
  assert.equal(r.report().sent['blockvectra.eth_getBalance'],1)
  assert.equal(r.report().errors['blockvectra.budget'],1)
})
test('BlockVectra cannot arbitrate a state split or retry a refusal',async()=>{
  const head=block()
  let split=false
  const r=router(async (h,m)=>{
    if(m==='eth_getBlockByNumber')return head
    if(h==='purroof'||h==='drpc')throw Object.assign(Error(),{status:429})
    if(h==='nodeflare')return split?'0x2':'0x1'
    return '0x1'
  })
  const balance=()=>r.dispatch('eth_getBalance',[contracts[0],head.number])
  await r.dispatch('eth_blockNumber')
  assert.equal(await balance(),'0x1')
  split=true
  await assert.rejects(balance())
  assert.equal(r.report().sent['blockvectra.eth_getBalance'],undefined)
  const only=router(async (h,m)=>{
    if(m==='eth_getBlockByNumber')return head
    if(h==='publicnode')return '0x01'
    throw Object.assign(Error(),{status:429})
  })
  await only.dispatch('eth_blockNumber')
  for(let i=0;i<2;i++)await assert.rejects(only.dispatch('eth_getCode',[contracts[0],{blockHash:head.hash,requireCanonical:true}]))
  assert.equal(only.report().sent['blockvectra.eth_getCode'],1)
})
test('BlockVectra checks the original pin again before sending and accepting the vote',async t=>{
  const head=block()
  let age=0
  t.mock.method(Date,'now',()=>(Number(head.timestamp)+age)*1000)
  for(const phase of ['send','receive','peer']){
    age=4
    let stale=false
    const r=router(async (h,m)=>{
      if(m==='eth_getBlockByNumber')return head
      if(h==='publicnode'){
        if(stale && phase==='peer'){await new Promise(setImmediate);age=6}
        return '0x1'
      }
      if(h==='blockvectra'){
        if(phase==='receive')age=6
        return '0x1'
      }
      if(h==='nodeflare' && phase==='send')age=6
      throw Object.assign(Error(),{status:429})
    })
    await r.dispatch('eth_blockNumber')
    const balance=()=>r.dispatch('eth_getBalance',[contracts[0],head.number])
    if(phase==='peer')assert.equal(await balance(),'0x1')
    stale=true
    await assert.rejects(balance())
    assert.equal(r.report().sent['blockvectra.eth_getBalance']||0,{send:0,receive:1,peer:2}[phase])
  }
})
test('BlockVectra only confirms known ancestors of the verified tip',async()=>{
  const competing={...block(20),hash:block(400).hash}
  const head=block(20),parent=block(19)
  const r=router(async(h,m,[key])=>{
    if(m==='eth_getBlockByNumber')return head
    if(m==='eth_getBlockByHash')return key===parent.hash?parent:competing
    if(h==='publicnode'||h==='blockvectra')return '0x12'
    throw Object.assign(Error(),{status:429})
  })
  await r.dispatch('eth_blockNumber')
  const code=b=>r.dispatch('eth_getCode',[contracts[0],{blockHash:b.hash,requireCanonical:true}])
  for(const b of [parent,competing])await r.dispatch('eth_getBlockByHash',[b.hash,false])
  assert.equal(await code(parent),'0x12')
  await assert.rejects(code(competing))
  assert.equal(r.report().sent['blockvectra.eth_getCode'],1)
})
test('chain identity can replace two absent header sources but still needs both independent pairs',{timeout:4400},async()=>{
  for(const [ms,answer] of [[0,'0x3e7'],[1350,'0x3e7'],[0,'0x1']]){
    const r=router(async (h,m)=>{
      assert.equal(m,'eth_chainId')
      if(h==='bloxroute'||h==='hypurr'){
        if(ms)await new Promise(done=>setTimeout(done,ms))
        throw Object.assign(Error(),{name:'TimeoutError'})
      }
      return h==='swift'?answer:'0x3e7'
    })
    if(answer==='0x3e7')assert.equal(await r.dispatch('net_version'),'999')
    else await assert.rejects(r.dispatch('eth_chainId'))
    for(const h of ['official','swift','publicnode','purroof'])assert.equal(r.report().sent[h+'.eth_chainId'],1)
  }
})
test('chain identity never pairs two standbys, retries a refusal or breaks a split with a reserve',async()=>{
  for(const mode of ['held','absent','split']){
    const r=router(async h=>{
      if(h==='bloxroute' || (h==='official' && mode!=='split') ||
         (h==='hypurr' && mode==='absent') || (h==='swift' && mode==='held'))
        throw Object.assign(Error(),{status:429})
      return h==='official' && mode==='split'?'0x1':'0x3e7'
    })
    await assert.rejects(r.dispatch('eth_chainId'))
    assert.equal(r.report().sent['blockreq.eth_chainId'],undefined)
    if(mode==='split')assert.equal(r.report().sent['swift.eth_chainId'],undefined)
    if(mode==='held'){
      assert.equal(await r.dispatch('eth_chainId'),'0x3e7')
      assert.equal(r.report().sent['swift.eth_chainId'],1)
      assert.equal(r.report().sent['blockreq.eth_chainId'],1)
    }
  }
})
test('chain identity picks its reserve after a concurrent numbered read uses the Swift slot',async()=>{
  const r=router(async (h,m,[key])=>{
    if(m==='eth_getBlockByNumber')return block(key==='latest'?90:Number(key))
    if(m==='eth_getBalance'){
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      return '0x1'
    }
    if(h==='bloxroute')await r.dispatch('eth_getBlockByNumber',['0x30',false],true)
    if(h==='bloxroute'||h==='hypurr')throw Object.assign(Error(),{name:'TimeoutError'})
    return '0x3e7'
  })
  await r.dispatch('eth_blockNumber')
  await r.dispatch('eth_getBalance',[contracts[0],'0x59'])
  assert.equal(await r.dispatch('eth_chainId'),'0x3e7')
  const s=r.report().sent
  assert.equal(s['swift.eth_getBlockByNumber'],1)
  assert.equal(s['swift.eth_chainId'],undefined)
  assert.equal(s['blockreq.eth_chainId'],1)
})
test('chain identity prefers BlockReq when a Swift header recently timed out',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const r=router(async (h,m,[key])=>{
    if(m==='eth_getBlockByNumber' && h!=='swift')return block(key==='latest'?90:Number(key))
    if(m==='eth_getBalance'){
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      return '0x1'
    }
    if(['bloxroute','hypurr','swift'].includes(h))throw Object.assign(Error(),{name:'TimeoutError'})
    return '0x3e7'
  })
  await r.dispatch('eth_blockNumber')
  await r.dispatch('eth_getBalance',[contracts[0],'0x59'])
  await r.dispatch('eth_getBlockByNumber',['0x30',false],true)
  time+=2000
  assert.equal(await r.dispatch('eth_chainId'),'0x3e7')
  const s=r.report().sent
  assert.equal(s['swift.eth_getBlockByNumber'],1)
  assert.equal(s['swift.eth_chainId'],undefined)
  assert.equal(s['blockreq.eth_chainId'],1)
})
test('health can confirm chain ID after both state primaries refuse',async()=>{
  const r=router(async h=>{
    if(h==='publicnode'||h==='purroof')throw Object.assign(Error(),{status:429})
    return '0x3e7'
  })
  assert.equal(await r.dispatch('eth_chainId'),'0x3e7')
  for(const h of ['publicnode','purroof','drpc','nodeflare'])assert.equal(r.report().sent[h+'.eth_chainId'],1)
})
test('chain ID and balance can share the last health slots after two simulations',{timeout:3500},async()=>{
  const head=block(),times=[]
  const r=router(async (h,m)=>{
    if(m==='eth_getBlockByNumber')return head
    if(['purroof','drpc','nodeflare'].includes(h))throw Object.assign(Error(),{status:429})
    if(m==='eth_chainId' && h==='hypurr')await new Promise(setImmediate)
    if(h==='blockvectra')times.push(performance.now())
    return m==='eth_call'?'0x12':m==='eth_chainId'?'0x3e7':'0x1'
  })
  await r.dispatch('eth_blockNumber')
  for(const data of ['0x12','0x34'])await r.dispatch('eth_call',[{...call[0],data},'latest'])
  assert.deepEqual(await Promise.all([r.dispatch('eth_getBalance',[contracts[0],'latest']),r.dispatch('eth_chainId')]),['0x1','0x3e7'])
  assert.equal(times.length,4)
  assert.ok(times[3]-times[0]>=999)
})
test('health bounds the transport budget for serial standby timeouts',{timeout:4800},async()=>{
  const head=block(),limits=[]
  const r=router(async (h,m,p,timeout)=>{
    if(m==='eth_getBlockByNumber')return head
    if(h==='purroof')throw Object.assign(Error(),{status:429})
    if(h==='drpc'||h==='nodeflare'){
      limits.push(timeout)
      throw Object.assign(Error(),{name:'TimeoutError'})
    }
    return m==='eth_chainId'?'0x3e7':'0x1'
  })
  await r.dispatch('eth_blockNumber')
  assert.deepEqual(await Promise.all([r.dispatch('eth_getBalance',[contracts[0],'latest']),r.dispatch('eth_chainId')]),['0x1','0x3e7'])
  assert.ok(limits.length>=3 && limits.every(ms=>ms>0 && ms<=1200))
})
test('health releases a stalled tip lookup before the driver timeout and lets other readers finish',{timeout:6200},async()=>{
  let release
  const gate=new Promise(done=>{release=done})
  const r=router(async (h,m)=>m==='eth_getBlockByNumber'?gate:'0x1')
  const shared=r.dispatch('eth_blockNumber')
  const timer=setTimeout(()=>release(block()),5200)
  try {
    await assert.rejects(r.dispatch('eth_getBalance',[contracts[0],'latest']),/health deadline/)
    assert.equal(r.report().sent['publicnode.eth_getBalance'],undefined)
  } finally {clearTimeout(timer);release(block())}
  assert.equal(await shared,'0x14')
  assert.equal(await r.dispatch('eth_getBalance',[contracts[0],'latest']),'0x1')
})
test('BlockVectra can wait for an imminent ten-second health slot without exceeding the cap',async t=>{
  let time=1000,start
  const clock=performance.now.bind(performance),sent=[],head=block()
  t.mock.method(performance,'now',()=>start ? time+clock()-start : time)
  const r=router(async(h,m)=>{
    if(m==='eth_getBlockByNumber')return head
    if(h==='blockvectra')sent.push(performance.now())
    else if(h!=='publicnode' && m!=='eth_chainId')throw Object.assign(Error(),{status:429})
    return m==='eth_chainId'?'0x3e7':'0x1'
  })
  await r.dispatch('eth_blockNumber')
  const balance=()=>r.dispatch('eth_getBalance',[contracts[0],head.number])
  for(let n=0;n<18;n++){
    assert.equal(await balance(),'0x1')
    time+=480
  }
  await assert.rejects(balance())
  time+=1060
  start=clock()
  assert.equal(await r.dispatch('eth_chainId'),'0x3e7')
  assert.equal(sent.length,19)
  assert.ok(sent[18]-sent[0]>=10000)
})
test('matching malformed call and code bytes never count as a vote',async()=>{
  for(const value of [null,{},'0x1','0xzz',12]){
    for(const method of ['eth_call','eth_getCode']){
      const r=router(async()=>value)
      await assert.rejects(r.dispatch(method,[method==='eth_call'?call[0]:contracts[0],{blockHash:log.blockHash,requireCanonical:true}]))
    }
  }
  assert.equal(await router(async()=>'0x').dispatch('eth_getCode',[contracts[0],'0xa']),'0x')
})
test('emergency state votes require two matching replies and both primaries impaired',async()=>{
  const pin={blockHash:log.blockHash,requireCanonical:true}
  for(const answer of ['0x01','0x02']){
    const r=router(async (h,m,p)=>{
      assert.deepEqual(p,[call[0],pin])
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      if(h==='purroof'||h==='nodeflare')throw Object.assign(Error(),{status:429})
      return h==='drpc'?'0x01':answer
    })
    const read=()=>r.dispatch('eth_call',[call[0],pin])
    await assert.rejects(read())
    const value=read()
    if(answer==='0x01')assert.equal(await value,answer)
    else await assert.rejects(value)
    assert.equal(r.report().sent['sentio.eth_call'],1)
  }
})
test('a lagging primary and throttled backups may use one emergency vote at the original pin',async()=>{
  const pin={blockHash:log.blockHash,requireCanonical:true}
  for(const answer of ['0x01','0x02']){
    const r=router(async (h,m,p)=>{
      assert.deepEqual(p,[call[0],pin])
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      if(h==='drpc'||h==='nodeflare')throw Object.assign(Error(),{status:429})
      return h==='purroof'?'0x01':answer
    })
    const read=()=>r.dispatch('eth_call',[call[0],pin])
    await assert.rejects(read())
    if(answer==='0x01')assert.equal(await read(),answer)
    else await assert.rejects(read())
    for (const h of ['drpc','nodeflare','sentio']) assert.equal(r.report().sent[h+'.eth_call'],1)
  }
})
test('the emergency state reserve is not spent on a slow successful pair',async()=>{
  let first=true
  const r=router(async h=>{
    if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
    if(h==='nodeflare')throw Object.assign(Error(),{status:429})
    if(h==='drpc' && first)throw Object.assign(Error(),{name:'TimeoutError'})
    if(h==='purroof')await new Promise(resolve=>setTimeout(resolve,1300))
    return '0x1'
  })
  const read=()=>r.dispatch('eth_getBalance',[contracts[0],'0xa'])
  await assert.rejects(read())
  first=false
  assert.equal(await read(),'0x1')
  assert.equal(r.report().sent['nodeflare.eth_getBalance'],1)
  assert.equal(r.report().sent['sentio.eth_getBalance'],undefined)
})
test('state cannot spend the fee reserve or retry a refusal',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const r=router(async (h,m,p)=>{
    if(h==='publicnode'||h==='purroof'||h==='nodeflare'&&m!=='eth_feeHistory')
      throw Object.assign(Error(),{status:429,retry:h==='nodeflare'?60:4200})
    if(m==='eth_feeHistory')return {baseFeePerGas:['0x1','0x1'],oldestBlock:'0x14'}
    assert.deepEqual(p,[contracts[0],'pending'])
    return '0x1'
  })
  const read=()=>r.dispatch('eth_getTransactionCount',[contracts[0],'pending'])
  assert.equal(await read(),'0x1')
  for(let i=1;i<300;i++){
    time+=2000
    assert.equal(await read(),'0x1')
  }
  await assert.rejects(read())
  time+=61000
  assert.equal((await r.dispatch('eth_feeHistory',['0x1','0x14',[]])).oldestBlock,'0x14')
  assert.equal(r.report().sent['sentio.eth_getTransactionCount'],300)
  assert.equal(r.report().sent['sentio.eth_feeHistory'],1)
  assert.equal(r.report().sent['purroof.eth_getTransactionCount'],1)
  time=3606000
  assert.equal(await read(),'0x1')
})
test('a near ten-second slot can supply a pinned vote without exceeding the rolling cap',async t=>{
  let time=1000
  const clock=performance.now.bind(performance)
  let start
  t.mock.method(performance,'now',()=>start ? time+clock()-start : time)
  const sent=[]
  const r=router(async h=>{
    if(['publicnode','nodeflare','sentio'].includes(h))throw Object.assign(Error(),{status:429})
    if(h==='drpc')sent.push(performance.now())
    return '0x1'
  })
  for(let n=0;n<30;n++){
    await r.dispatch('eth_getBalance',[contracts[0],'0x14'])
    time+=300
  }
  await assert.rejects(r.dispatch('eth_getTransactionCount',[contracts[0],'pending']))
  time+=700
  start=clock()
  assert.equal(await r.dispatch('eth_getBalance',[contracts[0],'0x14']),'0x1')
  assert.equal(sent.length,31)
  assert.ok(sent[30]-sent[0]>=10000)
})
test('a lagging replica yields its state and price votes and must rejoin at the requested hash',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async (h,m,p)=>{
    seen.push([h,m,p])
    if(h==='publicnode' && time===1000)throw Object.assign(Error(),{missingBlock:true})
    return m==='eth_call'?'0x01':'0x1'
  })
  const pin={blockHash:log.blockHash,requireCanonical:true}
  const run=()=>r.dispatch('eth_call',[call[0],pin])
  assert.equal(await run(),'0x01')
  assert.deepEqual(seen.splice(0).map(([h])=>h),['publicnode','purroof','drpc'])
  time+=2000
  assert.equal(await run(),'0x01')
  assert.deepEqual(seen.splice(0),['purroof','drpc'].map(h=>[h,'eth_call',[call[0],pin]]))
  assert.equal(await r.dispatch('eth_gasPrice'),'0x1')
  assert.deepEqual(seen.splice(0).map(([h])=>h),['official','hypurr'])
  time+=16000
  assert.equal(await run(),'0x01')
  assert.deepEqual(seen.map(([h])=>h),['publicnode','purroof'])
})
test('the public backup can cover a sustained outage but cannot exceed its rolling reserve',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const r=router(async h=>{
    if(h==='publicnode')throw Object.assign(Error(),{status:429})
    return '0x1'
  })
  const read=()=>r.dispatch('eth_getBalance',[contracts[0],'0xa'])
  for(let n=0;n<12000;n++){
    assert.equal(await read(),'0x1')
    time+=500
  }
  assert.equal(await read(),'0x1')
  assert.equal(r.report().sent['drpc.eth_getBalance'],12000)
  assert.equal(r.report().sent['nodeflare.eth_getBalance'],1)
  time=21601001
  assert.equal(await read(),'0x1')
  assert.equal(r.report().sent['drpc.eth_getBalance'],12001)
})
test('a missing primary and a refused standby still require two matching pinned votes',async()=>{
  const pin={blockHash:log.blockHash,requireCanonical:true}
  for(const answer of ['0x12','0x13']) {
    const seen=[]
    const r=router(async (h,m,p)=>{
      assert.deepEqual(p,[call[0],pin])
      seen.push(h)
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      if(h==='drpc')throw Object.assign(Error(),{status:429})
      return h==='nodeflare'?answer:'0x12'
    })
    const quote=r.dispatch('eth_call',[call[0],pin])
    if(answer==='0x12')assert.equal(await quote,answer)
    else await assert.rejects(quote)
    assert.deepEqual(seen,['publicnode','purroof','drpc','nodeflare'])
  }
})
test('a spare can catch up on a new hash without retrying a refused endpoint or changing the block',async()=>{
  const pin={blockHash:log.blockHash,requireCanonical:true}
  let attempts=0
  const r=router(async(h,m,p)=>{
    assert.deepEqual(p,[call[0],pin])
    if(h==='publicnode'||h==='drpc')throw Object.assign(Error(),{status:429})
    if(h==='nodeflare'&&!attempts++)throw Object.assign(Error(),{missingBlock:true})
    return '0x03'
  })
  assert.equal(await r.dispatch('eth_call',[call[0],pin]),'0x03')
  assert.equal(attempts,2)
  for(const h of ['publicnode','drpc'])assert.equal(r.report().sent[h+'.eth_call'],1)
})
test('the last public reserve has a day cap and a short burst cap across methods',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const r=router(async h=>{
    if(h==='publicnode'||h==='drpc')throw Object.assign(Error(),{status:429})
    return '0x1'
  })
  const read=()=>r.dispatch('eth_getBalance',[contracts[0],'0xa'])
  for(let n=0;n<4;n++)assert.equal(await read(),'0x1')
  assert.equal(await r.dispatch('eth_getTransactionCount',[contracts[0],'pending']),'0x1')
  assert.equal(r.report().sent['sentio.eth_getTransactionCount'],1)
  for(let n=4;n<16000;n++){
    time+=1000
    assert.equal(await read(),'0x1')
  }
  await assert.rejects(read())
  assert.equal(r.report().sent['nodeflare.eth_getBalance'],16000)
  time=86401001
  assert.equal(await read(),'0x1')
})
test('a late state vote must match the original at exactly the same hash',async()=>{
  let attempts=0
  const r=router(async(h,m,p)=>{
    assert.deepEqual(p[1],{blockHash:log.blockHash,requireCanonical:true})
    if(h==='purroof'&&!attempts++)throw Error()
    return '0x01'
  })
  assert.equal(await r.dispatch('eth_call',[call[0],{blockHash:log.blockHash,requireCanonical:true}]),'0x01')
  assert.equal(attempts,2)
})
test('a pinned read can finish before a stalled primary but still needs two equal replies',{timeout:3500},async()=>{
  const pin = {blockHash:log.blockHash,requireCanonical:true}
  await Promise.all(['agree','late','disagree','held'].map(async mode=>{
    let release
    const stalled = new Promise(done=>{ release=done })
    const r=router(async (host,m,p)=>{
      assert.deepEqual(p,[call[0],pin])
      if(host==='publicnode')return '0x11'
      if(host==='purroof')return stalled
      assert.equal(host,'drpc')
      if(mode==='agree')return '0x11'
      setImmediate(()=>release(mode==='disagree'?'0x33':'0x11'))
      if(mode==='held')throw Object.assign(new Error(),{status:429})
      return '0x22'
    })
    const result=r.dispatch('eth_call',[call[0],pin])
    if(mode==='disagree')await assert.rejects(result)
    else assert.equal(await result,'0x11')
    release('0x33')
    assert.equal(r.report().hedged,1)
    for (const host of ['publicnode','purroof','drpc']) assert.equal(r.report().sent[host+'.eth_call'],1)
  }))
})
test('a timed-out replica yields to a matching standby without a second full wait',async()=>{
  const key={blockHash:log.blockHash,requireCanonical:true}
  for (const reason of ['TimeoutError','AbortError']) {
    const r=router(async (host,m,p)=>{
      assert.deepEqual(p,[call[0],key])
      if(host==='publicnode')throw new DOMException('slow read',reason)
      return '0x1234'
    })
    assert.equal(await r.dispatch('eth_call',[call[0],key]),'0x1234')
    for (const host of ['publicnode','purroof','drpc']) assert.equal(r.report().sent[host+'.eth_call'],1)
  }
})
test('no state downgrade or stale head, wrong chain, partial history or single vote',async()=>{
  await assert.rejects(router(async h=>({purroof:'0x2',publicnode:'0x1',drpc:'0x3'})[h]).dispatch('eth_getBalance',[contracts[0],'0xa']))
  await assert.rejects(router(async()=>({...block(),timestamp:'0x2'})).dispatch('eth_blockNumber'))
  await assert.rejects(router(async()=>'0x1').dispatch('eth_chainId'))
  await assert.rejects(router(async()=>({reward:[],baseFeePerGas:[]})).dispatch('eth_feeHistory',['0x3c','0x40',[20]]))
  await assert.rejects(router(async h=>{if(h!=='hypurr')throw Error();return block()}).dispatch('eth_blockNumber'))
  await assert.rejects(router(async()=>null).dispatch('eth_call',[call[0],{blockHash:log.blockHash}]))
})
test('only a second matching vote resolves a dispute, backup usage stays bounded',async()=>{
  const r=router(async h=>h==='purroof'?'0x2':'0x1')
  for(let n=0;n<6;n++)
    assert.equal(await r.dispatch('eth_getBalance',[contracts[0],'0x'+n.toString(16)]),'0x1')
  await assert.rejects(r.dispatch('eth_getBalance',[contracts[0],'0x6']))
  assert.equal(r.report().sent['drpc.eth_getBalance'],6)
})
test('a throttled state provider is held while the backup confirms the same result',async()=>{
  const times=[]
  const r=router(async (h,m)=>{
    if(h==='purroof')throw Object.assign(new Error(),{status:429})
    if(h==='drpc')times.push(performance.now())
    return m==='eth_call'?'0x01':'0x1'
  })
  for(let n=0;n<6;n++) assert.equal(await r.dispatch('eth_getBalance',[contracts[0],'0x'+n]),'0x1')
  const pin={blockHash:log.blockHash,requireCanonical:true}
  assert.equal(await r.dispatch('eth_call',[call[0],pin]),'0x01')
  assert.ok(times[6]-times[0]>=999)
  assert.equal(r.report().errors['purroof.429'],1)
  assert.equal(r.report().sent['purroof.eth_getBalance'],1)
  assert.equal(r.report().sent['drpc.eth_getBalance'],6)
  assert.equal(r.report().sent['drpc.eth_call'],1)
})
test('a late standby verifies the pinned code while the throttled host stays idle',async()=>{
  const calls = {}
  const key = {blockHash:log.blockHash,requireCanonical:true}
  const r=router(async (host,m,p)=>{
    assert.deepEqual(p,[contracts[0],key])
    calls[host]=(calls[host]||0)+1
    if(host==='purroof')throw Object.assign(new Error(),{status:429})
    if(host==='drpc' && calls[host]===1)throw Error('block not found')
    return '0x1234'
  })
  assert.equal(await r.dispatch('eth_getCode',[contracts[0],key]),'0x1234')
  assert.deepEqual(calls,{publicnode:1,purroof:1,drpc:2})
})
test('a pinned call cannot use a second attempt to overwrite a conflicting vote',async()=>{
  const r=router(async h=>({publicnode:'0x11',purroof:'0x22',drpc:'0x33'})[h])
  await assert.rejects(r.dispatch('eth_call',[call[0],{blockHash:log.blockHash,requireCanonical:true}]))
  assert.equal(Object.values(r.report().sent).reduce((a,b)=>a+b),3)
})
test('the settlement simulator forwards uncached pending gas estimates to two independent peers',async()=>{
  const calls=[]
  const tx={from:contracts[1],to:contracts[0],value:'0x0',data:'0x13d79a0b'}
  const r=router(async(h,m,p)=>{calls.push([h,m,p]);return '0x6a201'})
  for(let id=1;id<=2;id++){
    const q={id,jsonrpc:'2.0',method:'eth_estimateGas',params:[tx,'pending']}
    assert.deepEqual(await r.rpc(q),{id,jsonrpc:'2.0',result:'0x6a201'})
    assert.deepEqual(calls.splice(0),['publicnode','purroof'].map(h=>[h,q.method,q.params]))
  }
  for(const method of ['eth_call','eth_getCode','eth_getBalance']){
    await assert.rejects(r.dispatch(method,[method==='eth_call'?tx:contracts[0],'pending']))
  }
  await assert.rejects(r.dispatch('eth_estimateGas',[tx,'pending',{}]))
  await assert.rejects(r.dispatch('eth_estimateGas',[tx,'earliest']))
  await assert.rejects(r.dispatch('eth_sendTransaction',[tx]))
  assert.equal(calls.length,0)
})
test('pending estimates fail closed on invalid, missing or different gas votes',async()=>{
  const params=[call[0],'pending']
  for(const reply of [()=>null,()=> '0x0',()=> '21000',h=>h==='publicnode'?'0x5208':undefined,
    h=>({publicnode:'0x5208',purroof:'0x5209',drpc:'0x520a'})[h]]){
    await assert.rejects(router(reply).dispatch('eth_estimateGas',params))
  }
  const r=router(h=>h==='publicnode'?'0x5209':'0x5208')
  assert.equal(await r.dispatch('eth_estimateGas',params),'0x5208')
  assert.equal(r.report().fallback,1)
  const reverted=router(()=>({revert:'0x1234'}))
  assert.equal((await reverted.rpc({id:1,jsonrpc:'2.0',method:'eth_estimateGas',params})).error.code,3)
})
test('a late solver balance stays pinned, and a pending nonce never gets retried',async()=>{
  const reads=[]
  const r=router(async (h,m,p)=>{
    if(m==='eth_getBlockByNumber')return block()
    reads.push([h,m,p[1]])
    if(m==='eth_getTransactionCount' || reads.length<=2)throw Error('not indexed yet')
    return '0x1'
  })
  assert.equal(await r.dispatch('eth_getBalance',[contracts[0],'latest']),'0x1')
  assert.deepEqual(reads.map(a=>a[2]),Array(4).fill('0x14'))
  await assert.rejects(r.dispatch('eth_getTransactionCount',[contracts[0],'pending']))
  assert.equal(reads.length,6)
})
test('a complete fee vote survives three provider holds without accepting a split',async()=>{
  const fee={oldestBlock:'0x5',baseFeePerGas:Array(61).fill('0x1'),reward:Array(60).fill(['0x1'])}
  const seen=[]
  const r=router(async (h,m,p)=>{
    if(['nodeflare','sentio'].includes(h))throw Object.assign(Error(),{status:429})
    if(h==='publicnode')throw Object.assign(Error(),{status:403})
    assert.equal(m,'eth_feeHistory')
    seen.push(h)
    if(h==='blockreq' && p[1]==='0x41')return {...fee,oldestBlock:'0x6',reward:Array(60).fill(['0x2'])}
    return {...fee,oldestBlock:p[1]==='0x41'?'0x6':'0x5'}
  })
  const query=height=>r.dispatch('eth_feeHistory',['0x3c',height,[20]])
  assert.deepEqual(await query('0x40'),fee)
  assert.deepEqual(seen,['purroof','blockreq'])
  await assert.rejects(query('0x41'))
  assert.equal(r.report().sent['blockreq.eth_feeHistory'],2)
})
test('one surviving fee backup needs a match and two split backups cannot be overruled',async()=>{
  const fee={oldestBlock:'0x5',baseFeePerGas:Array(61).fill('0x1'),reward:Array(60).fill(['0x1'])}
  for(const split of [true,false]){
    const r=router(async h=>{
      if(['publicnode','purroof'].includes(h)||h==='sentio'&&!split)
        throw Object.assign(Error(),{status:429})
      return h==='sentio'?{...fee,reward:Array(60).fill(['0x2'])}:fee
    })
    const read=r.dispatch('eth_feeHistory',['0x3c','0x40',[20]])
    if(split)await assert.rejects(read)
    else assert.deepEqual(await read,fee)
    assert.equal(r.report().sent['blockreq.eth_feeHistory'],split?undefined:1)
  }
})
test('every pair of full fee providers can replace missing votes, never a disagreement',async()=>{
  const sources=['publicnode','purroof','nodeflare','sentio','blockreq','blockvectra']
  const fee={oldestBlock:'0x50',baseFeePerGas:['0x1','0x1']}
  for(const [i,left] of sources.entries())for(const right of sources.slice(i+1))for(const split of [true,false]){
    const r=router(async (h,m)=>{
      if(m==='eth_getBlockByNumber')return block(80)
      if(h===left)return fee
      if(h===right)return split?{...fee,baseFeePerGas:['0x1','0x2']}:fee
      throw Object.assign(Error(),{status:429})
    })
    const read=r.dispatch('eth_feeHistory',['0x1','latest',[]])
    if(split)await assert.rejects(read)
    else assert.deepEqual(await read,fee,left+' '+right)
    for(const h of sources)assert.ok((r.report().sent[h+'.eth_feeHistory']||0)<=1)
  }
})
test('an empty slow fee round preserves both untried reserves',async()=>{
  const fee={oldestBlock:'0x50',baseFeePerGas:['0x1','0x1']}
  const r=router(async (h,m)=>{
    if(m==='eth_getBlockByNumber')return block(80)
    if(h==='publicnode')await new Promise(resolve=>setTimeout(resolve,1300))
    if(h==='blockreq'||h==='blockvectra')return fee
    throw Object.assign(Error(),{status:429})
  })
  assert.deepEqual(await r.dispatch('eth_feeHistory',['0x1','latest',[]]),fee)
  assert.equal(r.report().hedged,1)
})
test('BlockVectra fee and contract reads share a limit below the health ceiling',async t=>{
  const head=block(80)
  t.mock.method(performance,'now',()=>1000)
  const r=router(async (h,m,p)=>{
    if(m==='eth_getBlockByNumber')return head
    if(h!=='publicnode'&&h!=='blockvectra')throw Object.assign(Error(),{status:429})
    if(m==='eth_feeHistory')return {oldestBlock:p[1],baseFeePerGas:['0x1','0x1']}
    return m==='eth_call'?'0x01':'0x1'
  })
  assert.equal(await r.dispatch('eth_call',call),'0x01')
  const history=height=>r.dispatch('eth_feeHistory',['0x1',height,[]])
  assert.equal((await history(head.number)).oldestBlock,head.number)
  await assert.rejects(history('0x4f'))
  assert.equal(await r.dispatch('eth_getBalance',[contracts[0],head.number]),'0x1')
  assert.equal(r.report().sent['blockvectra.eth_feeHistory'],1)
  assert.equal(r.report().errors['blockvectra.budget'],1)
})
test('BlockVectra can complete a pinned fee history only with a matching full vote',async t=>{
  const head=block(80)
  const fee={oldestBlock:'0x15',baseFeePerGas:Array(61).fill('0x1'),reward:Array(60).fill(['0x1'])}
  let age=0
  t.mock.method(Date,'now',()=>(Number(head.timestamp)+age)*1000)
  for(const mode of ['match','split','short','stale','isolated']){
    age=0
    const r=router(async (h,m,p)=>{
      if(m==='eth_getBlockByNumber')return head
      assert.equal(m,'eth_feeHistory')
      assert.deepEqual(p,['0x3c',head.number,[20]])
      if(h==='purroof' && mode!=='isolated')return fee
      if(h==='blockvectra'){
        if(mode==='split')return {...fee,reward:Array(60).fill(['0x2'])}
        if(mode==='short')return {...fee,reward:fee.reward.slice(0,5)}
        if(mode==='stale')age=6
        return fee
      }
      throw Object.assign(Error(),{status:429})
    })
    const read=r.dispatch('eth_feeHistory',['0x3c','latest',[20]])
    if(mode==='match')assert.deepEqual(await read,fee)
    else await assert.rejects(read)
    if(mode!=='isolated')assert.equal(r.report().sent['blockvectra.eth_feeHistory'],1)
  }
})
test('unverified fee history cannot enlist BlockVectra for old blocks or a split vote',async()=>{
  const head=block(80)
  for(const height of ['0x47',head.number]){
    const r=router(async (h,m,p)=>{
      if(m==='eth_getBlockByNumber')return head
      if(h==='publicnode'||(h==='purroof' && p[1]===head.number))
        return {oldestBlock:p[1],baseFeePerGas:['0x1',h==='publicnode'?'0x1':'0x2']}
      throw Object.assign(Error(),{status:429})
    })
    await r.dispatch('eth_blockNumber')
    await assert.rejects(r.dispatch('eth_feeHistory',['0x1',height,[]]))
    assert.equal(r.report().sent['blockvectra.eth_feeHistory'],undefined)
  }
})
test('a short fee vote cannot displace the pinned 60-block history',async()=>{
  const calls = {}
  const fee = {oldestBlock:'0x5',baseFeePerGas:Array(61).fill('0x1'),reward:Array(60).fill(['0x1'])}
  const r = router(async (host, method, params) => {
    calls[host]=(calls[host]||0)+1
    assert.equal(method,'eth_feeHistory')
    assert.deepEqual(params,['0x3c','0x40',[20]])
    return host==='publicnode' ? {...fee,reward:fee.reward.slice(0,5)} : fee
  })
  assert.deepEqual(await r.dispatch('eth_feeHistory',['0x3c','0x40',[20]]),fee)
  assert.deepEqual(calls,{publicnode:2,purroof:1,nodeflare:1})
  assert.equal(r.report().errors['publicnode.incomplete'],2)
})
test('an index outage needs a second matching vote',async()=>{
  const r=router(async h=>{if(h==='bloxroute')throw Error();return [log]})
  assert.deepEqual(await r.dispatch('eth_getLogs',[filter]),[log])
  assert.equal(r.report().fallback,1)
  await assert.rejects(router(async h=>h==='bloxroute'?[log]:h==='hypurr'?[]:[log,log]).dispatch('eth_getLogs',[filter]))
})
const file = process.env.OPHIS_HYPEREVM_TEST_ARCHIVE
test('resume rechecks the pinned history and leaves every later block to live voters',{skip:!file},async()=>{
  const {last,hash,logs} = JSON.parse(readFileSync(file))
  const headers = new Map(logs.map(row=>[Number(row.blockNumber),row.blockHash]))
  headers.set(last,hash)
  let count=0
  const read = async (method,[height])=>{
    assert.equal(method,'eth_getBlockByNumber')
    count++
    return {hash:headers.get(Number(height))}
  }
  const data = await verifiedArchive(file,read,true)
  assert.equal(count,headers.size)
  assert.equal(data.last,last)
  assert.equal(data.count,28)
  assert.equal(data.read({...filter,fromBlock:last,toBlock:last+1}),undefined)
  await assert.rejects(verifiedArchive(file,async()=>({hash:block(9).hash}),true))
})
test('only bounded known address and topic queries can use archived pages',()=>{
  const pages=logPages({first:1,last:30,logs:[log]})
  assert.deepEqual(pages(filter),[log])
  assert.deepEqual(pages({...filter,topics:[[block(6).hash]]}),[log])
  assert.deepEqual(pages({...filter,topics:[block(7).hash]}),[])
  assert.deepEqual(pages({...filter,address:contracts[1]}),[])
  for(const diff of [{address:'0x'+'0'.repeat(40)},{toBlock:'0x1f'},{fromBlock:'0x0'},
    {topics:['bad']},{blockHash:block().hash},{unknown:true}])assert.equal(pages({...filter,...diff}),undefined)
  assert.throws(()=>logPages({first:1,last:30,logs:[log,log]}))
})
test('a reorg before batch delivery withholds even the completed cache hit',async t=>{
  let time=1000,head=block(20),release,started
  const gate=new Promise(done=>{release=done})
  const waiting=new Promise(done=>{started=done})
  t.mock.method(performance,'now',()=>time)
  const r=router(async(h,m)=>{
    if(m==='eth_getBlockByNumber')return head
    if(m==='eth_getCode'){started();await gate}
    return '0x1234'
  })
  await r.dispatch('eth_call',call)
  const server=listen(r,0)
  await once(server,'listening')
  try{
    const batch=[
      {jsonrpc:'2.0',id:1,method:'eth_call',params:call},
      {jsonrpc:'2.0',id:'two',method:'eth_getCode',params:[contracts[0],'latest']},
      {jsonrpc:'2.0',id:3,method:'eth_sendRawTransaction',params:[]},
    ]
    const response=fetch('http://127.0.0.1:'+server.address().port,{method:'POST',
      headers:{'content-type':'application/json'},body:JSON.stringify(batch)})
    await waiting
    assert.ok(r.report().hits)
    time+=1500
    head={...block(20),hash:block(222).hash}
    await assert.rejects(r.dispatch('eth_blockNumber'),/changed chain/)
    release()
    const data=await (await response).json()
    assert.deepEqual(data.map(x=>[x.id,x.error?.code]),[[1,-32000],['two',-32000],[3,-32601]])
    assert.equal(r.report().held,2)
  }finally{release();server.close()}
})
test('private transport refuses wallet writes, foreign origins, and direct upstream instructions',async()=>{
  const r=router(async()=>{throw Error('unexpected network')})
  const server=listen(r,0)
  await once(server,'listening')
  try {
    const url='http://127.0.0.1:'+server.address().port
    const post=(path,headers={})=>fetch(url+path,{method:'POST',headers:{'content-type':'application/json',...headers},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_sendRawTransaction',params:[]})})
    assert.equal((await (await post('/')).json()).error.code,-32601)
    assert.equal((await post('/',{origin:'https://example.org'})).status,403)
    assert.equal((await post('/?useUpstream=official')).status,405)
    assert.deepEqual(r.report().sent,{})
  }finally{server.close()}
})
test('a provider hold preserves two uncached pending nonce votes without a confirmed substitute',async()=>{
  for(const mode of ['healthy','disagree','missing']){
    const seen=[]
    const r=router(async(h,m,p)=>{
      if(h==='purroof'||h==='nodeflare')throw Object.assign(Error(),{status:429})
      if(m==='eth_getBalance')return '0x1'
      seen.push([h,m,p[1]])
      if(h==='drpc')throw Object.assign(Error(),{status:429})
      if(h==='publicnode')return '0x3'
      if(h==='sentio'&&mode!=='missing')return mode==='healthy'?'0x3':'0x4'
      throw Error('unavailable')
    })
    await r.dispatch('eth_getBalance',[contracts[0],'0x14'])
    for(let i=0;i<2;i++){
      const request=r.dispatch('eth_getTransactionCount',[contracts[0],'pending'])
      if(mode==='healthy')assert.equal(await request,'0x3')
      else await assert.rejects(request)
    }
    assert.deepEqual(seen.map(([h])=>h),['publicnode','drpc','sentio','publicnode','sentio'])
    assert.ok(seen.every(([,m,tag])=>m==='eth_getTransactionCount'&&tag==='pending'))
  }
})
test('a missing gas pair can use two independent replacements only if both agree',async()=>{
  for(const mode of ['healthy','disagree','missing']){
    const seen=[]
    const r=router(async(h,m,p,timeout)=>{
      assert.equal(m,'eth_gasPrice')
      seen.push([h,timeout])
      if(h==='official'||h==='publicnode'||mode==='missing'&&h==='hypurr')throw Object.assign(Error(),{name:'TimeoutError'})
      return h==='hypurr'&&mode==='disagree'?'0x2':'0x1'
    })
    const request=r.dispatch('eth_gasPrice')
    if(mode==='healthy')assert.equal(await request,'0x1')
    else await assert.rejects(request)
    assert.deepEqual(seen.map(([h])=>h),['official','publicnode','hypurr','bloxroute'])
    assert.ok(seen.every(([,timeout])=>timeout<=1000))
  }
})
test('a pending nonce conflict does not call the emergency voter',async()=>{
  const r=router(async(h,m)=>{
    if(h==='purroof'||h==='nodeflare')throw Object.assign(Error(),{status:429})
    if(m==='eth_getBalance')return '0x1'
    return h==='drpc'?'0x2':'0x1'
  })
  await r.dispatch('eth_getBalance',[contracts[0],'0x14'])
  await assert.rejects(r.dispatch('eth_getTransactionCount',[contracts[0],'pending']))
  assert.equal(r.report().sent['sentio.eth_getTransactionCount'],undefined)
})
test('both funded accounts keep separate numbered and pending nonce votes during a state outage',async()=>{
  const head=block(), actual=[], times=[]
  const r=router(async (h,m,p)=>{
    if(m==='eth_getBlockByNumber')return head
    if(h==='purroof'||h==='drpc'||h==='nodeflare')throw Object.assign(Error(),{status:429})
    if(h==='blockvectra')times.push(performance.now())
    if(m==='eth_getTransactionCount')actual.push([h,...p])
    return p[0]===contracts[0]?'0x3':'0x0'
  })
  await r.dispatch('eth_blockNumber')
  const accounts=contracts.slice(0,2)
  await Promise.all(accounts.map(async address=>{
    await r.dispatch('eth_getBalance',[address,head.number])
    for(const tag of [head.number,'pending']){
      const n=await r.dispatch('eth_getTransactionCount',[address,tag])
      assert.equal(n,address===accounts[0]?'0x3':'0x0')
      const voters=actual.filter(([,a,t])=>a===address&&t===tag).map(([h])=>h)
      assert.deepEqual(voters,['publicnode',tag==='pending'?'sentio':'blockvectra'])
    }
  }))
  assert.equal(times.length,4)
  assert.ok(times[3]-times[0]>=999)
  await assert.rejects(r.dispatch('eth_getTransactionCount',[accounts[0],'0x1']))
  assert.equal(r.report().sent['blockvectra.eth_getTransactionCount'],2)
})
test('pending nonce reads survive either held primary and two first-round refusals within bounded waits',async()=>{
  for(const first of ['publicnode','purroof','both']){
    const seen=[]
    const r=router(async (h,m,p,timeout)=>{
      assert.deepEqual(p,[contracts[0],'pending'])
      seen.push([h,timeout])
      if(h===first||first==='both'&&['publicnode','purroof'].includes(h))
        throw Object.assign(Error(),{status:429})
      if(first!=='both'&&['drpc','nodeflare'].includes(h))throw Object.assign(Error(),{name:'TimeoutError'})
      return '0x3'
    })
    for(let i=0;i<2;i++)assert.equal(await r.dispatch('eth_getTransactionCount',[contracts[0],'pending']),'0x3')
    assert.ok(seen.every(([,ms])=>ms<=1100))
    assert.equal(seen.filter(([h])=>h==='sentio').length,first==='both'?0:2)
    for(const h of first==='both'?['publicnode','purroof']:[first])assert.equal(seen.filter(([k])=>k===h).length,1)
  }
})
test('concurrent account, code and permission checks can share three reserve windows',async()=>{
  const head=block(80),pin={blockHash:head.hash,requireCanonical:true},times=[]
  const fee={baseFeePerGas:Array(61).fill('0x1'),oldestBlock:'0x15',reward:Array(60).fill(['0x1'])}
  const r=router(async(h,m,p)=>{
    if(m==='eth_getBlockByNumber')return head
    if(m==='eth_chainId')return '0x3e7'
    if(['purroof','drpc','nodeflare'].includes(h))throw Object.assign(Error(),{status:429})
    if(h==='blockvectra')times.push([performance.now(),m,p[1]])
    await new Promise(resolve=>setTimeout(resolve,15))
    if(m==='eth_feeHistory')return fee
    if(['eth_call','eth_getCode'].includes(m))return '0x01'
    return '0x3'
  })
  await Promise.all([r.dispatch('eth_chainId'),r.dispatch('eth_blockNumber')])
  const code=a=>r.dispatch('eth_getCode',[a,pin])
  const checks=[
    r.dispatch('eth_feeHistory',['0x3c',head.number,[20]]),
    r.dispatch('eth_call',[call[0],pin]),code('0x'+'0'.repeat(40)),
    ...contracts.map(async a=>{
      await r.dispatch('eth_getBalance',[a,head.number])
      for(const tag of [head.number,'pending'])
        assert.equal(await r.dispatch('eth_getTransactionCount',[a,tag]),'0x3')
    }),
  ]
  await Promise.all([checks[0].then(()=>code(contracts[0])),checks[1].then(()=>code(contracts[1])),...checks])
  assert.equal(times.length,8)
  for(let i=3;i<times.length;i++)assert.ok(times[i][0]-times[i-3][0]>=999)
  assert.ok(times.every(([,m,tag])=>m!=='eth_getTransactionCount'||tag===head.number))
  assert.equal(r.report().sent['sentio.eth_getTransactionCount'],2)
})
test('two stale tips yield to a fresh independent pair, never to one response',async()=>{
  for(const mode of ['ok','split','one']){
    const good=block(120), stale={...block(90),timestamp:'0x1'}
    const r=router(async (h,m,[tag])=>{
      assert.equal(tag,'latest')
      if(['bloxroute','hypurr'].includes(h))return stale
      if(h==='official'||mode==='ok')return good
      return mode==='one'?null:{...good,transactions:['different']}
    })
    if(mode==='ok')assert.equal(await r.dispatch('eth_blockNumber'),good.number)
    else await assert.rejects(r.dispatch('eth_blockNumber'))
  }
})
test('concurrent state lag uses timely peers before retrying both delayed replicas',async()=>{
  for(const mode of ['ok','split','short']){
    const head=block(100), seen=[]
    const fee={oldestBlock:'0x29',baseFeePerGas:Array(61).fill('0x1'),reward:Array(60).fill(['0x1'])}
    const r=router(async (h,m,p)=>{
      if(m==='eth_getBlockByNumber')return head
      if(['nodeflare','sentio','blockreq'].includes(h))throw Object.assign(Error(),{status:429})
      if(m==='eth_feeHistory'){
        seen.push(h)
        assert.deepEqual(p,['0x3c',head.number,[20]])
        if(h==='drpc' && mode==='short')return {...fee,reward:fee.reward.slice(0,5)}
        if(h==='blockvectra' && mode==='split')return {...fee,baseFeePerGas:Array(61).fill('0x2')}
        if(h==='drpc'||h==='blockvectra')return fee
      }
      if(['publicnode','purroof'].includes(h))throw Object.assign(Error(),{missingBlock:true})
      return '0x1'
    })
    await r.dispatch('eth_blockNumber')
    await r.dispatch('eth_getBalance',[contracts[0],'0x63'])
    const q=r.dispatch('eth_feeHistory',['0x3c',head.number,[20]])
    if(mode==='ok')assert.deepEqual(await q,fee)
    else await assert.rejects(q)
    if(mode!=='short')assert.deepEqual(seen,['drpc','blockvectra'])
  }
})
test('a late state replica yields bounded numbered backfills only, still with a full independent vote',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const seen=[]
  const r=router(async (h,m,[key])=>{
    if(m==='eth_getBalance'){
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      return '0x1'
    }
    if(key==='latest')return block(12000)
    if(h==='pocket')seen.push(key)
    const b=block(Number(key))
    return key==='0x7d1'?{...b,transactions:[h]}:b
  })
  await r.dispatch('eth_blockNumber')
  await r.dispatch('eth_getBalance',[contracts[0],'0x2edf'])
  const read=n=>r.dispatch('eth_getBlockByNumber',['0x'+n.toString(16),false],true)
  for(const n of [11999,11937,1999,11936,2000])await read(n)
  await assert.rejects(read(2001))
  assert.deepEqual(seen,['0x2ea0','0x7d0','0x7d1'])
  time+=15000
  await read(11936)
  assert.equal(seen.length,3)
})
test('a backfill never pairs Pocket with PublicNode and respects both request limits',async t=>{
  let time=1000
  t.mock.method(performance,'now',()=>time)
  const peers=[]
  const r=router(async (h,m,[key])=>{
    if(m==='eth_getBalance'){
      if(h==='publicnode')throw Object.assign(Error(),{missingBlock:true})
      return '0x1'
    }
    if(key==='latest')return block(200)
    peers.push(h)
    return block(Number(key))
  })
  await r.dispatch('eth_blockNumber')
  for(let second=0;second<24;second++){
    if(second%15===0)await r.dispatch('eth_getBalance',[contracts[0],'0xc7'])
    for(let i=0;i<5;i++){
      peers.length=0
      await r.dispatch('eth_getBlockByNumber',['0x3c',false],true)
      assert.equal(peers.length,2)
      if(peers.includes('pocket'))assert.ok(!peers.includes('publicnode'))
    }
    assert.equal(r.report().sent['pocket.eth_getBlockByNumber'],Math.min(90,4*(second+1)))
    time+=1000
  }
  time=61000
  await r.dispatch('eth_getBalance',[contracts[0],'0xc7'])
  await r.dispatch('eth_getBlockByNumber',['0x3c',false],true)
  assert.equal(r.report().sent['pocket.eth_getBlockByNumber'],91)
})
test('a lone five-second reply cannot suppress a fresh backup pair',async t=>{
  const ts=1712720000
  t.mock.method(Date,'now',()=>ts*1000)
  for(const mode of ['missing','older','split','same']){
    const header={...block(20),timestamp:'0x'+(ts-5).toString(16)}, seen=[]
    const r=router(async (h,m,[tag])=>{
      seen.push(h)
      assert.equal(tag,'latest')
      if(h==='bloxroute')return header
      if(h!=='hypurr')return block(25)
      if(mode==='missing')return null
      if(mode==='older')return {...header,timestamp:'0x'+(ts-6).toString(16)}
      return mode==='split'?{...header,transactions:['other']}:header
    })
    assert.equal(await r.dispatch('eth_blockNumber'),mode==='same'?'0x14':'0x19')
    assert.equal(seen.length,mode==='same'?2:4)
  }
})
test('the fee reserve only fills missing votes, never a fast or delayed split',async()=>{
  for(const delay of [0,1300]){
    const head=block(100), fee={oldestBlock:'0x29',baseFeePerGas:Array(61).fill('0x1'),reward:Array(60).fill(['0x1'])}
    let setup=true
    const r=router(async (h,m)=>{
      if(m==='eth_getBlockByNumber')return head
      if(['publicnode','purroof'].includes(h))throw Object.assign(Error(),{missingBlock:true})
      if(h==='blockreq')throw Object.assign(Error(),{status:429})
      if(setup)throw Object.assign(Error(),{name:'TimeoutError'})
      if(h!=='sentio')return fee
      if(delay)await new Promise(done=>setTimeout(done,delay))
      return {...fee,reward:Array(60).fill(['0x2'])}
    })
    await r.dispatch('eth_blockNumber')
    await assert.rejects(r.dispatch('eth_feeHistory',['0x3c','0x63',[20]]))
    setup=false
    await assert.rejects(r.dispatch('eth_feeHistory',['0x3c',head.number,[20]]))
    assert.equal(r.report().sent['drpc.eth_feeHistory'],undefined)
  }
})
test('a pending nonce timeout pair can use two untried peers for the same account and tag',async()=>{
  for(const mode of ['agree','split','invalid','refused','missing','rpc-error']){
    const seen=[]
    const r=router(async(h,m,p,timeout)=>{
      seen.push([h,m,...p,timeout])
      if(h==='publicnode'){
        if(mode==='invalid')return '0x03'
        if(mode==='rpc-error')throw Error('not available')
        if(mode==='refused')throw Object.assign(Error(),{status:429})
        throw Object.assign(Error(),{name:'TimeoutError'})
      }
      if(h==='purroof')throw Object.assign(Error(),{name:'AbortError'})
      if(h==='nodeflare'&&mode==='split')return '0x4'
      if(mode==='missing'&&h!=='drpc')throw Object.assign(Error(),{name:'TimeoutError'})
      return '0x3'
    })
    const account=contracts[0]
    const request=r.dispatch('eth_getTransactionCount',[account,'pending'])
    if(mode==='agree'||mode==='refused')assert.equal(await request,'0x3')
    else await assert.rejects(request)
    const voters=seen.map(([h])=>h)
    const base=['publicnode','purroof']
    if(mode!=='invalid'&&mode!=='rpc-error')base.push('drpc','nodeflare')
    if(mode==='missing')base.push('sentio')
    assert.deepEqual(voters,base)
    assert.ok(seen.every(([,m,a,t,ms])=>m==='eth_getTransactionCount'&&a===account&&t==='pending'&&ms===1100))
  }
})
test('a stale latest peer may confirm only the exact fresh height after missing votes',async t=>{
  const ts=1712720000
  let time=ts
  t.mock.method(Date,'now',()=>time*1000)
  for(const mode of ['match','conflict','extra conflict','wrong block','expired','same height','missing']){
    time=ts
    const head=block(20),seen=[]
    const stale={...block(mode==='same height'?20:19),timestamp:'0x'+(ts-6).toString(16)}
    const split={...head,transactions:['different']}
    const r=router(async (h,m,[tag])=>{
      seen.push([h,tag])
      if(tag==='latest')return h==='bloxroute'?head:stale
      if(h==='official')return mode==='conflict'?split:null
      if(h!=='hypurr')return mode==='extra conflict'?split:null
      if(mode==='expired')time+=6
      if(mode==='missing')return null
      return mode==='wrong block'?stale:head
    })
    const read=r.dispatch('eth_blockNumber')
    if(mode==='match')assert.equal(await read,'0x14')
    else await assert.rejects(read)
    const retry=seen.filter(([host,tag])=>host==='hypurr'&&tag!=='latest')
    if(['conflict','extra conflict','same height'].includes(mode))assert.deepEqual(retry,[])
    else {
      assert.deepEqual(retry,[['hypurr',head.number]])
      assert.deepEqual(seen.at(-1),retry[0])
    }
  }
})
