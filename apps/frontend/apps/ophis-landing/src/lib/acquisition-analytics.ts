type Gtag = (command: 'event', name: string, params: Record<string, string>) => void

type Acquisition = { event: 'trade_click' | 'integration_click' | 'guide_click'; destination: string }

const INTEGRATION_DOC_PATHS = new Set([
  '/agent-wallet-policies',
  '/ai-agents',
  '/intent-api',
  '/migrating-from-odos',
  '/partners',
])

function normalizedPath(url: URL): string {
  return url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname
}

function classifyAcquisition(url: URL, article: boolean): Acquisition | undefined {
  if (
    url.hostname === 'swap.ophis.fi' &&
    url.pathname === '/' &&
    (!url.hash || /^#\/(?:\d+\/)?(?:swap|limit|advanced|solana)(?:[/?]|$)/.test(url.hash))
  ) {
    return { event: 'trade_click', destination: 'swap_app' }
  }

  const path = normalizedPath(url)
  if (article && url.origin === location.origin) {
    return { event: 'guide_click', destination: path === '/pricing' ? 'pricing' : 'guide' }
  }
  if (url.origin === 'https://yiield.xyz' && path === '/earn/usdc/ink') {
    return { event: 'guide_click', destination: 'yiield_ink' }
  }
  if (url.hostname === 'docs.ophis.fi' && INTEGRATION_DOC_PATHS.has(path)) {
    return { event: 'integration_click', destination: 'docs' }
  }
  if (url.hostname === 'mcp.ophis.fi' && path === '/mcp') {
    return { event: 'integration_click', destination: 'mcp' }
  }
  if (url.hostname === 'business.ophis.fi' && path === '/') {
    return { event: 'integration_click', destination: 'business' }
  }
  if (url.hostname === 'github.com' && path === '/ophis-fi/ophis/tree/main/packages/sdk') {
    return { event: 'integration_click', destination: 'github' }
  }
}

function swapPlacement(link: HTMLAnchorElement): string {
  if (link.matches('.example')) return 'example'
  if (link.closest('.hero')) return 'hero'
  if (link.closest('#how')) return 'steps'
  if (link.closest('.final')) return 'closing'
  return 'other'
}

document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return

  const link = event.target.closest<HTMLAnchorElement>('a[href]')
  if (!link) return

  const url = new URL(link.href, location.href)
  const article = Boolean(link.closest('.post-cta'))
  const acquisition = classifyAcquisition(url, article)
  if (!acquisition) return

  const gtag = (window as unknown as { gtag?: Gtag }).gtag
  try {
    const canonical = new URL(document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href || 'https://ophis.fi/')
    const inkTrade = acquisition.event === 'trade_click' && /^#\/57073\/swap(?:[/?]|$)/.test(url.hash)
    const ctaPlacement = inkTrade ? swapPlacement(link) : article ? 'article' : undefined
    gtag?.('event', acquisition.event, {
      // Keep the registered GA4 dimension as an alias at the provider boundary.
      ...(inkTrade && { chainId: '57073' }),
      ...(ctaPlacement && { ctaPlacement, cta_placement: ctaPlacement }),
      destination: acquisition.destination,
      // Attribute guide CTAs to their canonical page without leaking query/hash
      // values. Keep campaign attribution on the session, not internal links.
      page_location: canonical.origin === 'https://ophis.fi' ? canonical.origin + canonical.pathname : 'https://ophis.fi/',
    })
  } catch {
    // Analytics is best-effort and must never interrupt navigation.
  }
})
