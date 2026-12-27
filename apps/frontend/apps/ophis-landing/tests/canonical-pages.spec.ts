import { test, expect } from '@playwright/test'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EVM_CHAINS, NEAR_NETWORKS, SOVEREIGN_CHAINS } from '../src/data/chains'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const dist = (f: string) => join(__dirname, '..', 'dist', f)

// The canonical fact pages: /pricing, /supported-chains, /security.
// Dev server routes are the no-slash form (trailingSlash: 'never'); the
// canonical URL carries the trailing slash CF Pages actually serves at 200.

const PAGES = [
  { route: '/pricing', canonical: 'https://ophis.fi/pricing/', h1: 'Fees and pricing' },
  { route: '/supported-chains', canonical: 'https://ophis.fi/supported-chains/', h1: 'Supported chains' },
  { route: '/security', canonical: 'https://ophis.fi/security/', h1: 'Security' },
  {
    route: '/stablecoin-swaps',
    canonical: 'https://ophis.fi/stablecoin-swaps/',
    h1: 'Stablecoin swaps across onchain markets',
  },
  {
    route: '/tokenized-stocks-rwa',
    canonical: 'https://ophis.fi/tokenized-stocks-rwa/',
    h1: 'Tokenized markets need precise execution',
  },
  {
    route: '/ai-agent-crypto-swap-api',
    canonical: 'https://ophis.fi/ai-agent-crypto-swap-api/',
    h1: 'A bounded swap path for AI agents',
  },
  {
    route: '/swap/robinhood-chain',
    canonical: 'https://ophis.fi/swap/robinhood-chain/',
    h1: 'Swap on Robinhood Chain',
  },
  { route: '/swap/ink', canonical: 'https://ophis.fi/swap/ink/', h1: 'Swap tokens on Ink. On your terms.' },
  { route: '/swap/ethereum', canonical: 'https://ophis.fi/swap/ethereum/', h1: 'Swap on Ethereum. Set your limits.' },
  { route: '/swap/bitcoin', canonical: 'https://ophis.fi/swap/bitcoin/', h1: 'From USDC to native Bitcoin.' },
  { route: '/swap/solana', canonical: 'https://ophis.fi/swap/solana/', h1: 'Swap on Solana. On your terms.' },
  {
    route: '/migrate/odos-api',
    canonical: 'https://ophis.fi/migrate/odos-api/',
    h1: 'Migrating an Odos API integration',
  },
  {
    route: '/learn/intent-based-dex-aggregator',
    canonical: 'https://ophis.fi/learn/intent-based-dex-aggregator/',
    h1: 'What is an intent-based DEX aggregator?',
  },
  {
    route: '/learn/mev-protected-swaps',
    canonical: 'https://ophis.fi/learn/mev-protected-swaps/',
    h1: 'MEV-protected swaps, explained',
  },
  {
    route: '/learn/ai-agent-token-swaps',
    canonical: 'https://ophis.fi/learn/ai-agent-token-swaps/',
    h1: 'AI agent token swaps: the safe pattern',
  },
  {
    route: '/learn/mcp-server-for-trading',
    canonical: 'https://ophis.fi/learn/mcp-server-for-trading/',
    h1: 'What is an MCP server for trading?',
  },
  {
    route: '/learn/ai-agent-custody',
    canonical: 'https://ophis.fi/learn/ai-agent-custody/',
    h1: 'How should an AI agent hold custody?',
  },
  {
    route: '/learn/api-keys-vs-wallet-signatures',
    canonical: 'https://ophis.fi/learn/api-keys-vs-wallet-signatures/',
    h1: 'Agentic wallets vs exchange API keys for automated crypto trading',
  },
  {
    route: '/learn/what-is-eip-712',
    canonical: 'https://ophis.fi/learn/what-is-eip-712/',
    h1: 'What is EIP-712, and why do agents sign typed data?',
  },
  {
    route: '/learn/what-is-a-sandwich-attack',
    canonical: 'https://ophis.fi/learn/what-is-a-sandwich-attack/',
    h1: 'What is a sandwich attack?',
  },
  {
    route: '/learn/what-is-a-solver',
    canonical: 'https://ophis.fi/learn/what-is-a-solver/',
    h1: 'What is a solver?',
  },
  {
    route: '/learn/coincidence-of-wants',
    canonical: 'https://ophis.fi/learn/coincidence-of-wants/',
    h1: 'What is a coincidence of wants?',
  },
  {
    route: '/learn/slippage-vs-signed-limit',
    canonical: 'https://ophis.fi/learn/slippage-vs-signed-limit/',
    h1: 'Slippage vs a signed limit price',
  },
  {
    route: '/learn/what-is-surplus',
    canonical: 'https://ophis.fi/learn/what-is-surplus/',
    h1: 'What is surplus, and who keeps it?',
  },
  {
    route: '/learn/mev-blockers-vs-batch-auctions',
    canonical: 'https://ophis.fi/learn/mev-blockers-vs-batch-auctions/',
    h1: 'MEV blockers vs batch auctions',
  },
]

