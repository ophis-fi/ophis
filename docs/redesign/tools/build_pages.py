"""Build the Learn, Integrate, Pricing, Security, Supported chains and use-case pages.

Usage: python tools/build_pages.py [<path-to-ophis-repo>]

Build the Astro landing for this revision first. This tool restyles its rendered HTML.
"""
import html
import re
import shutil
import sys
from pathlib import Path

from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).parent))
import build_content as bc  # noqa: E402  (reuses the page shell and paths)

ROOT = bc.ROOT
LANDING = bc.SRC / 'apps/frontend/apps/ophis-landing'
DIST = LANDING / 'dist'

LEARN = ['intent-based-dex-aggregator', 'mev-protected-swaps', 'what-is-a-sandwich-attack', 'mev-blockers-vs-batch-auctions', 'what-is-a-solver',
         'what-is-surplus', 'coincidence-of-wants', 'slippage-vs-signed-limit', 'what-is-eip-712', 'api-keys-vs-wallet-signatures',
         'ai-agent-token-swaps', 'ai-agent-custody', 'mcp-server-for-trading']
# Landing route and corresponding file under ROOT.
PAGES = {f'/learn/{s}/': f'learn/{s}.html' for s in LEARN}
PAGES.update({
    '/ai-agent-crypto-swap-api/': 'integrate.html',
    '/pricing/': 'pricing.html',
    '/security/': 'security.html',
    '/supported-chains/': 'supported-chains.html',
    '/stablecoin-swaps/': 'stablecoin-swaps.html',
    '/tokenized-stocks-rwa/': 'tokenized-stocks-rwa.html',
    '/swap/robinhood-chain/': 'swap-robinhood-chain.html',
    '/migrate/odos-api/': 'migrate-odos-api.html',
})
NAV_KEY = {'integrate.html': 'integrate'}

CHAIN_LOGOS = {'Arbitrum One': 'chain-arbitrum.jpg', 'Arc': 'chain-arc-network.svg', 'Avalanche': 'chain-avalanche.png', 'Base': 'chain-base.png',
               'BNB Smart Chain': 'chain-bnb.png', 'Ethereum': 'chain-ethereum.png', 'Gnosis Chain': 'chain-gnosis.png', 'Ink': 'chain-ink.svg',
               'Linea': 'chain-linea.jpg', 'Optimism': 'chain-optimism.png', 'Plasma': 'chain-plasma.svg', 'Polygon': 'chain-polygon.png',
               'Robinhood Chain': 'chain-robinhood-v2.svg', 'Solana': 'solana.svg', 'Bitcoin': 'bitcoin.svg', 'Monad': 'chain-monad.png',
               'Hyperliquid': 'chain-hyperliquid.svg', 'X Layer': 'chain-xlayer.png', 'Sui': 'chain-sui.png', 'Tron': 'chain-tron.svg',
               'Starknet': 'chain-starknet.svg', 'Zcash': 'chain-zcash.svg'}


def rel(from_file, to_file):
    up = '../' * from_file.count('/')
    return up + to_file


def rewrite_href(href, out):
    up = '../' * out.count('/')
    if re.match(r'https?://docs\.ophis\.fi', href):
        m = re.match(r'https?://docs\.ophis\.fi/?([\w-]*)/?(#.*)?$', href)
        if m and m.group(1) and not (ROOT / 'docs' / f'{m.group(1)}.html').exists():
            return href
        return f'{up}docs/{(m.group(1) + ".html") if m and m.group(1) else ""}{(m.group(2) or "") if m else ""}'
    m = re.match(r'(?:https?://(?:www\.)?ophis\.fi)?(/[^#?]*)?(#.*)?$', href)
    if not m or href.startswith('mailto:') or (href.startswith('http') and not re.match(r'https?://(www\.)?ophis\.fi', href)):
        return href
    path, frag = m.group(1) or '', m.group(2) or ''
    if path in ('', '/'):
        return f'{up}index.html{frag}'
    if path in PAGES:
        return rel(out, PAGES[path]) + frag
    if path == '/learn/':
        return rel(out, 'learn/index.html') + frag
    b = re.match(r'/blog/([\w-]*)/?$', path)
    if b:
        return f'{up}blog/{(b.group(1) + ".html") if b.group(1) else ""}{frag}'
    return 'https://ophis.fi' + path + frag


FILLER = re.compile(r'\s?\bsimply\b')


def unfill(s):
    return FILLER.sub('', s)


def tidy_text(node):
    """House rules of the redesign: no arrows in links or CTAs, no "simply" filler."""
    for a in node.find_all('a'):
        for t in a.find_all(string=True):
            if re.search(r'\s*[→↗›]\s*$', t):
                t.replace_with(re.sub(r'\s*[→↗›]\s*$', '', t))
    for t in node.find_all(string=FILLER):
        t.replace_with(unfill(t))


