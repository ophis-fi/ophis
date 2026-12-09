# What changed, and why

This file lists the changes part by part. For each part it says what the prototype does differently from production today, and the reason behind each change. File names are relative to `docs/redesign/site/` unless they start with `apps/`.

## Across every part

### Type

- **Change:** one family everywhere. Geist is used for text and headings, and Geist Mono for amounts, addresses and code. This replaces Neue Haas Unica for body text, Georgia (`.serif`) for display headings and the system monospace.
- **Why:** a single modern sans reads as a financial product, and headings no longer switch between serif and sans mid-sentence. The repo already ships `geist-sans-variable.woff2` under the OFL in `ophis-landing/public/fonts/` and `docs-ophis/static/fonts/`.
- **Emphasis in headings:** the second line of a heading is shown in a muted colour instead of italic or serif, for example "Every swap, / settled at the best price."

### Colour

- **Kept:** the Steep palette as is: ink `#17191c`, white, fog `#fafafb`, mist `#f2f2f3`, hair `#e8e8ea` and peach `#fbe1d1`.
- **Added:** two accents from the same family, peach2 `#f3bfa0` and rust `#a0644a`. They are used for link underlines, hover states and the "Ophis-operated" mark.
- **Added:** a dark theme for the app.
- **Why:** the brand stays recognisable, and the accents give links and hover states a brand colour instead of default blue.

### Shape

- **Change:** small radii (8 to 16 px) replace the large 24 px rounded cards.
- **Change:** lists and links use hairline rows instead of boxed cards, so a page is not a wall of cards.
- **Why:** a calmer, denser layout. Each remaining box now means something: an input, a panel or a code block.

### Motion

- **Kept:** animations that explain the product: the intent-to-settlement flow, the live settlement tape and the solver race. Hover states stay on every link and button.
- **Added on the landing:** a custom scrollbar and a reading-progress rail.
- **Removed:** fade-in and slide-up on scroll.
- **Accessibility:** animations respect `prefers-reduced-motion`.

### Decoration removed

- **What went:** small uppercase labels above headings, coloured status dots, pill badges and tags, glows and blurred gradient halos, and arrows inside buttons and links. Numbered section markers also went, as did headings with a single italic word.
- **Why:** these patterns add noise and read as template design. The one remaining marker is "New" next to Arc, Robinhood Chain and Solana in the app's chain picker, where it carries information.

## Landing (`index.html`)

Section order today (`src/pages/index.astro`):

1. ArcBanner, Nav, Hero
2. SwapStory ("From intent to settlement")
3. BuildOnOphis
4. NetworksSection ("One place.")
5. ChainsStrip
6. HowSection ("From choice to confirmation")
7. MarketsSection
8. ProtocolsSection ("Many venues. One signed order.")
9. CodeSection ("Trade tonight."), FeatureGrid ("Built for order flow."), DevelopersSection, SDKSection
10. BuiltOnStrip, FAQSection, FinalCTA, Footer

Section order in the prototype:

1. Announcement bar, then Nav: Markets, Docs, SDK, Integrate, Learn, Blog, and a Trade button
2. Hero, full viewport: the headline centred above a live settlement tape
3. Chain marquee (ChainsStrip, moved up)
4. From intent to settlement (SwapStory, rebuilt)
5. Your next swap starts here, on any network (NetworksSection: EVM, Solana, Bitcoin)
6. Build on Ophis (moved below the product section)
7. Markets ("Built for assets that move")
8. Developers ("Ship integrations in an afternoon"): SDK, MCP and CLI install commands, plus a request playground
9. Partners (BuiltOnStrip), FAQ
10. Final CTA: "Solvers race for your order. You keep the surplus." on two lines, with the solver race
11. Footer, with links to Pricing, Supported chains, Learn, Integrate, Security and GitHub

Removed or merged: HowSection and ProtocolsSection into the settlement animation; CodeSection, FeatureGrid, DevelopersSection and SDKSection into Developers.

What changed and why:

- **Hero.** It fills the first screen, so the page opens on one message: the headline and two actions ("Swap now", "How it works"). A faded settlement tape at the bottom gives a preview of the product in use.
  - The tape's data is demo data and is labelled "Preview".
  - Seven other concepts can be compared with the switcher at the bottom left. The switcher is review scaffolding: pick one concept and drop the rest (see AGENTS.md).
- **Chain marquee right after the hero.** Network coverage is the first question after "what is it", and the marquee shows it in one glance as the visitor starts scrolling.
- **From intent to settlement.** The production animation is kept as an idea, and its layout was rebuilt.
  - Solvers compete in the middle and venues sit on the route.
  - The "click or space to pause" hint is gone.
  - It replaces both HowSection ("From choice to confirmation") and ProtocolsSection, which told the same story a second and third time.
