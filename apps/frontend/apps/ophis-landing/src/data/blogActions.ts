import type { CanonicalPage } from './canonicalPages'
import { SOLANA_SWAP_URL } from './chains'

type Page = CanonicalPage['path'] | '/pricing/#example' | '/pricing/#bridge-costs'
interface BlogAction {
  tag: string
  heading: string
  action: [label: string, href: Page | `https://${string}`]
  guide: [label: string, href: Page]
}

// First match wins. A bridge to Solana and a native Solana swap have different costs.
export const BLOG_ACTIONS: BlogAction[] = [
  {
    tag: 'unichain', heading: 'Where is trading available now?',
    action: ['Check supported networks', '/supported-chains/'],
    guide: ['Ophis security', '/security/'],
  },
  {
    tag: 'bridging', heading: 'Compare the amount you’ll receive after bridge costs',
    action: ['Check a cross-chain quote', 'https://swap.ophis.fi/'],
    guide: ['Bridge fees and gas', '/pricing/#bridge-costs'],
  },
  {
    tag: 'tokenized-stocks', heading: 'Check the issuer and network before a trade',
    action: ['Explore stock tokens', '/tokenized-stocks-rwa/'],
    guide: ['Check supported networks', '/supported-chains/'],
  },
  {
    tag: 'privacy', heading: 'What stays visible in a private swap?',
    action: ['Check what’s visible', 'https://docs.ophis.fi/privacy-pools/#what-remains-visible'],
    guide: ['Ophis security', '/security/'],
  },
  {
    tag: 'fees', heading: 'How much of a better price do you keep?',
    action: ['Estimate Ophis fees', '/pricing/#example'],
    guide: ['How surplus works', '/learn/what-is-surplus/'],
  },
  {
    tag: 'ai-agents', heading: 'Who can sign an agent’s order?',
    action: ['Read the agent docs', 'https://docs.ophis.fi/ai-agents/'],
    guide: ['Wallet custody for agents', '/learn/ai-agent-custody/'],
  },
  {
    tag: 'rewards', heading: 'Are swap rewards still available?',
    action: ['Check rewards', 'https://swap.ophis.fi/#/rewards'],
    guide: ['Review swap costs', '/pricing/'],
  },
  {
    tag: 'solana', heading: 'Check a native Solana swap',
    action: ['Get a Solana quote', SOLANA_SWAP_URL],
    guide: ['Solana fees and settlement', '/swap/solana/'],
  },
  {
    tag: 'robinhood-chain', heading: 'Swap on Robinhood Chain',
    action: ['Get a quote', 'https://swap.ophis.fi/#/4663/swap'],
    guide: ['Robinhood Chain guide', '/swap/robinhood-chain/'],
  },
  {
    tag: 'optimism', heading: 'Compare costs on Optimism',
    action: ['Get an Optimism quote', 'https://swap.ophis.fi/#/10/swap'],
    guide: ['Estimate Ophis fees', '/pricing/#example'],
  },
  {
    tag: 'arc', heading: 'Compare stablecoin swaps on Arc',
    action: ['Get an Arc quote', 'https://swap.ophis.fi/#/5042/swap'],
    guide: ['Stablecoin swap guide', '/stablecoin-swaps/'],
  },
  {
    tag: 'intents', heading: 'What do you sign for a gasless swap?',
    action: ['Check a quote', 'https://swap.ophis.fi/'],
    guide: ['How wallet signatures work', '/learn/what-is-eip-712/'],
  },
  {
    tag: 'cow-protocol', heading: 'Compare fees and settlement',
    action: ['Review swap costs', '/pricing/'],
    guide: ['How orders match', '/learn/coincidence-of-wants/'],
  },
  {
    tag: 'mev', heading: 'How does a batch auction protect a swap?',
    action: ['Check a quote', 'https://swap.ophis.fi/'],
    guide: ['MEV blockers vs. auctions', '/learn/mev-blockers-vs-batch-auctions/'],
  },
]
