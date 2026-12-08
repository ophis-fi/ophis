"""Build the docs and blog pages of the Ophis redesign from the ophis-fi/ophis repo.

Usage: python tools/build_content.py [<path-to-ophis-repo>]

Reads apps/docs-ophis (Docusaurus) and apps/frontend/apps/ophis-landing/src/content/blog
(Astro), and writes site/docs/*.html, site/blog/*.html, the blog covers and site/code.css.
Without an argument, the repo is the one this folder sits in (docs/redesign/tools).
"""
import datetime as dt
import html
import math
import re
import shutil
import sys
from pathlib import Path

import markdown
import yaml
from pygments.formatters import HtmlFormatter

ROOT = Path(__file__).resolve().parent.parent / 'site'
# Inside the Ophis monorepo (docs/redesign/tools) the repo root is found on its own.
SRC = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT.parents[2]
DOCS_SRC = SRC / 'apps/docs-ophis/docs'
BLOG_SRC = SRC / 'apps/frontend/apps/ophis-landing/src/content/blog'

SIDEBAR = [
    (None, ['intro']),
    ('Overview', ['getting-started', 'privacy-pools', 'cli', 'networks-assets', 'architecture', 'fees', 'trade-rewards', 'comparison']),
    ('Build with Ophis', ['intent-api', 'ai-agents', 'agent-swap-comparison', 'agent-wallet-policies', 'vault-managers', 'widget', 'partners', 'migrating-from-odos']),
    ('Trust', ['audits', 'status', 'faq']),
]

MD_EXT = ['tables', 'toc', 'attr_list', 'md_in_html', 'def_list', 'pymdownx.superfences', 'pymdownx.highlight', 'pymdownx.tilde', 'sane_lists']
MD_CFG = {'toc': {'permalink': False, 'toc_depth': '2-3'}, 'pymdownx.highlight': {'use_pygments': True, 'css_class': 'highlight', 'guess_lang': False}}


# ---------------------------------------------------------------- helpers
def split_front(text):
    if text.startswith('---'):
        _, fm, body = text.split('---', 2)
        return yaml.safe_load(fm) or {}, body
    return {}, text


def outside_fences(text, fn):
    """Apply fn only to the parts of text that are not fenced code."""
    parts = re.split(r'(^[ \t]*```.*?^[ \t]*```[ \t]*$)', text, flags=re.M | re.S)
    return ''.join(p if i % 2 else fn(p) for i, p in enumerate(parts))


def inline_md(s):
    s = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', s)
    s = html.escape(s, quote=False)
    s = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', s)
    s = re.sub(r'`([^`]+)`', r'<code>\1</code>', s)
    return s


def mdx_to_md(text, link_fn):
    def fix(seg):
        seg = re.sub(r'^import [^\n]*?from [^\n]+\n', '', seg, flags=re.M)
        seg = re.sub(r'^import \{.*?\} from [^\n]+\n', '', seg, flags=re.M | re.S)
        seg = re.sub(r'^export const .*?^[}\]];?\s*$', '', seg, flags=re.M | re.S)
        seg = re.sub(r'<Head>.*?</Head>', '', seg, flags=re.S)
        seg = seg.replace('<Steps>', '<div class="steps" markdown="1">').replace('</Steps>', '</div>')
        seg = seg.replace('<Cards>', '<div class="lks">').replace('</Cards>', '</div>')

        def card(m):
            attrs = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1)))
            title, body = html.escape(attrs.get('title', '')), inline_md(m.group(2).strip())
            href = attrs.get('href')
            if href:
                return f'<a class="lk" href="{html.escape(link_fn(href))}"><b>{title}</b><span>{body}</span></a>'
            return f'<div class="lk"><b>{title}</b><span>{body}</span></div>'
        seg = re.sub(r'<Card\b([^>]*)>(.*?)</Card>', card, seg, flags=re.S)

        def admon(m):
            kind, title = m.group(1) or 'note', (m.group(2) or '').strip()
            label = title or {'tip': 'Tip', 'warning': 'Warning', 'info': 'Note', 'danger': 'Warning', 'caution': 'Warning'}.get(kind, 'Note')
            return f'<div class="note {kind}" markdown="1">\n<p class="nt">{html.escape(label)}</p>\n\n{m.group(3).strip()}\n\n</div>'
        seg = re.sub(r'^:::(\w+)?[ \t]*(.*?)\n(.*?)^:::[ \t]*$', admon, seg, flags=re.M | re.S)
        seg = seg.replace('<details>', '<details markdown="1">')
        return seg
    return outside_fences(text, fix)