def clean(node, out):
    for t in node.find_all(['script', 'style', 'noscript']):
        t.decompose()
    for t in node.find_all(True):
        for a in list(t.attrs):
            if a.startswith(('data-astro', 'on')) or a == 'style':
                del t.attrs[a]
        if t.name == 'a' and t.get('href'):
            t['href'] = rewrite_href(t['href'], out)
            t.attrs.pop('target', None)
        if t.name == 'img' and t.get('src', '').startswith('/'):
            src = t['src'].lstrip('/')
            public = (LANDING / 'public').resolve()
            local = (public / src).resolve()
            dest = (ROOT / src).resolve()
            if not local.is_relative_to(public) or not dest.is_relative_to(ROOT):
                raise ValueError(f'Image outside the asset directories: {src}')
            if local.exists() and not dest.exists():
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(local, dest)
            t['src'] = '../' * out.count('/') + src
            t.attrs.pop('loading', None)
        if t.name == 'span' and 'badge' in (t.get('class') or []):
            t['class'] = ['flag']
    return node


def add_chain_logos(soup, out):
    up = '../' * out.count('/')
    for tr in soup.select('table tbody tr'):
        td = tr.find(['th', 'td'])
        name = td.get_text(' ', strip=True).split(',')[0]
        if name in CHAIN_LOGOS:
            img = soup.new_tag('img', src=f'{up}logos/{CHAIN_LOGOS[name]}', alt='', width='22', height='22')
            img['class'] = ['cl']
            td.insert(0, img)
            td['class'] = ['chain']


def extract(path, out):
    source = DIST / path.strip('/') / 'index.html'
    if not source.is_file():
        raise SystemExit(f'Missing {source}. Build @ophis/landing before regenerating these pages.')
    soup = BeautifulSoup(source.read_text(encoding='utf-8'), 'html.parser')
    art = soup.select_one('main article') or soup.select_one('main')
    h1 = art.select_one('h1').get_text(' ', strip=True)
    lede = art.select_one('.lede')
    lede = unfill(lede.get_text(' ', strip=True)) if lede else ''
    upd = art.select_one('.updated')
    upd = upd.get_text(' ', strip=True) if upd else ''
    prose = art.select_one('.prose')
    clean(prose, out)
    tidy_text(prose)
    add_chain_logos(prose, out)
    for t in prose.find_all('table'):
        t.wrap(soup.new_tag('div', attrs={'class': 'tw'}))
    for h in prose.find_all('h2'):
        if not h.get('id'):
            h['id'] = re.sub(r'[^a-z0-9]+', '-', h.get_text().lower()).strip('-')[:60]
    if out == 'pricing.html':
        # The landing at the proposal base still describes the older fee payment method.
        old = 'Fees are taken in the token you receive and shown in the quote.'
        for text in prose.find_all(string=re.compile(re.escape(old))):
            text.replace_with(text.replace(old, 'On a wallet-paid swap, your wallet pays the Ophis fee in SOL and receives the full buy-token output. The quote shows the estimated and maximum Ophis fee before you sign.'))
    desc = soup.find('meta', attrs={'name': 'description'})
    return h1, lede, upd, prose, (unfill(desc['content']) if desc else lede)


def page(path, out, crumbs):
    h1, lede, upd, prose, desc = extract(path, out)
    up = '../' * out.count('/')
    toc = ''.join(f'<a href="#{h["id"]}">{html.escape(h.get_text(" ", strip=True))}</a>' for h in prose.find_all('h2'))
    crumb = ''.join(f'<a href="{h}">{html.escape(t)}</a><span>/</span>' for t, h in crumbs)
    body = f'''<div class="cpage">
  <article class="prose">
    <nav class="crumbs">{crumb}<span aria-current="page">{html.escape(h1)}</span></nav>
    <h1>{html.escape(h1)}</h1>
    {f'<p class="lede">{html.escape(lede)}</p>' if lede else ''}
    {f'<p class="upd">{html.escape(upd)}</p>' if upd else ''}
    {''.join(str(c) for c in prose.contents)}
    <p class="edit"><a href="https://ophis.fi{path}">View the current page on ophis.fi</a></p>
  </article>
  <aside class="toc">{f"<p>On this page</p>{toc}" if len(prose.find_all('h2')) > 2 else ""}</aside>
</div>
<script src="{up}content.js"></script>'''
    target = ROOT / out
    target.parent.mkdir(parents=True, exist_ok=True)
    key = NAV_KEY.get(out, 'learn' if out.startswith('learn/') else 'page')
    target.write_text(bc.shell(f'{h1} · Ophis', desc, body, up, key), encoding='utf-8')
    return h1, lede


def main():
    learn_rows = []
    for s in LEARN:
        out = f'learn/{s}.html'
        h1, lede = page(f'/learn/{s}/', out, [('Home', '../index.html'), ('Learn', 'index.html')])
        learn_rows.append((s, h1, lede))
    for path, out in PAGES.items():
        if not path.startswith('/learn/'):
            page(path, out, [('Home', '../' * out.count('/') + 'index.html')])
    rows = ''.join(f'<a class="row" href="{s}.html"><span class="t"><b>{html.escape(t)}</b><span>{html.escape(l)}</span></span></a>' for s, t, l in learn_rows)
    body = f'''<main class="blog">
  <div class="bhead"><h1>Learn</h1><p>How intent-based trading works, from signed limits to solver auctions, explained without the jargon.</p></div>
  <div class="rows learn">{rows}</div>
</main>
<script src="../content.js"></script>'''
    (ROOT / 'learn/index.html').write_text(bc.shell('Learn · Ophis', 'How intent-based trading works on Ophis.', body, '../', 'learn'), encoding='utf-8')
    print(f'learn pages: {len(learn_rows)}, other pages: {len(PAGES) - len(learn_rows)}')


if __name__ == '__main__':
    main()
