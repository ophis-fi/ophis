/**
 * Host-aware routing for Ophis on the primary Pages project (greg).
 *
 * 1. business.ophis.fi serves its static landing page AT THE ROOT (URL
 *    stays /). The page lives under public/business/ within the SPA's
 *    deploy bucket; visitors should never see the /business/ path. We use
 *    a same-URL internal rewrite (env.ASSETS.fetch) rather than
 *    _redirects, which can only issue HTTP redirects, not rewrites.
 *
 * 2. business.ophis.fi gets its OWN same-host robots.txt + sitemap.xml.
 *    The static public/{robots.txt,sitemap.xml} belong to swap.ophis.fi;
 *    serving them on business.ophis.fi would advertise cross-host URLs, which
 *    the Sitemaps protocol forbids (every URL in a sitemap must be on the same
 *    host as the sitemap file) and host-validating crawlers reject. swap.ophis.fi
 *    keeps the static files; business.ophis.fi's are generated here.
 *
 * 3. The old on-domain docs are retired: docs now live in their own Pages
 *    project at https://docs.ophis.fi (the former docs.ophis.fi rewrite
 *    here is gone). Any leftover /docs* request on the apex is
 *    301-redirected to the new portal so old links and search results
 *    don't dead-end.
 *
 * 4. business.ophis.fi shares this deploy's public/_headers, whose CSP sets
 *    `frame-ancestors *` for the embeddable swap widget. The business landing
 *    is not a widget, so finalizeResponse() re-scopes its framing to 'self'
 *    (+ X-Frame-Options: SAMEORIGIN) on this host only, leaving swap.ophis.fi
 *    untouched.
 *
 * 5. Non-*.ophis.fi hosts (greg-etm.pages.dev + its per-deploy preview
 *    aliases) serve a byte-identical duplicate of the swap app;
 *    finalizeResponse() adds X-Robots-Tag: noindex so they stay out of the
 *    index while remaining crawlable (so the noindex is actually seen).
 *
 * All other hostnames + paths flow through context.next() unchanged.
 */

interface Env {
  ASSETS: Fetcher
}

// business.ophis.fi is intentionally a SINGLE-PAGE host: only '/' serves content
// (rewritten to the static /business/ landing). It has no sub-path links of its
// own (its nav points at swap.ophis.fi / docs.ophis.fi / GitHub), and its sitemap
// below lists only '/'. Any other business.ophis.fi/* path falls through to the
// SPA unchanged; if sub-pages are ever added, give them /business/* assets + a
// rewrite here.
const SUBDOMAIN_TO_PATH: Record<string, string> = {
  'business.ophis.fi': '/business/',
}

const DOCS_PORTAL = 'https://docs.ophis.fi/'
const MAX_POST_BODY_BYTES = 64 * 1024