def render(md_text):
    md = markdown.Markdown(extensions=MD_EXT, extension_configs=MD_CFG)
    out = md.convert(md_text).replace('<table>', '<div class="tw"><table>').replace('</table>', '</table></div>')
    return out, md.toc_tokens


def fmt_date(d):
    if isinstance(d, str):
        d = dt.date.fromisoformat(d[:10])
    if isinstance(d, dt.datetime):
        d = d.date()
    return d, d.strftime('%b %d, %Y').replace(' 0', ' ')


def reading_time(text):
    return max(1, math.ceil(len(re.findall(r'\w+', text)) / 220))


# ---------------------------------------------------------------- page shell
MARK = '<img src="{up}ophis-mark.svg" alt="" width="24" height="24">'


def shell(title, desc, body, up, active, extra_head=''):
    nav = [('Markets', f'{up}index.html#markets', ''), ('Docs', f'{up}docs/', 'docs'), ('Integrate', f'{up}integrate.html', 'integrate'), ('Learn', f'{up}learn/', 'learn'), ('Blog', f'{up}blog/', 'blog')]
    links = ''.join(f'<a href="{h}"{" class=on" if k == active else ""}>{t}</a>' for t, h, k in nav)
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex,nofollow">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<meta name="description" content="{html.escape(desc or '')}">
<link rel="icon" href="{up}ophis-mark.svg">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{up}content.css">
{extra_head}
</head>
<body class="pg-{active}">
<header class="top">
  <div class="in">
    <a class="brand" href="{up}index.html">{MARK.format(up=up)}Ophis</a>
    <nav class="links">{links}</nav>
    <a class="btn" href="{up}app.html">Trade</a>
  </div>
</header>
{body}
<footer class="foot"><div class="in"><span>© Ophis 2026</span><span><a href="{up}docs/">Docs</a><a href="{up}learn/">Learn</a><a href="{up}blog/">Blog</a><a href="{up}pricing.html">Pricing</a><a href="{up}security.html">Security</a><a href="{up}supported-chains.html">Chains</a><a href="https://github.com/ophis-fi/ophis">GitHub</a></span></div></footer>
</body>
</html>
'''


# ---------------------------------------------------------------- docs
def build_docs():
    out = ROOT / 'docs'
    if out.exists():
        shutil.rmtree(out)
    out.mkdir()
    pages = {}
    for f in DOCS_SRC.iterdir():
        fm, body = split_front(f.read_text(encoding='utf-8'))
        pages[fm.get('id', f.stem)] = (fm, body)

    def file_of(pid):
        return 'index.html' if pid == 'intro' else f'{pid}.html'

    def link_fn(href):
        if href.startswith(('http://', 'https://', 'mailto:', '#')):
            m = re.match(r'https?://docs\.ophis\.fi/?([^#?]*)(#.*)?$', href)
            if m:
                return link_fn('/' + m.group(1) + (m.group(2) or ''))
            return href
        path, _, frag = href.partition('#')
        pid = path.strip('/').split('/')[-1] or 'intro'
        pid = pid.removesuffix('.md').removesuffix('.mdx')
        return (file_of(pid) if pid in pages else href) + (f'#{frag}' if frag else '')

    order = [p for _, ids in SIDEBAR for p in ids if p in pages]
    label = {p: (pages[p][0].get('sidebar_label') or pages[p][0].get('title') or p) for p in pages}

    def sidebar(cur):
        h = ''
        for grp, ids in SIDEBAR:
            items = ''.join(f'<a href="{file_of(p)}" data-t="{html.escape(label[p].lower())}"{" class=on aria-current=page" if p == cur else ""}>{html.escape(label[p])}</a>' for p in ids if p in pages)
            h += f'<div class="grp">{f"<p>{grp}</p>" if grp else ""}{items}</div>'
        return h

    for i, pid in enumerate(order):
        fm, body = pages[pid]
        md_text = mdx_to_md(body, link_fn)
        md_text = re.sub(r'\]\((?!https?:|mailto:|#)([^)\s]+)\)', lambda m: f']({link_fn(m.group(1))})', md_text)
        md_text = re.sub(r'\]\((https?://docs\.ophis\.fi[^)\s]*)\)', lambda m: f']({link_fn(m.group(1))})', md_text)
        content, toc = render(md_text)
        if not content.lstrip().startswith('<h1'):
            content = f'<h1>{html.escape(fm.get("title", label[pid]))}</h1>\n' + content
        toc_h = ''.join(f'<a href="#{t["id"]}">{html.escape(t["name"])}</a>' for t in toc for t in ([t] if t['level'] == 2 else []))
        if not toc_h:
            toc_h = ''.join(f'<a href="#{c["id"]}">{html.escape(c["name"])}</a>' for t in toc for c in t.get('children', []) if c['level'] == 2)
        prev_p, next_p = (order[i - 1] if i else None), (order[i + 1] if i + 1 < len(order) else None)
        pager = '<nav class="pager">'
        pager += f'<a class="pv" href="{file_of(prev_p)}"><small>Previous</small>{html.escape(label[prev_p])}</a>' if prev_p else '<span></span>'
        pager += f'<a class="nx" href="{file_of(next_p)}"><small>Next</small>{html.escape(label[next_p])}</a>' if next_p else '<span></span>'
        pager += '</nav>'
        src_link = f'https://github.com/ophis-fi/ophis/blob/main/apps/docs-ophis/docs/{next(f.name for f in DOCS_SRC.iterdir() if (split_front(f.read_text(encoding="utf-8"))[0].get("id", f.stem)) == pid)}'
        body_html = f'''<div class="docs">
  <aside class="side" id="side">
    <label class="find"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="q" placeholder="Search docs" autocomplete="off"></label>
    {sidebar(pid)}
  </aside>
  <button class="menu" id="menu" aria-expanded="false" aria-controls="side">Docs menu</button>
  <article class="prose">
    {content}
    <p class="edit"><a href="{src_link}">Edit this page on GitHub</a></p>
    {pager}
  </article>
  <aside class="toc">{f"<p>On this page</p>{toc_h}" if toc_h else ""}</aside>
