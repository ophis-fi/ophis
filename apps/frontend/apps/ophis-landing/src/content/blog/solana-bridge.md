---
title: "Solana Bridge: How to Bridge ETH to Solana and SOL to ETH"
description: "Compare Solana bridge fees and learn how to move ETH, SOL or USDC between Ethereum, Solana, Base and Arbitrum in the Ophis swap app."
slug: "solana-bridge"
primaryKeyword: "solana bridge"
author: "Ophis"
pubDate: 2026-11-26
updatedDate: 2026-12-20
tags: [solana, bridging, cross-chain, near-intents]
draft: false
cover: ./solana-bridge.cover.jpg
coverAlt: "Ophis emblem at the centre of a saffron orbit ring, with the Solana and Ethereum logos on opposite nodes joined by a highlighted route."
---

A **Solana bridge** lets you move value between Solana and another blockchain, such as Ethereum, Base or Arbitrum. The same [Ophis swap app](https://swap.ophis.fi/) handles native token swaps and supported cross-chain routes through **NEAR Intents**. You can move USDC to another network or change the token along the way, for example by selling SOL on Solana and receiving USDC on Base. The app shows which routes are available for your token and amount. If both tokens are on Solana, you do not need a bridge: [swap on Solana](/swap/solana/) instead. [Ophis networks and bridge routes](https://docs.ophis.fi/networks-assets/#externally-funded-swaps-through-near-intents)

## How does a Solana bridge work?

The bridge takes funds on the source network and arranges delivery on the destination. What arrives depends on the route:

| Bridge design | What you receive |
| --- | --- |
| Lock and mint | A wrapped token that represents assets locked on the original network. |
| Burn and mint | A fresh copy of the issuer’s token on the destination. Circle’s Cross-Chain Transfer Protocol uses this approach for USDC. |
| Cross-chain swap | The token you selected on the destination. NEAR Intents gets competing quotes from market makers and tracks delivery after the source deposit. |

Check the full token and network names on the quote. Several tokens can use the same ticker, and an app or exchange may accept only one version. For USDC, use Circle’s list to verify the token on the destination. [Circle’s bridge documentation](https://developers.circle.com/cctp) · [Circle’s official USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [NEAR Intents cross-chain swap documentation](https://docs.near-intents.org/integration/distribution-channels/1click-api/about-1click-api)

## Moving USDT with TENET

For USDT between Solana and Ethereum or Arbitrum, the app may offer [TENET](https://docs.ophis.fi/networks-assets/#tenet). Connect both wallets and verify the receiving address, delivery fee and source gas. Keep the source transaction reference until delivery. Follow the selected route’s instructions. The deposit steps below apply to NEAR Intents.

## How to bridge from Solana to Ethereum, Base or Arbitrum

1. In the [Ophis swap app](https://swap.ophis.fi/), open the token picker under **You sell** and choose a token on Solana. Under **You receive**, choose the asset and network you want. Choose a different destination network for a bridge; a swap that starts and ends on Solana stays on Solana.
2. Enter your destination wallet address and a **refund address on Solana**. Double-check both addresses before requesting a quote.
3. Review the exact deposit, minimum received and deadline. Confirm the quote to save the transfer, then send the quoted amount from your Solana wallet to the shown deposit address. Include a memo if the app asks for one. Keep enough SOL to pay the sending fee.
4. Track delivery or refund in the app. Keep the saved transfer and the Solana transaction reference until the transfer is complete.

## How to bridge from Ethereum, Base or Arbitrum to Solana

1. Connect the wallet that holds your funds and choose the token and source network.
2. Select a Solana asset to receive, such as SOL or USDC when available, and enter a Solana address you control.
3. Review the minimum received and costs, then follow your wallet’s prompt. An ERC-20 token such as USDC may need an approval before you sign the order. Selling native ETH can require a network transaction.
4. Follow the status through destination delivery and check your balance on Solana.

For a comparison of these steps with other routes, see the [Ophis crosschain swap guide](/blog/crosschain-swap/).

## How much does a Solana bridge cost and how long does it take?

The cost of a Solana bridge depends on the asset, amount, source network and available route. Ophis's published fee for the NEAR Intents app route, including external-source deposits, is 3 basis points (0.03%) plus provider costs reflected in the quote. Direct deposit quotes have their own fee treatment. Source transactions and approvals can also cost network fees.

To compare Solana bridge fees, request quotes for the same source token, amount and destination token at approximately the same time. Compare the expected output and minimum received, then account for separately charged wallet fees and any destination gas you will need. Do not subtract costs already included in the quoted output. A lower advertised bridge fee does not necessarily leave you with more tokens.

Delivery time depends on source confirmations and the selected route. Follow the transfer status until the receiving asset arrives. See [Ophis bridge costs](https://docs.ophis.fi/fees/#bridge-and-conversion-routes) and the [guide to comparing bridge fees across networks](/blog/crosschain-swap/).

## FAQ

### How do I bridge ETH to Solana?

In the Ophis swap app, select ETH on Ethereum under **You sell** and the desired token on Solana under **You receive**, such as SOL or USDC when a route is available. Enter your Solana receiving address, check the minimum received and authorize the source flow. ETH and SOL are different assets; a cross-chain swap delivers the token you choose, not native Ethereum ETH on Solana.

### Can I bridge SOL to Ethereum or Base?

To bridge SOL to ETH, select SOL on Solana and ETH on the intended destination network. You can also request a quote for USDC instead of ETH. For a supported route, provide the destination address and a Solana refund address, then fund the quoted deposit with your Solana wallet. Check the quote and track destination delivery.

### How do I bridge USDC from Arbitrum or Ethereum to Solana?

Select USDC on the source network and USDC on Solana as the receiving asset. Confirm the token identities using [Circle's official USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), and enter your own Solana address. Ophis uses its supported NEAR Intents route for cross-chain swaps involving Solana; the live quote determines whether the requested pair and amount can be transferred.

### Can I check a Polygon or Base to Solana bridge?

The Ophis network list does not guarantee a Polygon-to-Solana or Base-to-Solana route for every token and amount. In the same swap form, check whether your Polygon or Base asset is offered under **You sell** and a Solana asset under **You receive**. Only an executable quote confirms the requested route. If one is available, verify the receiving address, fees and minimum received before authorizing. Do not fund a transfer without a quote.

### Do I need a bridge to swap two Solana tokens?

No. A swap that starts and ends on Solana does not cross a bridge. Ophis swaps SOL and SPL tokens natively on Solana with a Solana wallet. [Swap on Solana](/swap/solana/)

### Do I need SOL to receive tokens on Solana?

You can receive tokens at a Solana address. Your wallet usually needs a small SOL balance when you later send or swap those tokens on Solana. [Solana network fees](https://solana.com/docs/core/fees)

### What happens if a Solana bridge transfer fails?

Check the saved transfer before sending again. For the externally funded NEAR Intents flow, a refund goes to the source-chain refund address when the provider can return the funds. Refunds can take time and incur costs. If the status is unclear, use the app’s recovery flow with the transaction reference. [Ophis delivery and recovery instructions](https://docs.ophis.fi/networks-assets/#externally-funded-swaps-through-near-intents)

## Check your bridge quote

**[Check a Solana bridge quote in Ophis](https://swap.ophis.fi/).**
