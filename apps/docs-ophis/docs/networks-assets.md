---
id: networks-assets
title: Networks, bridges & assets
description: Find supported networks, bridge routes, wallet requirements and token information for Ophis swaps.
sidebar_label: Networks & assets
---

# Networks, bridges & assets

Use the swap app's token pickers to choose a network, asset and route.

> **Unichain retired (19 November 2026).** Chain 130 is no longer supported for new swaps, bridge routes or agent orders. Older clients may still list it; do not submit new trades there. Historical trades remain onchain.

Published packages from before retirement can still map chain 130. Reject it explicitly regardless of SDK version; source coverage below does not imply those older releases removed it.

## Network coverage {/* #app-parser-and-sdk-coverage */}

| Surface | Coverage |
| --- | --- |
| Swap app and CLI | 14 EVM networks, including the Sepolia testnet; see [the network list](/getting-started#supported-networks) |
| SDK source and hosted MCP | 13 EVM mainnets, including Arc (5042), with chain-specific orderbook and signing-domain helpers |
| Vault-order builder | Current `@ophis/safe-swap` source uses the SDK for ERC-20 presigned orders on 13 EVM mainnets, including Arc |
| Intent parser | 13 chain slugs, including `arc` |
| Swap app, native Solana swaps | SOL and SPL tokens with a Solana wallet; see [Native Solana swaps](#native-solana-swaps) |
| Swap app and [widget](/widget#cross-chain-swaps) through NEAR Intents | Bitcoin, Solana, Monad, Hyperliquid (Hypercore), X Layer, Sui, Tron, Starknet, Zcash |
| Swap app and widget, [Bitcoin and Lightning](#bitcoin-and-lightning) | BTC and supported stablecoins, subject to the live pair and direction |
| Swap app and widget, [TENET](#tenet) | Supported EVM token transfers. The native Solana source flow is available in the standalone app. |

| Orderbook operator | Networks |
| --- | --- |
| Ophis | Optimism, Robinhood Chain, Arc |
| Partner-operated | Ethereum, Arbitrum, Avalanche, Base, BNB Chain, Gnosis, [Ink](https://ophis.fi/swap/ink/), Linea, Plasma, Polygon |

Use the SDK's chain-specific orderbook and signing-domain helpers for Arc orders.

| Arc setting | Value |
| --- | --- |
| Chain ID | 5042 |
| Orderbook | `https://arc-mainnet.ophis.fi` |
| EIP-712 settlement | `0x78799F98276efba1EdeeD32eae03a3fd8Cdfec3A` |
| Gas currency | USDC |
| Native balance decimals | 18 |
| ERC-20 USDC decimals | 6 |

Arc's native and ERC-20 USDC interfaces access the same balance. Use the ERC-20 interface for token amounts and bridging. See [Arc fees](/fees#arc-price-improvement-policy).

## Native Solana swaps {/* #native-solana-swaps */}

Open [Solana in the swap app](https://swap.ophis.fi/#/swap?network=solana) to trade SOL and supported SPL tokens on Solana. Choose the pair and amount, review the minimum you will receive, then confirm once in your wallet.

| Item | Details |
| --- | --- |
| Wallet | A Solana wallet: Wallet Standard browser wallets such as Phantom and Solflare, or a mobile wallet by QR code through WalletConnect |
| Assets | SOL and SPL tokens. Search by symbol or name, or paste a mint address |
| Settlement | Both transfers settle in one transaction. The [Ophis settlement program](https://explorer.solana.com/address/BJZ5yma22Km3fsfrEEdZVGygdrcwoschb6uUNqQWaQ9h) enforces your minimum. If an included transaction fails, both swap transfers revert and your wallet still pays the Solana network fee |
| Direct liquidity | Raydium, Orca, Meteora, Manifest, PumpSwap, Saros and DOOAR |
| Via Jupiter | Ophis also requests routes through Orca Whirlpools, Raydium CLMM, Scorch and BisonFi. Availability depends on the pair, amount and executable quotes |
| Receipt | Open **Account → Recent Activity**, select the swap and choose **View settlement** to see the transaction on Solana Explorer |
| Fees | [Solana fee policy](/fees#solana-fee-policy) |
| SDK and MCP | Not covered. They build EVM orders only |
| Intent API | Not covered. It returns a parsed intent, not an order |

Temporary storage deposits return to your wallet in the same market swap. Older orders that still have a separate order account keep their **Cancel order** or **Reclaim account rent** actions in the receipt.

You can buy or sell by mint address when Ophis finds enough liquidity for your amount. Orca routes support ordinary Token-2022 transfers, including PYUSD and USDG while their transfer fees are zero and their transfer hooks are inactive. Mints that charge a transfer fee or invoke a custom transfer program are currently unavailable.

For cross-chain transfers, check the selected quote for [NEAR Intents](#externally-funded-swaps-through-near-intents) or [TENET USDT](#tenet).

## Bitcoin and Lightning

In the [swap app](https://swap.ophis.fi/) or [widget](/widget#cross-chain-swaps), select Bitcoin and choose **Bitcoin · On-chain** or **Bitcoin Lightning**. Available pairs depend on the stablecoin, network, amount and direction. If the app quotes a [NEAR Intents deposit](#externally-funded-swaps-through-near-intents), use its deposit instructions instead.

1. **Check the payment network.** To receive BTC on-chain, supply a Bitcoin mainnet address. To receive over Lightning, paste an unexpired Bitcoin mainnet invoice with a fixed amount in whole sats. When paying over Lightning, pay the invoice shown for this order.
2. **Protect the recovery keys.** For a route that asks you to encrypt swap keys, create a separate password. Ophis cannot reset it. Before paying, select **Download encrypted backup** in the standalone app. In the widget, select **Export encrypted backup**, save the text outside the widget and paste the saved copy back to verify it. Keep the backup and password safe and separate.
3. **Fund once.** Verify the destination, amount, [fees](/fees#bridge-and-conversion-routes) and deadline. Follow the order’s payment instructions. Keep the panel open to track it. If payment is pending or uncertain, check the transaction in your wallet before doing anything else.
4. **Recover a transfer.** Open **BTC swaps and backups**. Unlock the stored keys or choose **Restore backup** with your encrypted file or backup text and your password. A restored order is for recovery only. Never pay it again. Check the order status and use **Claim payout**, **Request early refund** or **Refund after timeout** when offered.

Some USDC transfers settle through an Arbitrum account. Save an updated backup if prompted. Check the asset and network of any refund. Transferring a settled refund from Arbitrum requires ETH there.

## TENET

The swap app and widget can bridge supported USDT0, XAUT0 and USAT pairs. The token name can vary by network. For example, Ethereum uses USDT where Arbitrum uses USDT0. Choose an exact amount to sell and check the destination token and the receiving wallet.

- **EVM transfers.** Connect your wallet on the source network. Review the delivery fee, source gas and optional destination gas. If the route starts with a swap, wait for it to settle, then review the refreshed bridge fee and sign the transfer separately.
- **Solana USDT.** For routes between Solana and Ethereum or Arbitrum, connect both the Solana wallet and a personal EVM wallet. Check both addresses, the received amount and the network costs before authorizing the source transaction. Availability depends on liquidity and the route checks.
- **Follow delivery.** Save your source transaction hash. If you close the page, reopen the route with the same wallets and check the saved transfer. If the app asks for a missing hash, use the transaction from your wallet history. Confirm destination delivery before starting another transfer.

## NEAR Intents swaps {/* #externally-funded-swaps-through-near-intents */}

The swap app and widget accept external-source deposits through NEAR Intents and track destination delivery or refunds.

| Route requirement | Details |
| --- | --- |
| Additional sources and destinations | Bitcoin, Solana, Monad, Hyperliquid (Hypercore), X Layer, Sui, Tron, Starknet, Zcash |
| EVM receiving networks | Ethereum, Base, Arbitrum, Optimism, Polygon, BNB, Avalanche, Gnosis, Plasma, Robinhood Chain |
| Source funding | Quoted deposit amount, deadline and any required memo |
| Refund address | Address on the source chain |
| Hyperliquid (Hypercore) | Hypercore spot balances; exact-input routes with a source-chain refund address |
| Zcash | Mainnet transparent t1/t3 address |
| Network fees | Source-chain gas or transfer fees |

<Steps>

1. **Select your assets.** Choose the source in **You sell** and the destination in **You receive**.
2. **Review the quote.** Check the exact deposit, minimum receive amount, destination address, refund address and deadline.
3. **Fund the transfer.** Confirm the quote to save the transfer record, then send the quoted deposit from your source wallet with any required memo.
4. **Track delivery.** Keep the transfer record until delivery or refund completes; use the app's transaction-reference recovery to resume tracking.

</Steps>

:::tip[Check addresses before funding]

Use a refund address on the source chain. For Zcash, use a mainnet transparent t1/t3 address. Copy the deposit amount and memo from the saved quote.

:::

## Circle bridges {/* #arc-and-circle-bridges */}

The swap app and widget bridge assets through Circle between Arc, Ethereum, Base, Arbitrum, Optimism. USDC uses CCTP. EURC, cirBTC and WETH use Circle's token service where both networks have a supported mapping.

| Requirement | Details |
| --- | --- |
| Network set | Arc, Ethereum, Base, Arbitrum, Optimism |
| Swap type | Exact input |
| Wallet | Personal EOA without smart-account code |
| Recipient | Connected wallet |
| Gas | Required for approvals, conversion and bridge transactions |
| Recovery | Keep the pending transfer record for delayed attestation or minting |

**Ethereum WBTC to Arc cirBTC** takes two steps: convert WBTC on Ethereum, then bridge cirBTC to Arc.

Check the quoted fees, minimum receive amount and destination gas requirements before signing. Follow the transfer until destination delivery completes.

## Across bridges

The app also uses Across for supported cross-chain routes.

| App source route | Destination example |
| --- | --- |
| Optimism | Base |
| Polygon USDC | Robinhood Chain USDG |

For terminal swaps, use the [CLI's bridge source list](/cli#bridge-tokens).

## Relay bridges

The app also uses Relay for supported cross-chain routes, for example Plasma XPL to Base USDC.

## Tokenized assets {/* #tokenized-asset-labels */}

| Provider label | Source |
| --- | --- |
| Sunrise on Solana | Sunrise lists stocks issued by Backpack Securities. Ophis matches each token by its Solana mint address. |
| Ondo, xStocks, Coinbase, bStocks, Reality | Configured token-list metadata for the chain and contract |
| bStocks on BNB | Configured CoinGecko lists and naming conventions |
| Reality/rStock on Arbitrum | Configured CoinGecko lists and naming conventions |
| Robinhood Stock Tokens | Canonical-registry and corporate-action multiplier checks |

In the Solana token picker, hover over or tap the blue check beside the symbol to see what Ophis matched. On AAPL, **Listed on Sunrise** links to the [AAPL stock listing](https://app.sunrise.xyz/tokens/AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8). On USDC, **Official Circle token** links to [Circle’s USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), where you can compare the Solana mint.

For an eligible Sunrise order, follow [How to trade tokenized stocks on Solana](https://ophis.fi/blog/how-to-trade-tokenized-stocks-on-solana/) to review the USDC quote, wallet approval and order status.

Check the token contract, issuer disclosures and trading restrictions before swapping. Ophis displays Robinhood Stock Token restrictions and multipliers in the swap form.

## Private swaps

Select **Private** in the standalone swap app to open the RAILGUN shielded-wallet flow. It supports **Ethereum, Arbitrum and BNB Chain**. Private mode has its own token list, balances, quotes and broadcaster availability; public-mode network coverage does not apply.

1. Create or unlock the private wallet and keep its recovery material securely.
2. Shield supported assets from your public wallet. Approvals and deposits require public transactions; a deposit must synchronize and become **Spendable** before it can fund a private swap.
3. Review the supported pool route, minimum output, Ophis fee and broadcaster fee, then authorize the private transaction.
4. Use the saved transaction and recovery controls to reconcile pending activity before retrying or withdrawing.

Private swaps use supported Uniswap v3 pool routes rather than public batch auctions. Shielding and unshielding are public onchain actions; privacy does not mean that every transaction detail is hidden. Use the [Privacy pools guide](/privacy-pools) for supported assets, wallet setup, gas credit, refunds and recovery. See also [private-swap costs](/fees#private-swap-costs) and [security limits](/audits#private-wallet-security).

## Ethereum OTC trading {/* #otc-is-a-separate-ethereum-flow */}

The OTC desk lets you create, fill and cancel public orders through immutable escrow on Ethereum.

| Requirement | Details |
| --- | --- |
| Assets | WETH, USDC, DAI |
| Wallet | Standard EOA without contract or delegated code |
| Fill type | All-or-nothing |
| Transactions | Create, fill, cancel and approvals cost gas |
| Expiry | No automatic onchain order expiry |

:::warning[Cancel an open OTC order]

OTC orders stay open until filled or cancelled. A pending fill can race your cancellation; check the transaction result and order status.

:::

## Next

<Cards>
<Card icon="receipt" title="Fees" href="/fees">Review swap and bridge costs.</Card>
<Card icon="terminal" title="Ophis CLI" href="/cli">Choose a network from your terminal.</Card>
<Card icon="shield-check" title="Security and audits" href="/audits">Review settlement and wallet custody.</Card>
</Cards>
