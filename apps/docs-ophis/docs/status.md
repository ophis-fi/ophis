---
id: status
title: Status
sidebar_label: Status
description: Check Ophis services, health endpoints and settlement providers.
---

# Status

Live status of every Ophis service is on [status.ophis.fi](https://status.ophis.fi). Each service is checked automatically around the clock, with its history over the last 90 days.

To check a service yourself, use the apps and health endpoints below.

## Service checks {/* #services */}

| Service | URL | Check |
| --- | --- | --- |
| Swap app | [swap.ophis.fi](https://swap.ophis.fi) | The token-picker swap form loads. |
| Landing | [ophis.fi](https://ophis.fi) | The homepage loads. |
| Docs | [docs.ophis.fi](https://docs.ophis.fi) | Documentation pages load. |
| Explorer | [explorer.ophis.fi](https://explorer.ophis.fi) | Order and trade search loads. |
| Intent API | `POST https://ophis.fi/api/intent` | Send a request using the [Intent API](/intent-api) format. |
| MCP server | `https://mcp.ophis.fi/mcp` | Use Streamable HTTP POST with `Accept: application/json, text/event-stream`; see [AI agents](/ai-agents). |
| Indexer | [rebates.ophis.fi/health](https://rebates.ophis.fi/health) | Check the JSON fields below. |
| Optimism orderbook | [version check](https://optimism-mainnet.ophis.fi/api/v1/version) | HTTP 200 and a version string confirm chain-10 orderbook reachability. |
| Unichain (130) | Retired | Removed from active trading on 19 November 2026; historical trades remain onchain. |
| Robinhood orderbook | [version check](https://robinhood-mainnet.ophis.fi/api/v1/version) | HTTP 200 and a version string confirm chain-4663 orderbook reachability. |
| Arc orderbook | [version check](https://arc-mainnet.ophis.fi/api/v1/version) | Check chain-5042 orderbook reachability. |

## Health responses

| Response or field | Meaning |
| --- | --- |
| MCP HTTP 406 | Include both `application/json` and `text/event-stream` in the `Accept` header. |
| MCP GET /mcp HTTP 405 | Expected: this stateless endpoint accepts POST requests and does not open idle SSE streams. |
| `last_pipeline_run_at` | Time of the last completed nightly pipeline; null until the first completion. |
| `last_fetch` | Updates when a new tagged trade is inserted. |
| Cloudflare `530` / error `1033` | The tunnel replica is disconnected. |

:::tip
Use `last_pipeline_run_at` to check pipeline liveness, including responses with `ok: true`. For an orderbook response other than HTTP 200, wait for recovery before routing orders.
:::

The [daily Robinhood canary](https://github.com/ophis-fi/ophis/actions/workflows/robinhood-mainnet-canary.yml) checks chain identity, settlement/relayer/EthFlow bytecode, WETH and USDG metadata, the Stock Token registry, ERC-8056 multiplier, token list and orderbook version.

## Settlement providers {/* #settlement-model-per-chain */}

| Provider | Chains | Settlement |
| --- | --- | --- |
| Partner-hosted | Ethereum, BNB Chain, Gnosis, Polygon, Base, Arbitrum, Avalanche, Linea, Ink, Plasma | Production orderbooks at `api.cow.fi` and the shared settlement contracts; check the [upstream service status](https://status.cow.fi). |
| Ophis-operated | Optimism (chain 10), Robinhood Chain (chain 4663), Arc (chain 5042) | Ophis orderbooks listed above and Ophis-deployed `GPv2Settlement` contracts. |
| [NEAR Intents](https://near.org/intents) | Solana, Bitcoin, Monad, Hyperliquid (Hypercore), X Layer, Sui, Tron, Starknet, Zcash | Sources and destinations in the standalone app; external-source swaps begin with a deposit. |

Private mode is enabled for Ethereum, Arbitrum and BNB Chain. Availability also depends on wallet synchronization, pool liquidity and the selected broadcaster. A reachable public orderbook does not confirm that a private route is available. Check the app's broadcaster and fee-credit status, and use the [private-transaction recovery guide](/privacy-pools#interrupted-transactions) for pending activity.

Resolve supported chains through MCP `list_chains`, which includes Arc. In SDK v0.4.7, the orderbook and signing-domain helpers include Arc and reject retired chain 130. Integrations that supply their own host or domain must reject chain 130 explicitly.

## Next

<Cards>
<Card icon="globe" title="Networks & assets" href="/networks-assets">Check supported assets and bridge requirements.</Card>
<Card icon="shield-check" title="Security & audits" href="/audits">Find settlement addresses and security controls.</Card>
<Card icon="braces" title="Intent API" href="/intent-api">Send natural-language requests from your application.</Card>
</Cards>
