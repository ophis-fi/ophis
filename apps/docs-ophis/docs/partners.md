---
id: partners
title: Partner integration
description: Build and submit Ophis swap orders with chain-specific signing, approval, fee and receiver-safety helpers.
sidebar_label: Partner integration
sidebar_position: 4
---

# Partner integration

Use the Ophis HTTP API or the partner SDK to quote, sign and track swaps from your app.

<Cards>
<Card icon="wallet" title="Sign with your wallet">Use an EOA, a Safe, or an MPC signer behind EIP-1271.</Card>
<Card icon="code" title="Control each order">Set the receiver, signing domain, and appData in your integration.</Card>
<Card icon="app-window" title="Embed the swap UI" href="/widget">Add the Ophis swap interface with the widget.</Card>
</Cards>

## HTTP quote API

The base URL is `https://compat.ophis.fi`. Check [enabled chains](https://compat.ophis.fi/healthz) before requesting a quote.

| Request | Result |
| --- | --- |
| `POST /sor/quote/v3` | Exact-input ERC-20 quote. Include `userAddr` for the unsigned order and signing data. |
| `POST /sor/submit` | Relay the wallet-signed order to the chain's orderbook. |
| `GET /sor/order-status/{chainId}/{orderUid}` | Read the fill status, amounts and settlement transaction. |

Public clients can send 60 requests per minute per IP at each Cloudflare location.
For authenticated access, send your server-side credential in the `X-Ophis-API-Key` header.
Your assigned request limit is shared across locations and all `/sor/` endpoints.
An invalid credential returns HTTP 401. Exhausting the quota returns HTTP 429 with `Retry-After`.

For example, send this JSON to `POST /sor/quote/v3` to price 100 USDC in WETH on Optimism. Amounts use the token's smallest unit.

```json
{
  "chainId": 10,
  "inputTokens": [{ "tokenAddress": "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", "amount": "100000000" }],
  "outputTokens": [{ "tokenAddress": "0x4200000000000000000000000000000000000006", "proportion": 1 }],
  "slippageLimitPercent": 0.3
}
```

Read the expected amount from `outAmounts[0]`. For execution, include the owner's `userAddr` when requesting the quote. The owner approves the chain's vault relayer, then signs `ophis.order` using `ophis.signing`. Submit `chainId`, `from`, `order`, `signature`, `signingScheme`, `fullAppData` and `quoteId` to `POST /sor/submit`. Copy the order, app data and quote ID from the same quote. Use the returned order UID to track settlement. The solver pays settlement gas. The quote returns `transaction: null` and `gasEstimate: 0`.

## Install the SDKs

<Steps>

1. **Install both SDKs.** Add ethers v6 or viem for hashing and signing.

   ```bash
   npm i @cowprotocol/cow-sdk @ophis/sdk
   # plus an EVM util lib for keccak256 + EIP-712 (ethers v6 or viem)
   ```

</Steps>

## Submit an order

The helpers select the orderbook, signing domain, relayer, and Ophis fee from `chainId`.

<Steps>

1. **Enroll the order owner.** Call `enrollOphisTrader` before submission to track the owner's trades; `blocking: true` stops submission if enrollment fails.
2. **Approve the sell token.** Send the approval from the order owner to `getOphisVaultRelayer(chainId)`.
3. **Build and sign the order.** Hash deterministic appData, set the receiver to the owner, and sign with the chain's domain.
4. **Submit the order.** Pass the full appData and its hash to `buildOphisOrderCreation`, then call `sendOrder`.

</Steps>

```ts
import {
  OrderBookApi,
  MetadataApi,
  SigningScheme,
  SupportedChainId,
  stringifyDeterministic,
} from '@cowprotocol/cow-sdk';
import type { OrderCreation } from '@cowprotocol/cow-sdk';
import { keccak256, toUtf8Bytes } from 'ethers';
import {
  enrollOphisTrader,
  buildOphisOrderMetadata,
  buildOphisOrderCreation,
  getOphisOrderbookUrl,
  getOphisOrderDomain,
  getOphisVaultRelayer,
} from '@ophis/sdk';

const signingScheme = SigningScheme.EIP1271;

await enrollOphisTrader(owner, { blocking: true });

await sellTokenAsOwner.approve(getOphisVaultRelayer(chainId), amount);

const doc = await new MetadataApi().generateAppDataDoc(
  buildOphisOrderMetadata({ chainId, referralCode: 'yourcode', isStablePair, signer: owner }),
);
const fullAppData = await stringifyDeterministic(doc);
const appDataHash = keccak256(toUtf8Bytes(fullAppData));

const order = { ...quote, receiver: owner, appData: appDataHash };
const signature = await signOrder(order, getOphisOrderDomain(chainId), signingScheme);

const orderBookApi = new OrderBookApi({
  chainId: chainId as SupportedChainId,
  baseUrls: { [chainId]: getOphisOrderbookUrl(chainId) } as Record<SupportedChainId, string>,
});
await orderBookApi.sendOrder(
  buildOphisOrderCreation({
    chainId,
    order,
    owner,
    fullAppData,
    appDataHash,
    signature,
    signingScheme,
  }) as unknown as OrderCreation,
);
```

For an EOA, use `SigningScheme.EIP712` and send the token approval from that EOA. For a Safe, send the approval as a Safe transaction.

:::tip[Approve from the order owner]

Resolve the relayer with `getOphisVaultRelayer(chainId)`. An approval from the Safe's connected owner sets that EOA's allowance; the Safe must approve its own tokens. Renew the allowance after a fill if the remaining amount is too small.

:::

## Chain settings

| Chain | Orderbook host | Settlement (`verifyingContract`) |
| --- | --- | --- |
| Optimism | `optimism-mainnet.ophis.fi` | `0x310784c7FCE12d578dA6f53460777bAc9718B859` |
| Robinhood Chain | `robinhood-mainnet.ophis.fi` | `0x886d9fd312F442C4E1f3cdeAE7b4AB73493e57cD` |
| Arc | `arc-mainnet.ophis.fi` | `0x78799F98276efba1EdeeD32eae03a3fd8Cdfec3A` |
| Partner-hosted: Ethereum, Base, Arbitrum, Gnosis, Polygon, Avalanche, BNB, Linea, Plasma, Ink | Resolve with `getOphisOrderbookUrl(chainId)`; URL slugs differ from chain names | `0x9008D19f58AAbD9eD0D60971565AA8510560ab41` |

| Chain | Vault Relayer |
| --- | --- |
| Optimism | `0x83847EaB41ad9ea43809ce71569eB2e9daF51830` |
| Robinhood Chain | `0xB52C38097c19cd38238c62DD36027a7918eFa890` |
| Arc | `0x895505F1FE6D762296685fF4a8201782FFdCB8E9` |
| partner-hosted chains | `0xC92E8bdf79f0507f65a392b0ab4667716BFE0110` |

Use the Ophis host, settlement, and relayer on Ophis-operated chains. Resolve all three through the Ophis helpers, including on partner-hosted chains. In SDK v0.4.7, `getOphisOrderbookUrl` and `getOphisOrderDomain` reject retired Unichain (130). Integrations that supply their own host or signing domain, or use an older SDK, must reject chain 130 explicitly. Arc support began in v0.4.3.

## Ophis fees

| Fee | Volatile pairs | Stable pairs |
| --- | --- | --- |
| Base | 1 bp | 1 bp |
| Share of reference-quote improvement | 80% | 50% |
| Improvement cap | 99 bps | 20 bps |
| Maximum Ophis charge | 100 bps | 21 bps |

These SDK defaults apply to standard orders. [Smart Save](/fees#smart-save) is an option in the swap app. Neither the public SDK nor the CLI exposes a dedicated Smart Save option. Ophis-operated backends apply improvement capture separately from the appData base fee. On partner-hosted chains, the SDK includes both entries in appData; upstream fees also apply. See [Fees](/fees).

## Optimism setup {/* #optimism-integration */}

Use these lower-level calls to configure an existing orderbook integration.

<Steps>

1. **Select the Ophis orderbook.** Cast the Optimism chain ID for the trading client types.

   ```ts
   import { OrderBookApi, SupportedChainId } from '@cowprotocol/cow-sdk';
   import { getOphisOrderbookUrl } from '@ophis/sdk';

   const opChainId = 10 as SupportedChainId;
   const orderBookApi = new OrderBookApi({
     chainId: opChainId,
     baseUrls: { [opChainId]: getOphisOrderbookUrl(10) } as Record<SupportedChainId, string>,
   });
   ```

2. **Build the fee metadata.** Use the Ophis base fee in appData; the backend applies improvement capture separately.

   ```ts
   import { MetadataApi, stringifyDeterministic } from '@cowprotocol/cow-sdk';
   import { keccak256, toUtf8Bytes } from 'ethers';
   import {
     buildOphisAppDataPartnerFee,
     ophisVolumeBpsForChainAndPair,
     OPHIS_PARTNER_FEE_RECIPIENT,
   } from '@ophis/sdk';

   const partnerFee = {
     recipient: OPHIS_PARTNER_FEE_RECIPIENT,
     volumeBps: ophisVolumeBpsForChainAndPair(chainId, isStablePair),
   };

   const doc = await new MetadataApi().generateAppDataDoc({
     appCode: 'ophis',
     metadata: { partnerFee, hooks: {} },
   });
   const fullAppData = await stringifyDeterministic(doc);
   const appDataHash = keccak256(toUtf8Bytes(fullAppData));
   ```

3. **Select the signing domain.** Resolve the domain for the deployed Ophis settlement contract.

   ```ts
   import { getOphisOrderDomain } from '@ophis/sdk';

   const domain = getOphisOrderDomain(10);
   ```

4. **Set the receiver.** Send proceeds back to the vault Safe.

   ```ts
   import { assertReceiverIsOwner, ophisOrderReceiver } from '@ophis/sdk';

   order.receiver = ophisOrderReceiver(vaultSafe);
   assertReceiverIsOwner(vaultSafe, order.receiver);
   ```

5. **Sign and submit.** Compute the EIP-712 digest from the domain and order fields below. Sign through the vault Safe using EIP-1271, then submit with `SigningScheme.EIP1271` and `from: vaultSafe`.

</Steps>

| Order fields | Parameters |
| --- | --- |
| Tokens and receiver | `sellToken`, `buyToken`, `receiver` |
| Amounts and expiry | `sellAmount`, `buyAmount`, `validTo`, `feeAmount` |
| Metadata and order type | `appData`, `kind`, `partiallyFillable` |
| Token balances | `sellTokenBalance`, `buyTokenBalance` |

| Stage | `appData` | `appDataHash` |
| --- | --- | --- |
| Sign | bytes32 hash | Passed separately at submission |
| Submit | Full JSON string | bytes32 hash |

Submit with `orderBookApi.sendOrder({ ...order, from: vaultSafe, signingScheme: SigningScheme.EIP1271, signature, appData: fullAppData, appDataHash })`. Import `SigningScheme` from `@cowprotocol/cow-sdk`.

## Partner-hosted orders {/* #other-cow-hosted-chains */}

Resolve the host and settlement through the chain helpers above, and put the complete fee-helper result in `metadata.partnerFee`.

```ts
import { buildOphisAppDataPartnerFee } from '@ophis/sdk';

const partnerFee = buildOphisAppDataPartnerFee(chainId, isStablePair);
if (!partnerFee) throw new Error('Unsupported Ophis fee chain');
```

The helper returns an array with the base fee and capped improvement policy. Keep both entries when building appData.

## Charge your own fee

On partner-hosted chains, add your recipient to the `partnerFee` array in appData v1.4.0 or later. Keep the complete Ophis fee policy alongside your entry.

```ts
const ophisPartnerFee = buildOphisAppDataPartnerFee(chainId, isStablePair);
const partnerFee = [
  ...(Array.isArray(ophisPartnerFee) ? ophisPartnerFee : [ophisPartnerFee]),
  { recipient: YOUR_FEE_ADDRESS, volumeBps: 80 },
];
```

| Setting | Value |
| --- | --- |
| Registered integrator fee limit | 90 bps |
| Aggregate hosted fee limit | 190 bps |
| Ophis share of your fee | 0% |
| CoW partner-fee service fee | 25% by default under CIP-75 |
| Your share after the default CoW service fee | 75% |
| Example | A 50 bps fee nets 37.5 bps |
| Distribution | Weekly in WETH to your `recipient` address |
| Minimum weekly amount | 0.001 WETH |
| Eligible orders | Market-order trades |

CoW's distribution terms allow weekly amounts below the minimum to be voided instead of carried forward. The service fee is negotiable with CoW DAO. See [CoW partner-fee docs](https://docs.cow.fi/governance/fees/partner-fee).

For supported native-ETH sells, pass the full appData array to `buildOphisEthFlowOrder`. Keep the helper's validation and the hosted volatile improvement policy.

## Track order owners

Enroll the order-owner wallet immediately before each submission, including delayed vault trades, so the Ophis indexer counts its trades for trade rewards and earnings reports. The owner is the vault Safe, rather than its curator. The public call is idempotent:

```bash
curl --fail --max-time 10 https://rebates.ophis.fi/tier/<ownerAddress>
```

Successful registration renews the inactivity clock and keeps the wallet's first-seen date.

| Owner state | Tracking |
| --- | --- |
| Empty wallet after seven inactive days | Pruned only after orderbooks confirm no order history and production RPCs confirm no contract code |
| Contract wallet, existing orders, or failed verification | Retained |

## Check your earnings {/* #verifying-your-earnings-get-earningsappcode */}

A public, read-only endpoint reports what your integration routed under your registered code. Create the code in the [Ophis dashboard](https://swap.ophis.fi/#/affiliate), then tag every order with it: `referralCode` in the SDK (stored as `metadata.ophisReferrer.code`) or the widget's top-level `appCode`. Figures are lifetime totals.

For manual appData, merge `buildOphisReferrerMetadata('your-code', chainId)` from `@ophis/sdk` into `metadata`, including on Arc. MCP clients pass `referrerCode` to `build_order`.

```bash
curl https://rebates.ophis.fi/earnings/your-code
```

| Field | Meaning |
| --- | --- |
| `routedVolumeUsd` | Volume routed under your appCode |
| `ophisFeeAccruedUsd` | The Ophis base fee charged on that volume |
| `ownFeeAccruedUsd.hostedAccrued` | Your own fee charged on partner-hosted chains, before CoW's service fee; CoW pays it in its weekly distribution |

## Sell native ETH {/* #selling-native-eth-eth-flow */}

`buildOphisEthFlowOrder` builds a payable `CoWSwapEthFlow.createOrder` call that wraps ETH to WETH and places the order.

<Steps>

1. **Check the chain.** Use `isOphisEthFlowChain(chainId)` before building the order.
2. **Build and hash appData.** Include the Ophis fee and pass `hashAppData` to validate the committed hash.
3. **Upload and submit.** Upload `built.appDataToUpload`, then call `createOrder` with `built.orderTuple` and `built.value`.

</Steps>

```ts
import { MetadataApi, OrderBookApi, stringifyDeterministic } from '@cowprotocol/cow-sdk';
import { keccak256, toUtf8Bytes } from 'ethers';
import {
  buildOphisOrderMetadata,
  buildOphisEthFlowOrder,
  isOphisEthFlowChain,
  getOphisOrderbookUrl,
} from '@ophis/sdk';

if (!isOphisEthFlowChain(chainId)) throw new Error('wrap ETH to WETH first');

const doc = await new MetadataApi().generateAppDataDoc(
  buildOphisOrderMetadata({ chainId, referralCode: 'yourcode', isStablePair }),
);
const fullAppData = await stringifyDeterministic(doc);
const appDataHash = keccak256(toUtf8Bytes(fullAppData));

const built = buildOphisEthFlowOrder({
  chainId,
  owner,
  buyToken,
  sellAmount,
  buyAmount,
  fullAppData,
  appDataHash,
  validTo,
  quoteId,
  hashAppData: (s) => keccak256(toUtf8Bytes(s)),
});

const orderBookApi = new OrderBookApi({
  chainId,
  baseUrls: { [chainId]: getOphisOrderbookUrl(chainId) },
});
await orderBookApi.uploadAppData(appDataHash, built.appDataToUpload);
await ethFlow.createOrder(built.orderTuple, { value: built.value });
```

| Chain | Native-token path |
| --- | --- |
| Optimism and partner-hosted chains such as Base | Resolve EthFlow support through the SDK |
| Robinhood Chain | `getOphisEthFlowAddress(4663)` resolves `0xC1Ee77e8a1B85D5EED702a9bB435f434408A4d29` |
| Arc | Use the ERC-20 USDC interface for native USDC |

Solvers pay for standard signed ERC-20 settlement. Wrapping, native-token placement, hard cancellation, and refunds require gas for their on-chain transactions.

## Next

<Cards>
<Card icon="vault" title="Vault rebalancing" href="/vault-managers">Build a vault rebalancing integration.</Card>
<Card icon="receipt" title="Fees" href="/fees">Check the swap fee schedule.</Card>
<Card icon="braces" title="Intent API" href="/intent-api">Parse natural-language swap requests.</Card>
</Cards>
