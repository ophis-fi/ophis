---
id: widget
title: Embeddable swap widget
description: Embed the Ophis swap app in a React or JavaScript site.
sidebar_label: Swap widget
sidebar_position: 3
---

# Embeddable swap widget

Embed the Ophis swap app so users can trade from your site.

<Cards>
<Card icon="app-window" title="Embedded swaps">Load swap.ophis.fi in an iframe on your page.</Card>
<Card icon="wallet" title="Wallet connection">Pass an EIP-1193 provider to connect a wallet inside the widget.</Card>
<Card icon="receipt" title="Fee configuration">The widget applies the Ophis fee policy for the selected chain.</Card>
</Cards>

## Install for React {/* #react-recommended */}

<Steps>

1. **Install the package.** The wrapper requires React and React DOM 19.1.2. If your app uses another release, use the [JavaScript integration](#vanilla-js).

   ```bash
   npm install @ophis/widget-react react@19.1.2 react-dom@19.1.2
   ```

2. **Render the widget.** Add `OphisWidget` to your page.

   ```tsx
   import { OphisWidget } from '@ophis/widget-react';

   export function Swap() {
     return (
       <OphisWidget
         params={{ tradeType: 'swap', width: '450px', height: '640px' }}
         onReady={() => console.log('Ophis widget ready')}
       />
     );
   }
   ```

3. **Connect a wallet.** Pass an EIP-1193 injected wallet as `provider`.

</Steps>

The wrapper supplies `baseUrl` and `appCode` automatically.

## Install for JavaScript {/* #vanilla-js */}

<Steps>

1. **Install the library.** Use the widget library shown below, configured to load the Ophis host.

   ```bash
   npm install @cowprotocol/widget-lib
   ```

2. **Create the widget.** Add a container with the ID `ophis-widget`, then point the widget at Ophis.

   ```ts
   import { createCowSwapWidget } from '@cowprotocol/widget-lib';

   const container = document.getElementById('ophis-widget')!;
   createCowSwapWidget(container, {
     params: {
       baseUrl: 'https://swap.ophis.fi', // the Ophis host
       appCode: 'ophis',
       tradeType: 'swap',
       width: '450px',
       height: '640px',
     },
   });
   ```

</Steps>

:::tip[Use the default fee policy]

Leave `partnerFee` unset to use Ophis's base and price-improvement fees. An explicit `partnerFee` uses that volume-fee `bps` value in place of the default policy.

:::

## Widget configuration {/* #configuration */}

| Field | Default via `@ophis/widget-react` | Purpose |
| --- | --- | --- |
| `baseUrl` | `https://swap.ophis.fi` | Iframe host; override for a self-hosted or staging Ophis. |
| `appCode` | `ophis` | Tags orders in appData. Set it to your registered code to see your volume in the [earnings report](/partners#verifying-your-earnings-get-earningsappcode). |
| `partnerFee` | Unset | The iframe applies the Ophis base and price-improvement fees. |
| `partnerFee.recipient` | Ophis Safe when overridden | Pinned by the React wrapper. |
| `chainId`, `sell`, `buy`, `theme`, `tokenLists` | Upstream defaults | [Widget parameters](https://www.npmjs.com/package/@cowprotocol/widget-lib) pass through. |

## Choose a theme {/* #theming */}

Set `theme` to `'light'`, `'dark'` or a full palette object. The default uses Ophis app styling.

## Run the demo {/* #live-demo--copy-paste-snippets */}

<Steps>

1. **Open the examples.** Use [examples/widget-embed/](https://github.com/ophis-fi/ophis/tree/main/examples/widget-embed) for React, Next.js, vanilla JS and raw iframe snippets.
2. **Start the demo.** Run `npx serve .` in that folder and open `index.html`.

</Steps>

## Hosting and settlement {/* #notes */}

| Chains | Orderbook |
| --- | --- |
| Optimism, Robinhood Chain, Arc | Ophis self-hosted orderbooks |
| Ethereum, Base, Arbitrum, Polygon, BNB, Gnosis, Avalanche, Linea, Plasma, Ink | `api.cow.fi` |

The widget selects the orderbook for the chosen chain. On eligible same-chain swaps, Smart Save keeps the configured order fees on hosted orderbooks. On Optimism, Robinhood Chain and Arc, Smart Save requires the default Ophis base fee with no widget fee override.

## Cross-chain swaps

The hosted widget at `swap.ophis.fi` loads route updates when the iframe reloads. Integrations using that host can use new routes without upgrading the React package. Self-hosted integrations need the corresponding frontend build.

- Choose different networks to see eligible [Circle CCTP, TENET and NEAR Intents routes](/networks-assets). Availability depends on the token, direction, wallet and current quote.
- Select Bitcoin in the token picker for [on-chain BTC or Lightning](/networks-assets#bitcoin-and-lightning). A Lightning payout requires a valid fixed-amount mainnet invoice.
- Leave `disableCrossChainSwap` unset for cross-chain swaps. Set it to `true` for same-chain swaps only. Direct transfers require Swap mode. Hosts that configure widget callbacks in `hooks` or require a price-impact check through `disableTrade` retain the standard order flow.
- A forced swap deadline excludes Smart Save and bridge routes that require a separate conversion order. NEAR Intents external deposit quotes use 1% slippage, adjusted to fit the configured minimum and maximum.
- If you disable new transfers, users can still manage saved Bitcoin and NEAR Intents swaps from the same browser and site.
- Check the [route fees](/fees#bridge-and-conversion-routes) before signing. An order’s `appCode` and `partnerFee` apply to orderbook orders. Direct wallet transfers and external deposits do not generate those order events or collect an orderbook partner fee.

Keep the source transaction hash and reopen the same site in the same browser with the original wallet for tracking. Browsers can isolate widget storage by site. For Bitcoin orders that use swap keys, save and verify the encrypted backup before funding.

A self-hosted iframe host must allow third-party framing: set CSP `frame-ancestors` to the embedding origins you intend to support and omit a conflicting `X-Frame-Options: SAMEORIGIN` header. The hosted app already allows framing. Users confirm wallet transactions in their wallet. External deposits follow the payment instructions in the widget.

| License | Value |
| --- | --- |
| Widget | GPL-3.0-or-later |

## Next

<Cards>
<Card icon="receipt" title="Fees" href="/fees">Read the fee policy for each settlement path.</Card>
<Card icon="network" title="Networks and routes" href="/networks-assets">Check network and bridge support.</Card>
<Card icon="bot" title="Agent integration" href="/ai-agents">Build a programmatic integration with MCP or the SDK.</Card>
</Cards>
