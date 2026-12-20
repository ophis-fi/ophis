---
id: fees
title: Fees
description: Check Ophis public swap fees, price-improvement capture, private-swap charges and bridge costs.
sidebar_label: Fees
sidebar_position: 3
---

# Fees

Standard batch-auction orders carry a 0.01% Ophis base fee plus a capped share of price improvement over the reference quote. [Smart Save](#smart-save) changes which volume fee you pay. Direct routes, private swaps, native Solana swaps and bridges have separate pricing.

:::tip[Example]

On a standard 100 USDC batch order, the Ophis base fee is 0.01 USDC.

:::

## What you pay {/* #the-all-in-cost-per-chain */}

| Component | Ophis-operated chains | Partner-hosted chains (10) |
| --- | --- | --- |
| Ophis base fee | 1 bp (0.01%) | 1 bp (0.01%) |
| Volatile-pair improvement capture | 80%, capped at 99 bps (0.99%) of volume | 80%, capped at 99 bps (0.99%) of volume |
| Stablecoin-pair improvement capture | 50%, capped at 20 bps (0.20%) of volume | 50%, capped at 20 bps (0.20%) of volume |
| Upstream volume fee | None | 0.02%, or none on correlated pairs such as stablecoins |
| Combined volume fee | 0.01% | 0.03% volatile / 0.01% correlated stables |
| Upstream improvement policy | None | Applies separately |

| Settlement stack | Networks |
| --- | --- |
| Ophis-operated | Optimism, Robinhood Chain, Arc |
| Partner-hosted | Ethereum, Arbitrum, Avalanche, Base, BNB Chain, Gnosis, Ink, Linea, Plasma, Polygon |

Gas, liquidity-pool fees, price impact and bridge costs also affect the amount you receive. Review the final quote before signing.

## Smart Save

When you select [Smart Save](/getting-started#smart-save), you wait for a scheduled batch in exchange for a fee waiver. Batches run every five minutes.

| Network | What you save |
| --- | --- |
| Optimism, Robinhood Chain and Arc | Ophis waives its 0.01% base fee. On a 1,000 USDC order, that saves 0.10 USDC. |
| Ethereum, Arbitrum, Avalanche, Base, BNB Chain, Gnosis, Ink, Plasma and Polygon | The upstream volume fee is waived when applicable. The Ophis base fee still applies. If the pair already has no upstream volume fee, there is no additional volume saving. |

Linea has no Smart Save schedule. If the app cannot load a current schedule, it [hides the option](/faq#smart-save-availability).

Price-improvement fees and other applicable costs still apply. The price can move while you wait. Your signed limit still applies, and the order can expire unfilled.

## Price improvement {/* #standard-price-improvement-capture */}

Price improvement is the extra amount a solver finds beyond the reference quote. Ophis keeps 80% of price improvement on volatile pairs, capped at 99 bps of volume, or 50% on stablecoin pairs, capped at 20 bps. You get the rest, including everything above the cap. Surplus is a different measure: it counts from your signed minimum, which includes your slippage allowance.

On Ophis-operated chains, improvement capture applies to **in-market orders**. Limit orders priced away from the market pay only the base fee.

The ten partner-hosted mainnets use CoW Protocol's orderbooks and solver network. Standard orders can incur an upstream volume fee plus quote-improvement or out-of-market surplus fees where eligible. The [Smart Save waiver](#smart-save) affects the volume fee only. Check the [upstream fee policy](https://docs.cow.fi/governance/fees) and final quote for the total cost.

<span id="arc-release-exception" />

## Arc fee policy {/* #arc-price-improvement-policy */}

Arc follows the same rules as the other Ophis-operated chains, and USDC/EURC counts as a stablecoin pair. Whether an order is in-market depends on its price compared with its reference quote, including orders entered as limit orders.

## Solana fee policy {/* #solana-fee-policy */}

[Native Solana swaps](/networks-assets#native-solana-swaps) use their own schedule.

| Component | Stablecoin pairs | SOL against a stablecoin | Other pairs |
| --- | --- | --- | --- |
| Ophis base fee | 1 bp (0.01%) | 1 bp (0.01%) | 5 bp (0.05%) |
| Share of improvement over the quoted output | 50%, capped at 0.20% of the trade | 50%, capped at 0.99% of the trade | 50%, capped at 0.99% of the trade |

Your wallet pays the Ophis fee in SOL, including when you swap two other tokens. Before you sign, the quote shows the estimated fee and the maximum SOL that Ophis can collect. Settlement uses the actual swap output to calculate Ophis’s capped share of price improvement. You receive the full buy-token output, and the SOL fee is a separate charge in the same transaction.

Your wallet pays the Solana network fee, including when an included transaction fails. A successful market swap returns temporary storage deposits in the same transaction. If your wallet needs a new token account to hold what you receive, its separate SOL deposit stays in that account until you empty and close it.

## Bridge costs {/* #bridge-and-conversion-routes */}

| Route | Fee treatment |
| --- | --- |
| NEAR Intents, including external deposits | 3 bps Ophis app fee plus provider costs in the quote |
| Across | 10 bps Ophis app fee plus provider costs in the quote |
| Relay | 3 bps Ophis app fee plus provider costs in the quote |
| Direct NEAR deposit | Uses the NEAR quote's fees |
| Direct Circle bridge | Uses the route quote's fees |
| [Bitcoin and Lightning](/networks-assets#bitcoin-and-lightning) | Review the protocol and network fees in sats. Claim or refund transactions can cost extra. |
| [TENET and Solana USDT](/networks-assets#tenet) | Review the delivery fee, any requested destination gas and the source transaction cost. An approval or a separate swap can require additional gas. |
| Source approval, deposit and destination execution | Network gas costs |

See [Networks & assets](/networks-assets) for funding and recovery requirements.

## Direct swap costs

For a direct wallet route, review the selected quote, displayed Ophis fee and network gas before confirming the transaction. Batch-auction improvement capture does not automatically describe these routes.

## Private swap costs

Private mode charges **0.1% (10 bps) of swap output** to Ophis, plus pool fees, broadcaster fees and applicable shielding or withdrawal costs. This is separate from the public batch-auction schedule. The broadcaster fee depends on the network, transaction and payment mode; review the current quote before authorizing.

Production private swaps use public native-currency gas credit held by the broadcaster, separate from shielded assets. Top-ups require public-wallet gas and chain finality. Successful and reverted attempts charge actual gas plus the reviewed margin; unused reservation returns to credit. Refunds require the operator's enabled signing service and have a processing allowance that can leave a small remainder. See [funding transaction fees](/privacy-pools#fund-transaction-fees) and [refunding unused credit](/privacy-pools#refund-unused-fee-credit).

## Fee collection {/* #how-its-collected */}

For standard orders, the app and SDK record the base fee and applicable improvement policy in `appData`. The table below describes the standard order. An Ophis-operated [Smart Save](#smart-save) order omits the Ophis base fee from both the quote and signed order.

| Setting | Ophis-operated chains | partner-hosted chains |
| --- | --- | --- |
| Base fee in `appData` | 1 bp | 1 bp |
| Improvement capture | Backend policy | CIP-75 `priceImprovementBps` with a `maxVolumeBps` cap |
| Declared fee validation | Backend rejects a declared fee below 1 bp for the Ophis recipient | The hosted backend validates `appData` |

:::tip[Building an integration]

For standard orders on Ophis-operated chains, write the base fee in `appData` and leave improvement capture to the backend. On partner-hosted chains, include both entries. The [SDK helpers](/partners) handle this distinction. Removing a fee alone does not schedule an order.

:::

<span id="what-you-save-versus-a-typical-amm" />

## Compare execution costs {/* #comparing-execution-costs */}

Compare the final amount received for the same token pair and trade size, including wallet gas. Solver routes that use an AMM also incur its pool fees.

## Next

<Cards>
<Card icon="globe" title="Networks and assets" href="/networks-assets">Check the settlement and bridge path for your trade.</Card>
<Card icon="braces" title="SDK integration" href="/partners">Build orders with the fee metadata for your chain.</Card>
<Card icon="gift" title="Trade rewards" href="/trade-rewards">See the USDG campaign and claim steps.</Card>
</Cards>