- **Product section.** One panel per execution model: EVM chains, Solana wallet swaps, and native BTC by deposit. Each panel shows the network logos it covers.
- **Build on Ophis.** It moved after the product section, so integrators read about partner terms once they know what the product does.
- **Developers.** DevelopersSection, SDKSection, CodeSection and FeatureGrid were merged into one section.
  - It holds install commands for the SDK, MCP and CLI, and a curl / JavaScript / Rust playground.
  - Four sections said overlapping things; one section with copyable commands is faster to act on.
- **Final CTA.** Two lines and one action. The solver race, which was a standalone idea, sits inside it as the visual.
  - The box keeps one size while the race runs. Its columns never grow with their content, and the pair and the status line ("Settled · +0.41% vs AMM") sit on two centred lines at the top of the card.
- **Announcement bar.** Dismissing it is remembered, and the hero is resized to fill the screen again. The nav keeps one height while scrolling, so the page no longer jumps near the top.
- **Partners.** Every logo sits on the same rounded square tile, in its own colours, on two rows of four.
- **Settlement animation details.** The order and its status ("Signed ✓") are the caption of the source token instead of a floating label, and token logos are never cropped.
  - The routing is easier to follow. Each line draws in ink as the order travels through it. Once a solver wins, the losing routes fade, and the winning route stays drawn through the batch auction to the ETH received.
  - "Best quote" sits under the winning solver's name instead of on its ring.
  - The steps follow how Ophis works, as described in `docs-ophis/docs/architecture.md`: the signed order joins a batch auction, solvers compete, the winner routes across DEX liquidity, and the order settles onchain. DEX logos stay greyed until the winning route reaches them. The lead line says the same thing.
- **Two-tone headings.** The second part of a heading is no longer grey, so the key words no longer read as secondary. On dark backgrounds, such as the hero and Build on Ophis, it is the brand peach `#fbe1d1`. On white it is rust `#a0644a`, the dark brand tone already used for link hover and the final call to action, because the peach is too pale to read on white.
  - The dashed final line and the dashed orbit around the batch auction are now solid hairlines, in line with the no-dotted-pattern rule.

## Swap app (`app.html`)

- **Lite and Pro modes.**
  - Lite is the swap card alone, with no extra text.
  - Pro adds a price chart, the route graph (venues, then solvers, then batch auction), the competing solver quotes and the order details.
  - The mode is remembered between visits.
  - Why: newcomers get the shortest path, while traders who want to see the route and the competition get it on the same screen.
- **One screen, no scroll.** Every view fits in the viewport at desktop sizes. Explanatory copy that repeated what the controls already say was removed.
- **Light and dark themes**, with matching surfaces for the light theme ("raised": white fields with a soft shadow).
- **Centred trade tabs.** Swap, Limit, TWAP and OTC sit in the centre of the header. The header is a three-column grid, so the tabs stay centred whatever the width of the side groups.
- **Chain picker search.** Typing filters the list, and Enter picks the first match. Arc, Robinhood Chain and Solana carry a "New" marker.
- **Custom dropdowns** replace the native OS selects (for example "Every" on TWAP), so the controls look the same on every platform and theme. The native `<select>` stays in the DOM for forms and accessibility.
- **Other views:** Limit, TWAP, OTC (with escrow), Profile and an Explorer view, all in the same visual language.
- **Out of scope:** the app is a static mock. All prices, quotes, solvers and balances are demo data, and a notice in the corner says so.

## Docs (`docs/`)

- **Content:** unchanged. All 20 pages are generated from `apps/docs-ophis/docs`, with the sidebar mirroring `sidebars.ts`.
- **Layout:** a sticky header, a left sidebar with a filter field (press `/` to focus it), and a right "On this page" column that follows the reading position.
- **Code:** blocks have a copy button and dark syntax highlighting.
- **Docusaurus components:** Cards became link rows, Steps became a numbered list, and admonitions became tinted notes.
- **Why:** the docs share the landing's header, type and colours, so moving from marketing to reference does not feel like changing sites.

## Blog (`blog/`)

- **Content:** unchanged. All 20 posts are generated from `src/content/blog` (drafts excluded).
- **Index:** the latest post is featured, followed by a topic filter and rows with title, summary, date and cover.
- **Post pages:** reading time, cover, a "Filed under" line and "Keep reading" suggestions.
- **Why:** the index is scannable as a list, and a topic filter replaces scrolling through every post.

## Learn, Integrate and fact pages

These are `learn/`, `integrate.html`, `pricing.html`, `security.html`, `supported-chains.html` and the use-case pages.

- **One shared article layout:** breadcrumbs, title, lede, last-updated date, the article, and an "On this page" column for longer pages. This mirrors `ContentPage.astro`, so a port changes one layout and every page follows.
- **Learn index:** a list of the 13 articles with their ledes.
- **Supported chains:** each row of the table shows the chain logo, and "Ophis-operated" is emphasised text instead of a badge.
- **Security:** the audit-methodology tools are rows on dark logo tiles, matching the production component.
- **Integrate** is the page behind the nav's "Integrate" link (`/ai-agent-crypto-swap-api/`).
- **Links:** internal links point to the local copies. Docs pages that only exist on docs.ophis.fi keep their live URL.
