// The canonical chain list for the landing (ophis.fi). Every surface on this
// site that names or counts supported chains derives from this file: the
// homepage chain strip, the FAQ answer, the SoftwareApplication JSON-LD in
// Base.astro, the /supported-chains page, and the sitemap-listed canonical
// pages. scripts/check-chain-count.mjs additionally locks public/llms.txt to
// this list and rejects hardcoded "N EVM chains" literals anywhere in src/,
// so a chain add or remove is an edit here plus llms.txt, nothing else.
//
// The swap app keeps its own runtime chain list
// (apps/frontend/libs/common-const/src/chainInfo.ts SORTED_CHAIN_IDS, plus the
// intent-parser allowlist and slug map). When a chain launches or retires,
// update those first, then this file.

export interface EvmChain {
  /** Full public name, as written in llms.txt and on /supported-chains. */
  name: string
  /** Short display name for the homepage chain strip. */
  shortName: string
  slug: string
  chainId: number
  /** Logo path under public/ (same-origin; CSP img-src is 'self'). */
  logo: string
  /** Ophis-operated sovereign network with its own settlement deployment. */
  sovereign: boolean
}

// Order = homepage chain-strip display order (tests/chains.spec.ts pins it).
export const EVM_CHAINS: EvmChain[] = [
  { name: 'Ethereum', shortName: 'Ethereum', slug: 'ethereum', chainId: 1, logo: '/logos/chain-ethereum.png', sovereign: false },
  { name: 'BNB Smart Chain', shortName: 'BNB', slug: 'bnb', chainId: 56, logo: '/logos/chain-bnb.png', sovereign: false },
  { name: 'Base', shortName: 'Base', slug: 'base', chainId: 8453, logo: '/logos/chain-base.png', sovereign: false },
  { name: 'Arbitrum One', shortName: 'Arbitrum', slug: 'arbitrum', chainId: 42161, logo: '/logos/chain-arbitrum.jpg', sovereign: false },
  { name: 'Polygon', shortName: 'Polygon', slug: 'polygon', chainId: 137, logo: '/logos/chain-polygon.png', sovereign: false },
  { name: 'Avalanche', shortName: 'Avalanche', slug: 'avalanche', chainId: 43114, logo: '/logos/chain-avalanche.png', sovereign: false },
  { name: 'Linea', shortName: 'Linea', slug: 'linea', chainId: 59144, logo: '/logos/chain-linea.jpg', sovereign: false },
  { name: 'Plasma', shortName: 'Plasma', slug: 'plasma', chainId: 9745, logo: '/logos/chain-plasma.svg', sovereign: false },
  { name: 'Ink', shortName: 'Ink', slug: 'ink', chainId: 57073, logo: '/logos/chain-ink.svg', sovereign: false },
  { name: 'Gnosis Chain', shortName: 'Gnosis', slug: 'gnosis', chainId: 100, logo: '/logos/chain-gnosis.png', sovereign: false },
  { name: 'Optimism', shortName: 'Optimism', slug: 'optimism', chainId: 10, logo: '/logos/chain-optimism.png', sovereign: true },
  // -v2 filename: corrected brand art (black feather on #ccff00, per Robinhood
  // Chain team feedback 2026-08-02); /logos/* is cached immutable, so a brand
  // fix must ship under a new filename (see public/_headers).
  { name: 'Robinhood Chain', shortName: 'Robinhood', slug: 'robinhood', chainId: 4663, logo: '/logos/chain-robinhood-v2.svg', sovereign: true },
  { name: 'Arc', shortName: 'Arc', slug: 'arc', chainId: 5042, logo: '/logos/chain-arc-network.svg', sovereign: true },
]

export const EVM_CHAIN_COUNT = EVM_CHAINS.length

export const SOVEREIGN_CHAINS = EVM_CHAINS.filter((c) => c.sovereign)

/** Prose-ready sovereign list ("Optimism, Robinhood Chain, and Arc"),
    formatted from the full array so adding or removing an operated chain
    flows into every page that names them, at any cardinality. */
export const SOVEREIGN_CHAIN_LIST = new Intl.ListFormat('en', {
  style: 'long',
  type: 'conjunction',
}).format(SOVEREIGN_CHAINS.map((c) => c.name))

/** Additional networks available through the standalone app's NEAR source/deposit and destination flows. */
export const NEAR_NETWORKS = ['Solana', 'Bitcoin', 'Monad', 'Hyperliquid', 'X Layer', 'Sui', 'Tron', 'Starknet', 'Zcash'] as const

export const destinationLogos: Record<(typeof NEAR_NETWORKS)[number], string> = {
  Solana: '/logos/solana.svg',
  Bitcoin: '/logos/bitcoin.svg',
  Monad: '/logos/chain-monad.png',
  Hyperliquid: '/logos/chain-hyperliquid.svg',
  'X Layer': '/logos/chain-xlayer.png',
  Sui: '/logos/chain-sui.png',
  Tron: '/logos/chain-tron.svg',
  Starknet: '/logos/chain-starknet.svg',
  Zcash: '/logos/chain-zcash.svg',
}
export const chainMarks = [
  ...EVM_CHAINS.map((c) => ({ name: c.shortName, logo: c.logo })),
  ...NEAR_NETWORKS.map((name) => ({ name, logo: destinationLogos[name] })),
]

export const NEAR_NETWORK_LIST = new Intl.ListFormat('en', {
  style: 'long',
  type: 'conjunction',
}).format(NEAR_NETWORKS)

// Native Solana swaps (swap app, route /#/solana). Solana also stays in
// NEAR_NETWORKS: eligible USDT pairs can also use TENET.
// These are bare strings on purpose: check-chain-count.mjs reads every `name:`
// key in this file as an EVM chain.
// Sources, to update together with this block:
//   - program and fee terms: packages/solana-sdk/src/api.ts (OPHIS_MAINNET_PROGRAM,
//     and checkedQuoteAppData, which refuses a mainnet quote with other terms);
//   - wallets and order flow: cowswap-frontend/src/modules/nativeSolana.
export const SOLANA_SWAP_URL = 'https://swap.ophis.fi/#/swap?network=solana'
export const SOLANA_PROGRAM = 'BJZ5yma22Km3fsfrEEdZVGygdrcwoschb6uUNqQWaQ9h'
/** Venues the Ophis Solana solver prices directly. It can also route through Jupiter. */
export const SOLANA_VENUE_LIST = 'Raydium, Orca, Meteora, Manifest, PumpSwap, Saros and DOOAR'
/** The stablecoins the fee tiers recognize (mainnetStables in the same api.ts). */
export const SOLANA_STABLECOIN_LIST = 'USDC, USDT, PYUSD, USDG and EURC'
/** One wording of the Solana fee schedule for every page that states it. */
export const SOLANA_FEE_ANSWER =
  'For atomic market swaps, Ophis charges a base fee of 0.01% (1 bp) when both tokens are recognized stablecoins such as USDC and USDT, or when you swap SOL against one of them, and 0.05% (5 bp) on every other pair. If the actual swap output exceeds the quote, Ophis charges 50% of the price improvement, capped at 0.20% of the trade when both tokens are recognized stablecoins and 0.99% for all other pairs, including SOL against a stablecoin. Your wallet pays the Ophis fee in SOL, separate from the full buy-token output. The quote shows the estimated and maximum Ophis fee before you sign. Your wallet also pays the Solana network fee. A successful atomic market swap returns temporary storage deposits; a new receiving token account can need a separate SOL deposit that stays in the account until you empty and close it.'