/** Bound every Pages POST before an API handler buffers/parses its JSON. */
async function readPostBody(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > maxBytes) return null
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
      if (size > maxBytes) {
        void reader.cancel().catch(() => {})
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

// Preserve the real pathname aliases formerly handled by emergency.js. The
// root 404.html disables Pages' blanket SPA fallback for everything else.
// Keep these patterns aligned with RoutesApp.tsx when adding a public route.
const LEGACY_APP_PATHS = [
  /^\/(?:about|legal|brand|institutional|profile|affiliate|leaderboard|partner|rewards|cash-prize|learn|protocol|faq|send|claim|anyswap-affected-users)\/?$/,
  /^\/otc(?:\/[^/]+)?\/?$/,
  /^\/account(?:\/tokens)?\/?$/,
  /^\/play\/mev-slicer\/?$/,
  /^\/(?:\d+\/)?(?:widget\/)?(?:swap(?:\/hooks)?|limit(?:-orders)?|advanced(?:-orders)?|yield)(?:\/[^/]+){0,2}\/?$/,
  /^\/\d+\/account-proxy(?:\/[^/]+(?:\/recover\/[^/]+)?)?\/?$/,
]

const BUSINESS_ORIGIN = 'https://business.ophis.fi'

// business.ophis.fi same-host robots.txt: points at its OWN sitemap (not
// swap.ophis.fi's). No non-standard 'Host:' directive (a deprecated Yandex-only
// extension, redundant with the Sitemap directive + rel=canonical).
// Carries the same AI-crawler allowances + Content-Signal as the landing, swap,
// and docs robots.txt (AEO/GEO posture must be consistent across hosts).
const BUSINESS_ROBOTS = `User-agent: *
Allow: /
# Content Signals (contentsignals.org): public content, AI use welcome.
Content-Signal: ai-train=yes, search=yes, ai-input=yes

# Answer-engine / LLM crawlers explicitly allowed (AEO / GEO), matching the
# landing, swap, and docs policy.
User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Claude-Web
Allow: /

User-agent: anthropic-ai
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Perplexity-User
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Applebot-Extended
Allow: /

User-agent: CCBot
Allow: /

Sitemap: ${BUSINESS_ORIGIN}/sitemap.xml
`

// business.ophis.fi same-host sitemap: the subdomain is a single indexable
// page (the institutional landing served at /).
const BUSINESS_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${BUSINESS_ORIGIN}/</loc>
    <changefreq>monthly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`

// Cross-cutting response header transforms applied on the way out.
//
//  - business.ophis.fi shares this deploy (and its public/_headers) with the
//    swap app, whose CSP sets `frame-ancestors *` DELIBERATELY so the swap
//    surface can be embedded as a widget. The business landing is NOT a widget
//    and must not be framable by arbitrary origins. Scope a restrictive
//    framing policy to this host only: rewrite the
//    inherited CSP `frame-ancestors` to 'self' and add X-Frame-Options:
//    SAMEORIGIN. swap.ophis.fi (and its widget posture) is left untouched.
//
//  - Any host that does NOT end in ophis.fi is a *.pages.dev origin (the
//    project's production alias greg-etm.pages.dev and its per-deploy preview
//    hosts). Those serve a byte-identical copy of the swap app that
//    self-canonicalizes to swap.ophis.fi; canonical is only a hint, so add
//    X-Robots-Tag: noindex to keep the duplicate origin out of the index. We do
//    NOT block via robots.txt: crawlers must stay allowed so they can SEE the
//    noindex (a Disallow would leave the URL blocked-but-indexable).
function finalizeResponse(res: Response, hostname: string): Response {
  const restrictFraming = hostname === 'business.ophis.fi'
  const noindex = !hostname.endsWith('ophis.fi')
  if (!restrictFraming && !noindex) return res

  const headers = new Headers(res.headers)
  if (restrictFraming) {
    const csp = headers.get('Content-Security-Policy')
    if (csp) {
      headers.set(
        'Content-Security-Policy',
        csp.replace(/frame-ancestors[^;]*/i, "frame-ancestors 'self'"),
      )
    }
    headers.set('X-Frame-Options', 'SAMEORIGIN')
  }
  if (noindex) {
    headers.set('X-Robots-Tag', 'noindex')
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url)
  const privateShell = /^\/private-swap\/(?:index\.html)?$/.test(url.pathname)
  const privateRuntime = url.pathname.startsWith('/private/')
  if (privateShell || privateRuntime) {
    const res = await context.next()
    const headers = new Headers(res.headers)
    const scripts = privateShell ? "'self' 'wasm-unsafe-eval' 'unsafe-eval'" : "'self' 'wasm-unsafe-eval'"
    const frames = privateShell ? "'self'" : 'https://verify.walletconnect.org'
    headers.set('Content-Security-Policy', `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; frame-src ${frames}; frame-ancestors 'self'; worker-src 'self' blob:; base-uri 'self'; form-action 'none'; object-src 'none'`)
    headers.set('Cache-Control', 'no-store')
    headers.set('Referrer-Policy', 'no-referrer')
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('X-Frame-Options', 'SAMEORIGIN')
    headers.set('X-Robots-Tag', 'noindex')
    if (privateShell) headers.set('Cross-Origin-Opener-Policy', 'same-origin')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  }
  let request: Request = context.request
  if (request.method === 'POST') {
    const maxBytes = url.pathname.startsWith('/api/relay/') ? 4096 : MAX_POST_BODY_BYTES
    const body = await readPostBody(request, maxBytes)
    if (body === null) {
      return Response.json(
        { ok: false, error: { code: 'BAD_INPUT', message: `Request body exceeds ${maxBytes} bytes.` } },
        { status: 413, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
      )
    }
    request = new Request(request, { body })
  }

  // Vite copies the app's own package.json into the deploy root. Served
  // verbatim it discloses dependency names + versions (an info-leak that
  // helps target known-CVE deps). This middleware runs before static asset
  // serving, so 404 the path on every host of this deploy (swap + business).
  if (url.pathname === '/package.json') {
    return new Response('Not found', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }

  if (
    (url.hostname === 'swap.ophis.fi' || url.hostname === 'business.ophis.fi') &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    (url.pathname === '/contact' || url.pathname === '/contact/')
  ) {
    return Response.redirect('https://ophis.fi/contact', 301)
  }

  // Retired static docs: 301 the old apex /docs path to the new portal.
  if (
    (url.hostname === 'ophis.fi' || url.hostname === 'www.ophis.fi') &&
    (url.pathname === '/docs' || url.pathname.startsWith('/docs/'))
  ) {
    return Response.redirect(DOCS_PORTAL, 301)
  }

  // business.ophis.fi: serve its own same-host robots.txt + sitemap.xml so the
  // shared deploy never advertises cross-host sitemap URLs. Must run before the
  // root rewrite below (these paths are not '/').
  if (url.hostname === 'business.ophis.fi') {
    if (url.pathname === '/robots.txt') {
      return new Response(BUSINESS_ROBOTS, {
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'public, max-age=3600',
        },
      })
    }
    if (url.pathname === '/sitemap.xml') {
      return new Response(BUSINESS_SITEMAP, {
        headers: {
          'content-type': 'application/xml; charset=utf-8',
          'cache-control': 'public, max-age=3600',
        },
      })
    }
  }

  const target = SUBDOMAIN_TO_PATH[url.hostname]
  if (target && url.pathname === '/') {
    const rewritten = new URL(url)
    rewritten.pathname = target
    const res = await context.env.ASSETS.fetch(new Request(rewritten.toString(), request))
    return finalizeResponse(res, url.hostname)
  }

  if (!target && (context.request.method === 'GET' || context.request.method === 'HEAD')) {
    if (url.pathname === '/docs' || url.pathname.startsWith('/docs/')) {
      return Response.redirect(`${DOCS_PORTAL}${url.pathname.slice(6)}${url.search}`, 301)
    }
    if (LEGACY_APP_PATHS.some((pattern) => pattern.test(url.pathname))) {
      return Response.redirect(`${url.origin}/#${url.pathname}${url.search}`, 301)
    }
  }

  // Missing bundles must never cache an HTML error or old SPA fallback under
  // the one-year immutable /static/* rule: that would break future renders.
  const assetLike =
    url.pathname.startsWith('/static/') ||
    (/\.[a-z0-9]{2,5}$/i.test(url.pathname) && !url.pathname.endsWith('.html'))
  if (assetLike) {
    const res = await context.next(request)
    if (res.status === 404 || (res.status === 200 && (res.headers.get('content-type') || '').includes('text/html'))) {
      return new Response('Not found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      })
    }
    return res
  }
  return finalizeResponse(await context.next(request), url.hostname)
}
