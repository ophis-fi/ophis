import type { ComponentChild, JSX } from 'preact'
import { useState } from 'preact/hooks'
import { EVM_CHAINS, NEAR_NETWORKS } from '../data/chains'
import { copyText } from '../lib/copy-text'

const samples = {
  curl: `# Parse a natural-language swap intent
curl -X POST https://swap.ophis.fi/api/intent \\
  -H "Content-Type: application/json" \\
  -d '{
    "text": "swap 100 USDC for ETH on Optimism"
  }'

# Successful response is wrapped in { ok, data }:
# {
#   "ok": true,
#   "data": {
#     "intent": "swap",
#     "entities": [
#       { "type": "amount",    "value": "100",     "raw": "100",     "start": 5,  "end": 8 },
#       { "type": "sellToken", "value": "USDC",    "raw": "USDC",    "start": 9,  "end": 13 },
#       { "type": "buyToken",  "value": "ETH",     "raw": "ETH",     "start": 18, "end": 21 },
#       { "type": "chain",     "value": "optimism","raw": "Optimism","start": 25, "end": 33 }
#     ]
#   }
# }`,
  JavaScript: `import {
  getOphisOrderbookUrl,
  getOphisOrderDomain,
  assertReceiverIsOwner,
} from '@ophis/sdk'

// The correct orderbook host per chain: Optimism is self-hosted,
// not api.cow.fi; the wrong host silently bypasses Ophis.
const orderbook = getOphisOrderbookUrl(/* chainId */ 10)

// The EIP-712 signing domain with the right per-chain verifying
// contract (cow-sdk's default is wrong on the Ophis-operated chains).
const domain = getOphisOrderDomain(10)

// Pin the receiver to the owner before signing; an unpinned
// receiver can send the proceeds to another address.
// When preparing an order, call assertReceiverIsOwner(owner, order.receiver).

// Parse a natural-language swap intent
const res = await fetch('https://swap.ophis.fi/api/intent', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    text: 'swap 100 USDC for ETH on Optimism',
  }),
})
const { ok, data } = await res.json()
if (!ok) throw new Error('intent parse failed')

const { intent, entities } = data
// Build a deep link to the swap UI:
// https://swap.ophis.fi/#/10/swap/USDC/ETH?sellAmount=100
// Map the parsed chain slug to its numeric chain ID (optimism -> 10).`,
  Rust: `// Parse a natural-language swap intent
let body = serde_json::json!({
  "text": "swap 100 USDC for ETH on Optimism"
});
let parsed: serde_json::Value = reqwest::Client::new()
  .post("https://swap.ophis.fi/api/intent")
  .json(&body)
  .send()
  .await?
  .json()
  .await?;

// parsed.ok == true
// parsed.data.intent == "swap"
// parsed.data.entities holds {type, value, raw, start, end} per token/chain/amount.`,
} as const

const tabs = ['Playground', 'curl', 'JavaScript', 'Rust'] as const
const chains = new Map<string,string>([['mainnet','ethereum']])
for (const {name,shortName,slug} of EVM_CHAINS) {
  for (const label of [name,shortName,slug]) chains.set(label.toLowerCase(),slug)
}
for (const name of NEAR_NETWORKS) chains.set(name.toLowerCase(),name.toLowerCase())
const networkNames = [...chains.keys()].sort((a,b) => b.length-a.length)

// This small, local demonstration follows the grammar shown in the playground.
type Entity = { type: string; value: string; start: number }
function parse(text: string): { intent: string; entities: Entity[] } {
  const intent = text.match(/\b(swap|sell|buy|bridge)\b/i)?.[1]?.toLowerCase()
  const entities: Entity[] = []
  const amount = /(?:^|\s)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)\s+([A-Za-z]{2,6})\b/.exec(text)
  if (amount) {
    const value = amount[1].replace(/,/g,'').replace(/^\./,'0.')
    entities.push({type:'amount',value,start:amount.index+amount[0].indexOf(amount[1])},
      {type:'sellToken',value:amount[2].toUpperCase(),start:amount.index+amount[0].length-amount[2].length})
  }
  const buy = /\b(?:for|to|into)\s+([A-Za-z]{2,6})\b/i.exec(text)
  if (buy && buy[1].toLowerCase() !== 'on') entities.push({type:'buyToken',value:buy[1].toUpperCase(),start:buy.index+buy[0].length-buy[1].length})
  const on = /\bon\s+/i.exec(text)
  if (on) {
    const start = on.index+on[0].length
    const tail = text.slice(start).toLowerCase()
    const network = networkNames.find(name => tail.startsWith(name) && !/\w/.test(tail.charAt(name.length)))
    const slug = network && chains.get(network)
    if (slug) entities.push({type:'chain',value:slug,start})
  }
  return {intent:intent ?? 'unknown',entities}
}

function highlight(line: string): ComponentChild {
  if (/^\s*(#|\/\/)/.test(line)) return <span class="c-c">{line}</span>
  return line.split(/("(?:[^"\\]|\\.)*"|\b(?:true|false|\d+|import|from|const|await|let)\b)/g).map((token,i,parts) => {
    if (i%2 === 0) return token
    const style = token.startsWith('"') ? (parts[i+1]?.startsWith(':') ? 'c-k' : 'c-s') : 'c-n'
    return <span class={style}>{token}</span>
  })
}

export default function CodeTabs(): JSX.Element {
  const [active,setActive] = useState<typeof tabs[number]>('Playground')
  const [input,setInput] = useState('swap 100 USDC for ETH on Optimism')
  const data = parse(input)
  const output = active === 'Playground'
    ? '// Response (parsed in your browser, demo)\n'+JSON.stringify({ok:data.intent !== 'unknown' && data.entities.some(e => e.type === 'amount'),data},null,2)
    : samples[active]
  return <div class="play code-frame">
    <div class="top">
      <span class="dots" aria-hidden="true"><i/><i/><i/></span>
      <div role="tablist" aria-label="Code examples">{tabs.map((tab,i) =>
        <button type="button" role="tab" id={`tab-${tab}`} aria-controls="sample-output" tabIndex={active === tab ? 0 : -1}
          aria-selected={active === tab} class={active === tab ? 'tab on active' : 'tab'} onClick={() => setActive(tab)}
          onKeyDown={e => {
            const j = {ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:tabs.length-1}[e.key]
            if (j === undefined) return
            e.preventDefault()
            const next = tabs[(j+tabs.length)%tabs.length]
            setActive(next)
            document.getElementById(`tab-${next}`)?.focus()
          }}>{tab}</button>)}</div>
      <button type="button" class="cp" aria-label="Copy code" onClick={e => copyText(e.currentTarget,output)}>Copy</button>
    </div>
    <label class="pin"><span aria-hidden="true">intent&gt;</span><input aria-label="Example swap intent" value={input} maxLength={300} spellcheck={false} autocomplete="off" onInput={e => setInput(e.currentTarget.value)}/></label>
    <div class="ents">{data.entities.map(e => <span><i>{e.type}</i>{e.value}</span>)}{!data.entities.length && <span>No entity found</span>}</div>
    <pre id="sample-output" class="code-body" role="tabpanel" aria-labelledby={`tab-${active}`} tabIndex={0}><code>{output.split('\n').map((line,i) => <>{i ? '\n' : ''}{highlight(line)}</>)}</code></pre>
  </div>
}
