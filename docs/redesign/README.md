# Ophis redesign proposal

A design proposal for the Ophis landing page, swap app, docs, blog, Learn and fact pages, delivered as a static prototype.

The goal is a step up in craft. The current site uses several patterns that read at a glance as AI-generated without direction, such as uppercase labels above headings, single italic words in titles, glows, pills and arrows in every button. This proposal removes them and replaces them with deliberate choices: one type family, brand-coloured emphasis, hairline rows instead of cards, and motion only where it explains the product. "Why this redesign" in [CHANGES.md](CHANGES.md) explains the reasoning.

It changes no production code. Everything sits in this folder, so it can be reviewed as is, kept as a reference, or ported one part at a time.

- **AI assistants:** read [AGENTS.md](AGENTS.md) first. It explains how to summarise this proposal and how to port each part.
- **What changed and why, part by part:** [CHANGES.md](CHANGES.md).
- **Screenshots:** [screenshots/](screenshots).

## View it locally

From the repository root, create a Python environment, generate the untracked blog images and serve the preview on localhost.

```bash
python3 -m venv docs/redesign/.venv
docs/redesign/.venv/bin/python -m pip install -r docs/redesign/tools/requirements.txt
docs/redesign/.venv/bin/python docs/redesign/tools/build_content.py
docs/redesign/.venv/bin/python -m http.server 8765 --bind 127.0.0.1 --directory docs/redesign/site
```

Open http://127.0.0.1:8765. The content build copies the images from the existing blog sources and regenerates the docs and blog HTML.

To regenerate the Learn and fact pages from the same revision, build the landing first. On a committed checkout, the last command verifies byte-for-byte regeneration of tracked preview files.

```bash
pnpm --dir apps/frontend --filter @ophis/landing... install --frozen-lockfile
pnpm --dir apps/frontend --filter @ophis/landing build
docs/redesign/.venv/bin/python docs/redesign/tools/build_pages.py
git diff --exit-code -- docs/redesign/site
```

The browser regression check uses the landing workspace’s Playwright installation. Run these commands after installing the frontend dependencies.

```bash
pnpm --dir apps/frontend/apps/ophis-landing exec playwright install chromium
node docs/redesign/tools/check_preview.cjs
```

## Map

Every part of the prototype, the production code it corresponds to, and where to see it.

| Part | Prototype (`site/`) | Production source in this repo | Screenshot |
| --- | --- | --- | --- |
| Landing | `index.html` | `apps/frontend/apps/ophis-landing/src/pages/index.astro` and `src/components/*.astro` | `landing.jpg` |
| Landing hero concepts | `hero-ideas.html`, `hero-ideas-2.html` | `src/components/Hero.astro` | `heroes/*.jpg` |
| Swap app | `app.html` | `apps/frontend/apps/cowswap-frontend` (`src/ophis/`, `src/modules/`, `src/pages/`) | `app-lite-light.jpg`, `app-pro-dark.jpg` |
| Docs | `docs/*.html` (20 pages) | `apps/docs-ophis/docs/*.md(x)`, `sidebars.ts`, `src/css/custom.css` | `docs.jpg` |
| Blog | `blog/index.html`, `blog/*.html` (20 posts) | `ophis-landing/src/pages/blog/`, `src/content/blog/*.md` | `blog.jpg` |
| Learn | `learn/index.html` and 13 articles | `ophis-landing/src/pages/learn/*.astro` | `learn.jpg` |
| Integrate | `integrate.html` | `ophis-landing/src/pages/ai-agent-crypto-swap-api.astro` | |
| Pricing | `pricing.html` | `ophis-landing/src/pages/pricing.astro` | |
| Security | `security.html` | `ophis-landing/src/pages/security.astro`, `src/components/AuditMethodology.astro` | |
| Supported chains | `supported-chains.html` | `ophis-landing/src/pages/supported-chains.astro` | `supported-chains.jpg` |
| Use-case pages | `stablecoin-swaps.html`, `tokenized-stocks-rwa.html`, `swap-robinhood-chain.html`, `migrate-odos-api.html` | `ophis-landing/src/pages/stablecoin-swaps.astro`, `tokenized-stocks-rwa.astro`, `swap/robinhood-chain.astro`, `migrate/odos-api.astro` | |
| Shared styles of the generated pages | `content.css`, `content.js`, `code.css` | `ophis-landing/src/layouts/ContentPage.astro`, `src/styles/global.css`; docs `src/css/custom.css` | |
| Logos | `logos/`, `ophis-mark.svg` | `ophis-landing/public/logos/`, `cowswap-frontend/public/` | |

Not covered: `swap/solana` (a custom marketing page with its own components), `404.astro`, the explorer app and `ophis-lite`.

## Folder layout

```text
docs/redesign/
├── README.md           this file: overview and map
├── AGENTS.md           instructions for AI assistants (summary and port plan)
├── CHANGES.md          what changed in each part, and why
├── site/               the static prototype, with blog images supplied by the content build
│   ├── index.html          landing
│   ├── app.html            swap app (demo data)
│   ├── hero-ideas*.html    hero concepts, also shown by the landing's hero switcher
│   ├── docs/  blog/  learn/            generated
│   ├── integrate.html  pricing.html  security.html  supported-chains.html  ...   generated
│   ├── content.css  content.js  code.css     styles and scripts of the generated pages
│   └── logos/  ophis-mark.svg
├── tools/
│   ├── build_content.py    docs and blog, from this repo's Markdown
│   └── build_pages.py      Learn, Integrate and fact pages, from the local Astro build
└── screenshots/
```

## Where the content comes from

- **Docs and blog:** generated from this repo's Markdown by `tools/build_content.py`. The text is unchanged.
- **Learn, Integrate, Pricing, Security, Supported chains and the use-case pages:** their text lives inside Astro components. The generator reads the local Astro build and moves each article into the new layout. The pricing preview corrects the fee currency for wallet-paid Solana swaps using the repository’s [Solana fee policy](../../apps/docs-ophis/docs/fees.md#solana-fee-policy). Other copy edits remove trailing arrows from links and the word "simply".
- **Landing and app:** written by hand. The app uses demo data and contains no wallet, quote or signing code.