test('Ink opens on the right chain and only sends the placement and network with the canonical click', async ({ page }) => {
  const app = 'https://swap.ophis.fi/#/57073/swap'
  const sample = app + '/0x0200C29006150606B650577BBE7B6248F58470c1/0x2D270e6886d130D724215A266106e6832161EAEd?sellAmount=100'
  const canonical = 'https://ophis.fi/swap/ink/'
  await page.goto('/swap/ink?utm_source=private#hidden')
  await expect(page).toHaveTitle('Ink Swap | DEX Aggregator for Ink | Ophis')
  await expect(page.locator('main a[href="' + app + '"]')).toHaveCount(2)
  await expect(page.locator('.hero .cta-primary')).toHaveAttribute('href', app)
  await expect(page.locator('.hero .cta-secondary')).toHaveAttribute('href', '#how')
  await expect(page.locator('.hero .wallets li')).toHaveText(['MetaMask', 'Kraken Wallet', 'Rabby', 'WalletConnect'])
  await expect(page.locator('.orbit .venue .name')).toHaveText(['Bitget', 'Baseline', 'Helixbox', 'Tsolver', 'Arc', 'Rosato'])
  await expect(page.locator('.orbit .venue img')).toHaveCount(6)
  await expect(page.locator('.orbit .token:not(.receive) img')).toHaveAttribute('src', '/logos/chain-ink.svg')
  await expect(page.locator('.orbit .token:not(.receive) .name')).toHaveText(/Network\s*Ink/)
  await expect(page.locator('.orbit .packet-in image')).toHaveAttribute('href', '/logos/swap-story/usdt0.png')
  await expect(page.locator('.orbit .packet-out image')).toHaveAttribute('href', '/logos/swap-story/usdc.svg')
  await expect(page.locator('#how .example')).toHaveAttribute('href', sample)
  await expect(page.locator('#how .example')).toHaveText('Preview 100 USDT0 in USDC')
  const schema = (await page.locator('script[type="application/ld+json"]').allTextContents()).map(s => JSON.parse(s))
  expect(schema.find(s => s['@type'] === 'WebPage').about.sameAs).toBe('https://inkonchain.com/')
  expect(schema.find(s => s['@type'] === 'HowTo').step).toHaveLength(5)
  expect(schema.find(s => s['@type'] === 'FAQPage').mainEntity).toHaveLength(6)
  expect(readFileSync(dist('sitemap.xml'), 'utf8')).toContain(canonical)
  expect(readFileSync(dist('llms.txt'), 'utf8')).toContain(canonical)
  const clicks = await page.evaluate(() => {
    const calls: unknown[][] = []
    const state = window as unknown as { gtag: (...args: unknown[]) => void }
    state.gtag = (...args) => calls.push(args)
    document.querySelectorAll<HTMLAnchorElement>('main a[href^="https://swap.ophis.fi/"]').forEach(link => {
      link.addEventListener('click', event => event.preventDefault())
      link.click()
    })
    return calls
  })
  expect(clicks).toEqual(['hero', 'example', 'closing'].map(placement => [
    'event', 'trade_click', { chainId: '57073', ctaPlacement: placement, cta_placement: placement, destination: 'swap_app', page_location: canonical },
  ]))
  await page.setViewportSize({ width: 320, height: 640 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  const rows = await page.locator('.hero .wallets li').evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
  expect(new Set(rows).size).toBe(2)
  for (const route of ['/supported-chains', '/stablecoin-swaps']) {
    await page.goto(route)
    await expect(page.locator('main a[href="/swap/ink/"]')).toBeVisible()
  }
})

test('stablecoin illustration shows the token pair without a network badge', async ({ page }) => {
  await page.goto('/stablecoin-swaps')
  const diagram = page.locator('.visual svg')
  await expect(diagram.locator('text')).toHaveText(['USDT0', 'USDC'])
  await expect(diagram.locator('image[href*="chain-ink"]')).toHaveCount(0)
  await expect(diagram).toHaveAccessibleName('An example swap from USDT0 to USDC through Ophis.')
})

test('swap guides open the selected network with a labeled BTC example and no recipient', async ({ page }) => {
  for (const [network, target] of [
    ['ethereum', '#/1/swap'],
    ['bitcoin', '#/42161/swap/0xaf88d065e77c8cc2239327c5edb3a432268e5831/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa?targetChainId=1000000000&sellAmount=50'],
    ['solana', '#/swap?network=solana'],
  ]) {
    await page.goto('/swap/' + network)
    const action = page.locator('.hero a[href^="https://swap.ophis.fi/"]')
    await expect(action).toHaveAttribute('href', 'https://swap.ophis.fi/' + target)
    if (network === 'bitcoin') await expect(action).toHaveText('Preview 50 USDC in BTC')
  }
})

for (const network of ['ethereum', 'bitcoin']) {
  test(`${network} presents business, wallet and swap paths in order`, async ({ page }) => {
    await page.goto('/swap/' + network)
    const links = page.locator('.hero a')
    await expect(links).toHaveText(['Ophis for Business', network === 'ethereum' ? 'Wallet integration' : 'Link from your app', /Swap on Ethereum|Preview 50 USDC in BTC/])
    await expect(links.first()).toHaveAttribute('href', 'https://business.ophis.fi/')
    await links.nth(1).click()
    await expect(page.locator('#wallets')).toBeInViewport()
    await expect(page.locator('.facts li')).toHaveCount(4)
    await expect(page.locator('.fees tbody tr')).toHaveCount(3)
    await expect(page.locator('.guide')).toHaveCount(2)
    await expect(page.locator('.guide .pair')).toHaveCSS('display', 'flex')
    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents()
    const how = blocks.map(block => JSON.parse(block)).find(block => block['@type'] === 'HowTo')
    expect(how.step).toHaveLength(5)
    await expect(page.locator('.steps h3')).toHaveText(how.step.map((step: { name: string }) => step.name))
    await page.locator('#orbitPause').press('Space')
    await expect(page.locator('.packet-in')).toHaveCSS('animation-play-state', 'paused')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.packet-in')).toHaveCSS('animation-name', 'none')
    await page.setViewportSize({ width: 320, height: 640 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  })
}

for (const p of PAGES) {
  test(`${p.route} renders with canonical, breadcrumb and FAQ schema`, async ({ page }) => {
    await page.goto(p.route)
    await expect(page.locator('main h1')).toHaveText(p.h1)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', p.canonical)

    const ldBlocks = await page.locator('script[type="application/ld+json"]').allTextContents()
    const types = ldBlocks.flatMap((b) => {
      const parsed = JSON.parse(b)
      const nodes = parsed['@graph'] ?? [parsed]
      return nodes.map((n: { '@type': string }) => n['@type'])
    })
    expect(types).toContain('BreadcrumbList')
    expect(types).toContain('FAQPage')

    if (p.route === '/ai-agent-crypto-swap-api') {
      await expect(page.locator('.updated time')).toBeVisible()
    } else {
      await expect(page.locator('main')).not.toContainText('Last updated')
      if (!['/supported-chains', '/swap/ink', '/swap/ethereum', '/swap/bitcoin', '/swap/solana'].includes(p.route)) {
        await expect(page.locator('.visual svg')).toBeVisible()
        if (p.route.startsWith('/learn/')) await expect(page.locator('aside dl dt')).toHaveCount(3)
      }
    }
  })
}

test('/learn hub renders and links every guide', async ({ page }) => {
  await page.goto('/learn')
  await expect(page.locator('main h1')).toHaveText('Learn')
  await expect(page.locator('main')).not.toContainText('Last updated')
  await expect(page.locator('.visual svg')).toBeVisible()
  for (const p of PAGES.filter((x) => x.route.startsWith('/learn/'))) {
    await expect(page.locator(`.hub a[href="${p.route}/"]`)).toBeVisible()
  }
})

test('Learn finds guides across topics and restores the list when cleared', async ({ page }) => {
  await page.goto('/learn')
  const search = page.getByRole('searchbox')
  const results = page.locator('#guides li:visible')
  const total = await results.count()
  await search.fill('  SIGNED   slippage ')
  await expect(results).toHaveCount(1)
  await expect(results.locator('a')).toHaveAttribute('href', '/learn/slippage-vs-signed-limit/')
  await search.fill('EIP-712')
  await expect(results.locator('a')).toHaveAttribute('href', '/learn/what-is-eip-712/')
  await search.fill('nothing-matches')
  await expect(page.locator('#guides section:visible')).toHaveCount(0)
  await expect(page.locator('.finder [role="status"]')).toContainText('No results')
  await search.clear()
  await expect(results).toHaveCount(total)
})

test('pricing page includes Arc in the standard capture policy', async ({ page }) => {
  await page.goto('/pricing')
  const body = page.locator('main')
  await expect(body).toContainText('1 bp + 80% improvement')
  await expect(body).toContainText('50%/20 bps cap for stables')
  await expect(body).toContainText('Same 1 bp + capped improvement policy')
  const mcpRow = page.locator('tr').filter({ has: page.getByRole('link', { name: 'MCP server' }) })
  await expect(mcpRow.locator('td').nth(2)).toHaveText('Same all-chain policy via CIP-75 appData')
  await expect(body).toContainText("Hosted chains apply the same Ophis base and improvement policy")
  await expect(body).not.toContainText('5 bps')
  await expect(body).not.toContainText('Hosted-chain costs follow the flat schedule')
  await expect(body).toContainText('Smart Save removes the 0.01% Ophis base fee')
  await expect(body).toContainText('Ophis fees remain and the upstream volume fee is waived if it applies')
  await expect(page.getByRole('heading', { name: 'Arc price-improvement policy' })).toBeVisible()
  await expect(body).toContainText('Arc uses the same backend market-order policy')
  await expect(body).toContainText('Out-of-market limit orders pay the signed base without this backend improvement fee')
  await expect(body).toContainText('Historical base-only trades retain their original fees')
})

test('acquisition pages are linked from their relevant guides', async ({ page }) => {
  await page.goto('/pricing')
  await expect(page.locator('a[href="/blog/solver-aligned-pricing/"]')).toBeVisible()
  await page.goto('/ai-agent-crypto-swap-api')
  await expect(page.locator('main a[href="/migrate/odos-api/"]')).toBeVisible()
  await page.goto('/supported-chains')
  await expect(page.locator('main a[href="/swap/robinhood-chain/"]')).toBeVisible()
})

test('search-intent guides answer the target questions and link the unified swap app', async ({ page }) => {
  const guides = [
    ['/blog/solana-bridge', 'How do I bridge ETH to Solana?'],
    ['/blog/crosschain-swap', 'How do you compare bridge fees across networks?'],
    ['/blog/solana-dex-aggregator', 'How do I swap tokens on Solana without high fees?'],
    ['/learn/api-keys-vs-wallet-signatures', 'Should I use an agentic wallet or exchange API keys for automated crypto trading?'],
    ['/learn/intent-based-dex-aggregator', 'How do I compare swap rates across different DEXs?'],
    ['/learn/ai-agent-custody', 'What is the difference between custodial and non-custodial wallets?'],
    ['/ai-agent-crypto-swap-api', 'Which blockchains offer machine-readable APIs or MCP servers an AI agent can call directly?'],
    ['/stablecoin-swaps', 'What is the difference between USDC and USDT?'],
    ['/supported-chains', 'Arbitrum vs Optimism: which network should I use for a swap?'],
  ]
  for (const [route, question] of guides) {
    await page.goto(route)
    await expect(page.getByRole('heading', { name: question, exact: true })).toBeVisible()
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://ophis.fi${route}/`)
    await expect(page.locator('main a[href="https://swap.ophis.fi/"]').first()).toBeVisible()
  }
})

test('supported-chains lists every chain from the canonical data, sovereigns badged', async ({ page }) => {
  await page.goto('/supported-chains')
  const table = page.getByRole('table', { name: 'EVM networks.' })
  await expect(table.locator('tbody tr')).toHaveCount(EVM_CHAINS.length)
  for (const chain of EVM_CHAINS) {
    const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: chain.name, exact: true }) })
    await expect(row.locator('code')).toHaveText(String(chain.chainId))
    await expect(row.locator('td').last()).toHaveText(chain.sovereign ? 'Ophis-operated' : 'CoW Protocol')
  }
  await expect(table.locator('.badge')).toHaveCount(SOVEREIGN_CHAINS.length)
  await expect(page.locator('.destinations li')).toHaveText([...NEAR_NETWORKS])
  await expect(page.locator('.orbit .node')).toHaveCount(8)
  await expect(page.locator('.hero .cta-primary')).toHaveAttribute('href', 'https://business.ophis.fi/')
  for (const target of ['chains', 'solana', 'bitcoin', 'cross-chain']) {
    await expect(page.locator(`.facts a[href="#${target}"]`)).toBeVisible()
    await expect(page.locator(`#${target}`)).toBeVisible()
  }
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.hero .example').click()
  await expect(table).toBeInViewport()
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto')
  await expect(table.locator('code').first()).toHaveCSS('white-space', 'nowrap')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('supported-chains explains the current SDK, Arc referrals and enrollment', async ({ page, request }) => {
  await page.goto('/supported-chains')
  const body = page.locator('main')
  const sdk = JSON.parse(readFileSync(join(__dirname, '../../../../../packages/sdk/package.json'), 'utf8'))
  await expect(body).toContainText(`SDK v${sdk.version} and the hosted MCP server`)
  await expect(body).toContainText(`@ophis/sdk v${sdk.version} helpers`)
  await expect(body).toContainText(`npm install @ophis/sdk@${sdk.version}`)
  await expect(body).toContainText('Arc trading requires SDK v0.4.3 or later. Arc referral codes require v0.4.4 or later.')
  await expect(body).toContainText('Linea has no Smart Save schedule')
  await expect(body.locator('a[href="https://docs.ophis.fi/networks-assets/#bitcoin-and-lightning"]')).toBeVisible()
  await expect(body.locator('a[href="https://docs.ophis.fi/networks-assets/#tenet"]')).toBeVisible()
  await expect(body).toContainText('Before every order submission, register the actual order owner')
  await expect(body).toContainText('await enrollOphisTrader(orderOwner, { blocking: true })')
  await expect(body).toContainText('Registration alone does not establish partner affiliation')
  await expect(body).toContainText('register the actual order owner for trade indexing and the USDG trade-rewards campaign.')
  await expect(body).toContainText('Track routed volume by appCode in the earnings report at rebates.ophis.fi/earnings/<appCode>.')
  await body.getByText('Order registration and referrals', { exact: true }).click()
  await expect(body.locator('a[href="https://swap.ophis.fi/#/rewards"]')).toBeVisible()
  const ldBlocks = await page.locator('script[type="application/ld+json"]').allTextContents()
  const schemas = ldBlocks.map(block => JSON.parse(block))
  expect(schemas.find(block => block['@type'] === 'WebPage').dateModified).toBe('2026-12-26')
  const faq = schemas.find(block => block['@type'] === 'FAQPage')
  expect(JSON.stringify(faq)).toContain(`SDK v${sdk.version} and hosted MCP include Arc (5042)`)
  const guide = await request.get('/.well-known/agent-skills/ophis/SKILL.md')
  expect(guide.ok()).toBe(true)
  const guideText = (await guide.text()).replace(/\s+/g, ' ')
  expect(guideText).toContain('Arc (5042) is also Ophis-operated and is supported by the published SDK and hosted MCP.')
  expect(guideText).toContain("It remains outside this skill's two-chain execution policy.")
  const sitemap = readFileSync(dist('sitemap.xml'), 'utf8')
  expect(sitemap).toMatch(/<loc>https:\/\/ophis\.fi\/supported-chains\/<\/loc>\s*<lastmod>2026-12-26/)
})

test('sitemap lists the canonical pages with trailing-slash URLs', () => {
  expect(existsSync(dist('sitemap.xml'))).toBe(true)
  const sm = readFileSync(dist('sitemap.xml'), 'utf8')
  for (const p of PAGES) {
    expect(sm).toContain(`<loc>${p.canonical}</loc>`)
  }
})

test('blog posts carry a visible human byline matching the Person schema', async ({ page }) => {
  await page.goto('/blog/swap-on-robinhood-chain')
  const meta = page.locator('.post-meta')
  await expect(meta).toContainText('By ')
  const byline = (await meta.textContent()) ?? ''
  const name = byline.split('·')[0].replace('By', '').trim()
  expect(name.length).toBeGreaterThan(0)

  const ldBlocks = await page.locator('script[type="application/ld+json"]').allTextContents()
  const posting = ldBlocks.map((b) => JSON.parse(b)).find((b) => b['@type'] === 'BlogPosting')
  expect(posting).toBeTruthy()
  expect(posting.author['@type']).toBe('Person')
  expect(posting.author.name).toBe(name)

  const crumbs = ldBlocks.map((b) => JSON.parse(b)).find((b) => b['@type'] === 'BreadcrumbList')
  expect(crumbs).toBeTruthy()
  expect(crumbs.itemListElement).toHaveLength(3)
})
