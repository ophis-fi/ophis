---
name: swap-via-ophis
description: Swap or bridge tokens through Ophis, an intent-based DEX aggregator. Parse a natural-language request, get a quote, build an EIP-712 order, sign it in the user's own wallet, and submit it. Non-custodial: the agent never holds keys or funds.
license: MIT
---

# Swap via Ophis

Ophis is an intent-based DEX aggregator built on CoW Protocol. The swap app
supports 13 EVM mainnets including Arc; the current SDK source and MCP
server cover the same mainnets, plus Sepolia for testing. Reject Unichain (130)
regardless of SDK version: published versions from before retirement still map it. Supported NEAR routes add Solana, Bitcoin, Monad, Hyperliquid,
X Layer, Sui, Tron, Starknet and Zcash sources and destinations, subject to route availability. The swap app also swaps SOL and SPL tokens natively on Solana with a Solana wallet (https://swap.ophis.fi/#/solana); that flow is outside this skill, because the MCP server builds EVM orders only and the Intent API returns a parsed intent, not an order. This MCP workflow describes same-chain
signed ERC-20 orders, not every bridge flow. Batch auctions mitigate common MEV;
they do not eliminate every execution risk. Signing happens in the user's wallet.

## When to use this skill

Use it when a user wants to swap one token for another, or bridge to another
chain, and you want MEV protection and a predictable fee.

## Capabilities and endpoints

All endpoints are public and require no API key or authentication.

1. Parse intent: `POST https://swap.ophis.fi/api/intent`
   - Body: `{ "text": "swap 100 USDC for ETH on Base" }`
   - Returns a structured `ParsedIntent` (sellToken, buyToken, amount, chain).
   - Rate limited to 30 requests/min/IP. See https://ophis.fi/openapi.json.

2. Full trade lifecycle via the hosted MCP server: `https://mcp.ophis.fi/mcp`
   (discovery at `https://ophis.fi/.well-known/mcp.json`). Thirteen tools:
   - `parse_intent` natural language to a structured intent
   - `resolve_token` a token symbol to its canonical address
   - `get_quote` quote for a pair/amount/chain
   - `build_order` a bounded, EIP-712-signable order (receiver pinned to owner)
   - `submit_order` broadcast a signed order to the orderbook
   - `get_integrator_earnings` routed volume, the Ophis base fee, and the
     integrator's own fee on CoW-hosted chains, by appCode
   - `list_chains` per-chain settlement domain + orderbook host
   - `get_balances` native and ERC-20 balances on one chain
   - `get_portfolio` wallet balances across chains
   - `get_gas` current gas price
   - `get_token_chart` token OHLCV history
   - `expected_surplus` estimated price improvement against the open market
   - `validate_order` order preflight before signing

## How to swap (recommended flow)

1. `parse_intent` to turn the user request into a structured intent.
2. `get_quote` for the parsed pair, amount, and chain.
3. `build_order` to get the exact EIP-712 typed data. Verify the receiver is the
   user's own address and the limit price is acceptable.
4. Sign the typed data in the user's wallet (EIP-712). Ophis never signs for you.
5. `submit_order` with the signature.

## Fees

Batch-auction orders carry a 1 bp base
plus 80% of reference-quote improvement on volatile pairs (99 bps cap), or 50%
on stable pairs (20 bps cap). Optimism, Robinhood Chain and Arc operated
backends add improvement capture; hosted orders encode it in appData alongside
the base, and CoW Protocol's own fees apply upstream. Use
`buildOphisAppDataPartnerFee(chainId, isStablePair)` rather than a volume-only
hosted entry. Approvals and other wallet transactions require gas. Details:
https://docs.ophis.fi/fees. Arc uses the same backend improvement policy for in-market orders and is
indexed for routed volume and referral attribution. MCP clients pass `referrerCode` to
`build_order` for Arc attribution; only direct SDK integrations require
`@ophis/sdk` v0.4.4 or later for Arc referral tags.
After an order is accepted, `submit_order` enrolls its owner for indexing and
the live trade-rewards campaign via `https://rebates.ophis.fi/tier/<owner>`.
The `@ophis/sdk` npm package exposes
`buildOphisAppDataPartnerFee`, `OPHIS_VOLUME_FEE_BPS`,
`OPHIS_STABLE_VOLUME_FEE_BPS`, and
`ophisVolumeBpsForChainAndPair(chainId, isStablePair)`.

## Safety

- Non-custodial: confirm the order's `receiver` equals the user's address before
  signing; `build_order` pins it by default.
- The settlement contract on Optimism is Ophis's own GPv2Settlement at
  `0x310784c7FCE12d578dA6f53460777bAc9718B859` (NOT CoW's canonical address).
  Robinhood Chain and Arc also use non-canonical settlement contracts.
  Always resolve the per-chain settlement domain via `list_chains` or the SDK.
  Arc has no supported EthFlow deployment; use ERC-20 token addresses.
- Ophis intentionally does not implement HTTP-native payment automation; the
  user's wallet signature is the trust boundary.

## The full skill family

For shell-capable agents (curl, jq, Foundry's cast) there is a complete
Ophis skill family, quote / swap / order status / cancel / surplus report,
with a machine-readable contract-pinning policy, at
https://ophis.fi/.well-known/agent-skills/ophis/SKILL.md (per-file sha256
digests in https://ophis.fi/.well-known/agent-skills/index.json). This page
stays as the compact MCP-first overview.
