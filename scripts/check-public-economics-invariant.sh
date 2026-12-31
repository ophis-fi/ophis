#!/usr/bin/env bash
# Fail CI when public Ophis copy regresses to the retired sovereign fee model or
# reintroduces networks removed from the public product surface.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

PUBLIC_PATHS=(
  README.md
  apps/docs-ophis/docs
  apps/docs-ophis/static
  apps/frontend/apps/ophis-landing/src
  apps/frontend/apps/ophis-landing/public
  apps/frontend/apps/cowswap-frontend/public
  apps/rebate-indexer/src/stats-page.ts
  apps/rebate-indexer/src/tier-page.ts
  integrations/bankr/ophis
  integrations/heyanon/ophis/src
  integrations/metamask/ophis
  integrations/swarms/ophis
  integrations/wayfinder/ophis
  packages/plugin-elizaos
  packages/safe-swap/src/build.ts
)

fail=0

reject() {
  local label="$1"
  local pattern="$2"
  local matches
  matches="$(grep -RInE --include='*.md' --include='*.mdx' --include='*.astro' --include='*.html' --include='*.txt' --include='*.json' --include='*.ts' --include='*.py' "$pattern" "${PUBLIC_PATHS[@]}" || true)"
  if [[ -n "${3:-}" ]]; then
    matches="$(grep -Ev "$3" <<< "$matches" || [[ $? == 1 ]])"
  fi
  if [[ -n "$matches" ]]; then
    echo "FAIL: $label" >&2
    echo "$matches" >&2
    fail=1
  fi
}

reject "removed sovereign-chain names remain on a public surface" 'MegaETH'
# Chain 999 has one conditional market in Swap. Keep the general network and SDK claims unchanged.
market='When HyperEVM \(chain 999\) appears in Swap, select native HYPE or a listed token and enter the amount to sell\. Swap shows a quote when it can verify a route for that amount\. Hypercore spot balances use the separate Hyperliquid route\.'
reject "HyperEVM claim outside the approved Swap market" 'HyperEVM' \
  "^apps/frontend/apps/ophis-landing/(public/llms\.txt:[0-9]+:$market|src/pages/supported-chains\.astro:[0-9]+: +<p class=\"note\">$market</p>)$"
reject "retired 100%-surplus promise remains on a public surface" '100% (of (any |the |that )?(price improvement|improvement|surplus)|of it goes to the (wallet|trader)|to you)'
reject "retired flat sovereign pricing remains on a public surface" '(flat 0\.10%|0\.10% flat|Surplus returned in full|takes zero cut of surplus|takes no share of (any )?surplus)'
reject "retired sovereign floor remains on a public surface" '(4 bps non-stable|below \*\*4 bps|always embeds (the )?flat 5 bps)'
reject "retired sovereign capture caps remain on a public surface" '(volatile.{0,100}(30 bps|0\.30%)|(30 bps|0\.30%).{0,100}volatile|stable.{0,100}(10 bps cap|capped at 10 bps|0\.10% stables)|(10 bps cap|capped at 10 bps|0\.10% stables).{0,100}stable)'
reject "retired 50 bps volatile capture cap remains on a public surface" '(volatile.{0,100}(50 bps cap|capped at 50 bps|50 bps of volume)|(50 bps cap|capped at 50 bps|50 bps of volume).{0,100}volatile)'
reject "retired hosted Ophis fee remains on a public surface" '(hosted.{0,100}(10 bps retail|5 bps partner|5 bps base)|(10 bps retail|5 bps partner|5 bps base).{0,100}hosted)'
reject "retired 10 bps appData example remains on a public surface" 'volumeBps[": ]+10'
reject "unqualified full-surplus promise remains on a public surface" '((all|full|100% of (the )?)(surplus|price improvement).{0,30}(is |was |will be )?returned|(surplus|price improvement)( in full| entirely)? (is |was |will be )?returned to the trader([,.;]|$)|surplus returned([,.;]|$))'
reject "vague hosted pricing placeholder remains on a public surface" 'hosted partner pricing elsewhere'

require_text() {
  local file="$1"
  local text="$2"
  if ! grep -qF "$text" "$file"; then
    echo "FAIL: $file is missing canonical economics text: $text" >&2
    fail=1
  fi
}

require_text apps/docs-ophis/docs/fees.md "80% of price improvement on volatile pairs"
require_text apps/docs-ophis/docs/fees.md "50% on stablecoin pairs"
require_text apps/docs-ophis/docs/fees.md "capped at 99 bps of volume"
require_text apps/docs-ophis/docs/fees.md "capped at 20 bps"
require_text apps/docs-ophis/docs/faq.mdx "Standard batch orders include a 1 bp Ophis base fee in appData."
require_text apps/docs-ophis/docs/faq.mdx "Smart Save waives that base on Optimism, Robinhood Chain and Arc."
require_text apps/docs-ophis/docs/faq.mdx "On eligible hosted networks, it waives the applicable upstream volume fee and keeps the Ophis fee."
require_text README.md "Hosted chains encode that policy in CIP-75 appData"
require_text README.md "On every supported chain, Ophis charges a **0.01% (1 bp)** base fee for standard batch orders"
require_text README.md "Smart Save waives the Ophis base on Optimism, Robinhood Chain and Arc."
require_text README.md "On eligible hosted networks it waives the applicable upstream volume fee."
require_text README.md "Ophis fees remain on those networks."
require_text apps/frontend/apps/ophis-landing/src/content/blog/solver-aligned-pricing.md "The base remains 1 bp in both cases."
require_text apps/frontend/apps/ophis-landing/src/content/blog/let-an-ai-agent-swap-tokens.md "volatile pairs (99 bps"
require_text apps/frontend/apps/ophis-landing/public/.well-known/ai-plugin.json "Robinhood Chain"
require_text apps/frontend/apps/ophis-landing/public/.well-known/ai-plugin.json "80% of reference-quote improvement"
require_text apps/frontend/apps/ophis-landing/public/.well-known/agent-skills/swap-via-ophis/SKILL.md "volatile pairs (99 bps cap)"
require_text infra/optimism-mainnet/configs/autopilot.toml "max-volume-factor = 0.0099"
require_text infra/unichain-mainnet/configs/autopilot.toml.tmpl "max-volume-factor = 0.0099"
require_text infra/robinhood-mainnet/configs/autopilot.toml.tmpl "max-volume-factor = 0.0099"
require_text apps/backend/crates/autopilot/src/domain/fee/mod.rs "OPHIS_STABLE_PRICE_IMPROVEMENT_MAX_VOLUME_FACTOR: f64 = 0.002"
require_text apps/backend/crates/orderbook/src/api/post_quote_draft.rs "const DRAFT_VOLUME_FEE_BPS: u64 = 1;"
require_text integrations/bankr/ophis/scripts/ophis_common.py "OPHIS_VOLUME_FEE_BPS = 1"
require_text integrations/metamask/ophis/scripts/ophis_common.py "OPHIS_VOLUME_FEE_BPS = 1"
require_text integrations/swarms/ophis/ophis_core.py "OPHIS_VOLUME_FEE_BPS = 1"
require_text integrations/wayfinder/ophis/ophis_core.py "OPHIS_VOLUME_FEE_BPS = 1"
require_text examples/widget-embed/index.html "bps: 1, // 0.01%"

if (( fail )); then
  echo "Public economics invariant FAILED." >&2
  exit 1
fi

echo "OK: public surfaces use the current all-chain economics and supported-chain set."