</div>
<script src="../content.js"></script>'''
        title = fm.get('title', label[pid])
        (out / file_of(pid)).write_text(shell(f'{title} · Ophis Docs', fm.get('description'), body_html, '../', 'docs'), encoding='utf-8')
    return len(order)


# ---------------------------------------------------------------- blog
def build_blog():
    out = ROOT / 'blog'
    if out.exists():
        shutil.rmtree(out)
    (out / 'img').mkdir(parents=True)
    posts = []
    for f in sorted(BLOG_SRC.glob('*.md')):
        fm, body = split_front(f.read_text(encoding='utf-8'))
        if fm.get('draft'):
            continue
        d, dstr = fmt_date(fm['pubDate'])
        cover = None
        if fm.get('cover'):
            src = (BLOG_SRC / fm['cover']).resolve()
            if src.exists():
                shutil.copy(src, out / 'img' / src.name)
                cover = 'img/' + src.name
        for m in re.finditer(r'!\[[^\]]*\]\((\./[^)\s]+)\)', body):
            src = (BLOG_SRC / m.group(1)).resolve()
            if src.exists():
                shutil.copy(src, out / 'img' / src.name)
        body = re.sub(r'(!\[[^\]]*\]\()\./([^)\s]+)\)', r'\1img/\2)', body)
        posts.append(dict(slug=f.stem, fm=fm, body=body, date=d, dstr=dstr, cover=cover, rt=reading_time(body)))
    posts.sort(key=lambda p: p['date'], reverse=True)
    slugs = {p['slug'] for p in posts}

    def link_fix(md_text):
        def rep(m):
            url = m.group(1)
            b = re.match(r'(?:https?://(?:www\.)?ophis\.fi)?/blog/([\w-]+)/?(#.*)?$', url)
            if b and b.group(1) in slugs:
                return f']({b.group(1)}.html{b.group(2) or ""})'
            dd = re.match(r'https?://docs\.ophis\.fi/?([\w-]*)/?(#.*)?$', url)
            if dd:
                return f'](../docs/{(dd.group(1) + ".html") if dd.group(1) else ""}{dd.group(2) or ""})'
            if url.startswith('/'):
                return f'](https://ophis.fi{url})'
            return m.group(0)
        return re.sub(r'\]\(([^)\s]+)\)', rep, md_text)

    def thumb(p, cls):
        if p['cover']:
            alt = html.escape(p['fm'].get('coverAlt', ''))
            return f'<img class="{cls}" src="{p["cover"]}" alt="{alt}" loading="lazy">'
        return f'<div class="{cls} ph"><img src="../ophis-mark.svg" alt=""></div>'

    def tags_of(p):
        return [str(t) for t in (p['fm'].get('tags') or [])]

    for i, p in enumerate(posts):
        content, _ = render(link_fix(p['body']))
        fm = p['fm']
        related = [q for q in posts if q is not p and set(tags_of(q)) & set(tags_of(p))][:3] or [q for q in posts if q is not p][:3]
        rel = ''.join(f'<a class="row" href="{q["slug"]}.html"><span class="d">{q["dstr"]}</span><span class="t"><b>{html.escape(q["fm"]["title"])}</b><span>{html.escape(q["fm"].get("description", ""))}</span></span>{thumb(q, "th")}</a>' for q in related)
        tags = ', '.join(html.escape(t.replace('-', ' ')) for t in tags_of(p))
        updated = ''
        if fm.get('updatedDate'):
            updated = f' · Updated {fmt_date(fm["updatedDate"])[1]}'
        body_html = f'''<main class="post">
  <div class="phead">
    <a class="back" href="./">All posts</a>
    <h1>{html.escape(fm['title'])}</h1>
    <p class="meta">{p['dstr']}{updated} · {p['rt']} min read · {html.escape(str(fm.get('author', 'Ophis')))}</p>
  </div>
  {thumb(p, 'cover') if p['cover'] else ''}
  <article class="prose">{content}
    {f'<p class="tags">Filed under {tags}</p>' if tags else ''}
  </article>
  <section class="more"><h2>Keep reading</h2>{rel}</section>
