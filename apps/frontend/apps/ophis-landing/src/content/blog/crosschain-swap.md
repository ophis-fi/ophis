---
title: "Crosschain Swap: How to Compare Bridge Fees and Routes"
description: "Compare bridge fees and cross-chain swap routes, understand bridging versus swapping, and check the minimum received in the Ophis swap app."
slug: "crosschain-swap"
primaryKeyword: "crosschain swap"
author: "Ophis"
pubDate: 2026-09-06
updatedDate: 2026-12-21
tags: [crosschain-swap, cross-chain, swaps, bridging]
draft: false
cover: ./crosschain-swap.cover.webp
coverAlt: "A glowing token crosses a saffron Ophis route between two separate blockchain network islands."
---

**A crosschain swap exchanges an asset on one blockchain for an asset on another. It combines the steps needed to reach your chosen token and network, so you do not have to arrange each step separately.**

Perhaps your funds are on one network, but the app you want to use runs on another. Or you want to exchange a token in your wallet for an asset on a different blockchain. A crosschain swap, also written “cross-chain swap,” helps connect those starting and finishing points.

Ophis brings same-chain swaps and supported cross-chain routes into [one swap interface](https://swap.ophis.fi/). Select what you have, choose the token and network you want to receive, and review the quote before authorizing the trade.

## What does a crosschain swap change?

Two details matter whenever you hold a crypto asset: **which token it is and which network it is on**.

For example, a hypothetical swap might start with USDC on Ethereum and finish with ETH on Base. The token changes from USDC to ETH, and the network changes from Ethereum to Base.

Another route might start with USDC on one network and deliver USDC on another. The token name looks the same, but its location changes. Availability depends on the service and the specific route.

This matters because apps use balances on particular networks. Having a token in your wallet does not mean every app can use it wherever it sits.

## Crosschain swap vs bridge: what is the difference?

A bridge moves value between blockchains. A crosschain swap can combine that movement with exchanging one token for another. Some services offer both within the same interface, so the names can overlap.

| Action | What it does | Illustrative example |
| --- | --- | --- |
| Same-chain swap | Exchanges tokens on one network | USDC to ETH, both on Ethereum |
| Bridge | Moves value from one network to another | USDC on Ethereum to USDC on Base |
| Crosschain swap | Combines a change of network with the desired token outcome | USDC on Ethereum to ETH on Base |

The practical question is the same in each case: **Will this route deliver the asset I need on the network I intend to use?**

## When would you use a crosschain swap?

### You want to use an app on another network

You may have funds available on one blockchain while a service you want to use requires a balance on another. A supported cross-chain route can help you get the right asset to that destination.

### You want to receive a different asset

Sometimes moving the same token is only half the job. If you also need to exchange it, combining the steps can reduce the number of interfaces you have to navigate.

### You want fewer scattered balances

Using several networks can leave you with small balances in different places. Moving supported assets to a chosen destination may make them easier to manage. Check the costs first: a small transfer can lose much of its usefulness if fees consume a large share of it.

## How Ophis helps with cross-chain swaps

Ophis connects its swap experience to cross-chain providers including Across, Relay, NEAR Intents and configured Circle routes. The app requests supported routes so you can review the outcome without arranging every step in a separate service.

The app covers the supported EVM mainnets, including Arc, and native swaps on Solana. The SDK and hosted MCP server build ERC-20 orders for the supported EVM mainnets only. The standalone app also supports Bitcoin, Solana, Monad, Hyperliquid (Hypercore), X Layer, Sui, Tron, Starknet and Zcash as NEAR sources and destinations where assets and quotes permit. External-source deposits are a separate flow from SDK/MCP orders. See the [Ophis supported-chain list](https://ophis.fi/supported-chains/).

See [how to swap USDC on Arbitrum for BTC](/swap/bitcoin/) for a step-by-step example. For [Bitcoin and Lightning](https://docs.ophis.fi/networks-assets/#bitcoin-and-lightning), choose the payment network before entering a destination. Save the encrypted backup if the app asks you to create swap keys. The order panel shows when to claim a payout or request a refund.

For [TENET](https://docs.ophis.fi/networks-assets/#tenet), review delivery fees and network gas. If your route swaps tokens first, the bridge needs separate confirmation after the swap settles.

Arc has direct Circle routes for configured assets and a separate Ethereum WBTC → Ethereum cirBTC → Arc cirBTC conversion flow, which runs as two separate steps. Exact-input, same-wallet EOA restrictions and recovery details are in [Networks & assets](https://docs.ophis.fi/networks-assets).

If Robinhood Chain is your destination, the [Ophis Robinhood Chain swap guide](https://ophis.fi/blog/dex-aggregator-robinhood/) explains how to check assets and review a same-chain trade once your funds arrive.

**Network support does not mean every route is available in both directions.** Your starting network, destination, token pair, and amount all affect whether a quote can be offered. Use the app's available options and live quote to check your particular swap.

**[Check your crosschain swap route on Ophis](https://swap.ophis.fi/).**

## How to make a crosschain swap with Ophis

### 1. Choose how to fund the swap

Open [the Ophis swap app](https://swap.ophis.fi/). Confirm which network holds the asset you want to sell. Connect a compatible EVM wallet for batch-auction orders; an externally funded route can use a separate source wallet.

### 2. Choose the starting token and network

Select your source network, the token you are selling, and the amount. Check the available balance on that specific network.

### 3. Choose the destination token and network

Select the asset you want to receive and where you want it delivered. If the app asks for a receiving address, use an address you control on the correct destination network.

### 4. Review the available quote

Check the estimated output, minimum received, route costs, and delivery estimate where provided. Make sure the destination is correct before continuing.

If a route is unavailable, another amount or supported pair may have a quote. Do not assume that increasing your tolerance for price changes will solve a route-availability problem.

### 5. Authorize the order or fund the deposit

For a batch-auction route, you may need to approve a token and sign an order. For an external NEAR source, enter a refund address on the sending network, confirm the quote, then send the exact deposit before its deadline with any required memo. Keep the saved transfer for tracking and recovery. Review each wallet request and source network fee.

### 6. Follow delivery through to completion

A crosschain swap has more than one stage. Completion on the starting network does not necessarily mean the destination asset has arrived. Follow the order status and check the receiving balance before treating the whole swap as finished.

For more background on choosing a trade and signing an order, read [Getting started with Ophis](https://docs.ophis.fi/getting-started/).

## What should you check before confirming?

### The amount you will receive after costs

A low advertised fee is only one part of a swap. Compare the expected final amount alongside any minimum received figure and separate costs shown.

For illustration, if two routes start with the same 100 units and deliver 98.8 or 98.2 units of the same destination asset, the first provides more output. Delivery time and other route conditions may still affect your choice.

Ophis has its own trading fees, and a cross-chain route can add provider and network costs. The [pricing page](https://ophis.fi/pricing/) explains the Ophis fee model; review your route's quote for the specific trade. The amounts in the example above are illustrative, not live quotes.

### Any gas needed in your wallet

Supported Ophis token orders let solvers handle swap settlement gas. Token approvals and other direct transactions can still require the source network's gas token. Cross-chain provider costs also remain relevant even when an order is described as gasless. The [gasless swaps explanation](https://ophis.fi/blog/gasless-swaps-how-intents-work/) covers this distinction.

### The destination address and asset

Check the receiving address, network, and token together. Similar names do not guarantee that two tokens are the same asset, and the intended recipient must be able to use the destination address.

### Delivery time and route status

Cross-chain delivery depends on more than the first transaction. Network confirmations, provider processing, and available liquidity can affect the time needed.

Check the status if delivery takes longer than expected. Review the selected provider's recovery or refund process when relevant; do not assume every route handles delays in the same way.

## How do you compare bridge fees across networks?

Ophis's [published bridge fee schedule](https://docs.ophis.fi/fees/#bridge-and-conversion-routes) distinguishes the app fee from provider and network costs:

| Supported route in the app | Fee treatment |
| --- | --- |
| NEAR Intents, including external-source deposits | 0.03% (3 bps) Ophis app fee plus provider costs in the quote |
| Across | 0.10% (10 bps) Ophis app fee plus provider costs in the quote |
| Relay | 0.03% (3 bps) Ophis app fee plus provider costs in the quote |
| Direct NEAR deposit or direct Circle bridge | Fees from the selected provider quote |

These are app-fee terms, not total transfer costs or a ranking of providers. For every executable route, compare the same source asset and amount, destination asset and network, expected and minimum output, and any separately charged wallet fees. Different providers may support different routes. The app's live quote determines availability, and gas, price impact and delivery conditions can change the result.

### How do Ethereum bridge fees compare across L2s?

For USDC bridging from Ethereum to Base, Arbitrum or Optimism, all three destination networks are in the configured Circle bridge network set. A supported direct Circle transfer uses the route quote's fees, not Ophis's standard batch-auction fee. These direct routes require an eligible same-wallet EOA and exact-input amount. Other providers have the app-fee terms above where their routes are available.

There is no fixed cheapest L2 destination. Compare the USDC delivered for the same source amount, source approval and transaction costs, and any destination gas you need. The right destination also depends on where you want to use the asset. See [Circle route requirements](https://docs.ophis.fi/networks-assets/#arc-and-circle-bridges) and the [supported-chain list](/supported-chains/).

### Is a bridge aggregator better than manual bridging?

A bridge aggregator can combine the steps of finding a supported bridge and exchanging the destination token in one interface. Manual bridging may require separate bridge and swap quotes or transactions. Compare the amount delivered, separate fees, delivery and recovery steps for the same starting amount and destination. An aggregator is not automatically cheaper, and a provider must support the route before you can use it.

## Can Ophis swap from or to Bitcoin or Solana?

Yes. The standalone app supports Bitcoin and Solana as NEAR sources and destinations when supported assets and a live quote are available.

For an EVM order delivering to Bitcoin or Solana, provide a destination address you control and authorize the source flow. Receiving does not require a second wallet connection. To start with BTC or a supported Solana balance, select it under **You sell**; review the quote and refund address, then fund the deposit from your source wallet.

Delivery is a separate stage and is not instant. The [NEAR Intents section of Networks & assets](https://docs.ophis.fi/networks-assets#externally-funded-swaps-through-near-intents) covers deposits, delivery tracking and refunds.

A swap that starts and ends on Solana is not a crosschain swap. Ophis handles it natively with a Solana wallet, without a deposit address: see [Swap on Solana](/swap/solana/). For both directions between Solana and Ethereum, Base or Arbitrum, read the [Solana bridge guide](/blog/solana-bridge/).

## FAQ

### What is a crosschain swap?

A crosschain swap exchanges an asset on one blockchain for an asset on another. It can combine a token exchange with moving value between networks.

### What is the difference between bridging and swapping?

A bridge focuses on moving value between networks. A crosschain swap can include a bridge and a token exchange within one coordinated flow. Some services use both terms for overlapping features.

### Can I swap from any blockchain to any other?

No. Routes depend on supported source networks, destinations, tokens, amounts, and liquidity. A network appearing in a support list does not guarantee every possible connection.

### How long does a crosschain swap take?

There is no single time for every route. Review any estimate provided, then follow the swap status until destination delivery completes.

### Does gasless mean the crosschain swap is free?

No. Gasless describes how certain settlement transactions are handled. Trading and provider fees can still apply, and some wallet actions require gas.

### What happens if no route is available?

You cannot complete the selected swap without an executable route. Check another supported amount or asset pair, or try again when liquidity and route availability change.

## Find a route for your next swap

Start with three details: the asset you have, the network it is on, and what you want to receive. Ophis helps you check the available route and review the result before signing.

**[Open Ophis and check your crosschain swap quote](https://swap.ophis.fi/).**