</main>
<script src="../content.js"></script>'''
        (out / f'{p["slug"]}.html').write_text(shell(f'{fm["title"]} · Ophis Blog', fm.get('description'), body_html, '../', 'blog'), encoding='utf-8')

    # index
    top = posts[0]
    all_tags = {}
    for p in posts:
        for t in tags_of(p):
            all_tags[t] = all_tags.get(t, 0) + 1
    topics = [t for t, n in sorted(all_tags.items(), key=lambda x: -x[1]) if n >= 2][:8]
    filt = '<button class="on" data-tag="">All posts</button>' + ''.join(f'<button data-tag="{html.escape(t)}">{html.escape(t.replace("-", " "))}</button>' for t in topics)
    rows = ''.join(f'<a class="row" href="{p["slug"]}.html" data-tags="{html.escape(" ".join(tags_of(p)))}"><span class="d">{p["dstr"]}</span><span class="t"><b>{html.escape(p["fm"]["title"])}</b><span>{html.escape(p["fm"].get("description", ""))}</span></span>{thumb(p, "th")}</a>' for p in posts[1:])
    body_html = f'''<main class="blog">
  <div class="bhead"><h1>Blog</h1><p>Product news, guides and research from the Ophis team.</p></div>
  <a class="feat" href="{top['slug']}.html">{thumb(top, 'fc')}<div class="ft"><span class="d">{top['dstr']} · {top['rt']} min read</span><h2>{html.escape(top['fm']['title'])}</h2><p>{html.escape(top['fm'].get('description', ''))}</p><span class="go">Read the post</span></div></a>
  <div class="filt" id="filt">{filt}</div>
  <div class="rows" id="rows">{rows}</div>
</main>
<script src="../content.js"></script>'''
    (out / 'index.html').write_text(shell('Blog · Ophis', 'Product news, guides and research from the Ophis team.', body_html, '../', 'blog'), encoding='utf-8')
    return len(posts)


if __name__ == '__main__':
    n_docs = build_docs()
    n_posts = build_blog()
    (ROOT / 'code.css').write_text(HtmlFormatter(style='github-dark').get_style_defs('.highlight'), encoding='utf-8')
    print(f'docs pages: {n_docs}, blog posts: {n_posts}')
