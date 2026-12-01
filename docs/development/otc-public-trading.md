# Public Ethereum OTC desk

Public mode lets users connect their own standard Ethereum account wallets (EOAs) that already have at least one confirmed outgoing Ethereum transaction, select two listed Ethereum tokens, choose both exact amounts, approve only the required amount, then create or fill an order. Makers can cancel their active orders. No wallet registration, operator-assigned pair cap or trial expiry applies. Safe, other contract wallets, delegated accounts with code, native ETH and wallet batching are not supported in this release.

The existing immutable escrow supports open, full-fill orders. Anyone may fill an active order; there is no private counterparty or automatic order expiry. A fill transaction has a short execution deadline, which does not expire the order. Orders remain active until filled or cancelled, and pending fills can race cancellations. The UI discloses these terms before signing.

## Ethereum assets

The public desk accepts WETH, USDC, DAI, USDT, XAUt, PAXG, cbBTC, kBTC, WBTC, EURC and ZCHF on either side of an order. The three Bitcoin tokens have separate issuers and contract addresses. Amounts settle in the selected token. Network gas is paid in ETH.

| Added asset | Decimals | Issuer and transfer controls |
| --- | ---: | --- |
| [USDT](https://tether.to/en/supported-protocols/) | 6 | Tether can freeze, pause, migrate or enable transfer fees. Its approval returns no data and requires clearing a previous allowance. |
| [XAUt](https://dev.alloy.tether.to/deployments/ethereum-mainnet) | 6 | Tether Gold is an upgradeable gold-backed token with address blocking. |
| [PAXG](https://www.paxos.com/pax-gold) | 18 | Paxos can upgrade, pause, freeze and wipe balances. The reviewed implementation moves exact amounts on ordinary ERC-20 transfers. |
| [cbBTC](https://www.coinbase.com/cbbtc) | 8 | Coinbase holds the BTC and can upgrade, pause or block token transfers. |
| [kBTC](https://support.kraken.com/articles/what-is-kbtc) | 8 | Kraken holds the BTC and can upgrade, pause or block token transfers. |
| [WBTC](https://wbtc.network/transparency) | 8 | Custodian-backed BTC with an owner-controlled transfer pause. |
| [EURC](https://developers.circle.com/stablecoins/eurc-contract-addresses) | 6 | Circle can upgrade, pause or block token transfers. |
| [ZCHF](https://frankencoin.com/token/) | 18 | Collateral-backed Swiss franc token. Frankencoin grants implicit spending rights to its minters, their registered positions and its reserve. The OTC escrow uses ordinary exact approvals. |

Issuer controls can interrupt fills or refunds after deposit. Before each new USDT approval, create or fill, the desk reads the fee rate and migration flag at the verified Ethereum block and requires both to be zero. The issuer can change either setting before mining or while an order is open. Swapboard measures the maker's deposit but does not check the amount delivered to the maker on fill. Cancellation and approval revocation remain available through the usual recovery flow.

At Ethereum block 26,536,865 all seven additions passed exact approval, revocation, deposit, refund and settlement in both directions against USDC on a local fork of the deployed escrow. ZCHF passed the same checks at block 26,537,143, including a zero default allowance for the desk. Repeat the fork suite when an issuer changes its implementation.

A7A5 is excluded under Article 5ba and Annex LIII of Regulation (EU) 833/2014. JPYSC has an Ethereum contract, but its distributor still limits customer balances to SBI VC Trade accounts and does not support external withdrawals. Recheck public circulation before enabling it. [EU regulation](https://eur-lex.europa.eu/eli/reg/2025/2033/oj/eng) · [SBI transfer availability](https://home.sbivc.co.jp/services/service-overview)

## Operation

The mode-aware control Worker must be deployed with `mode=init` before activation; initialization leaves signing off. A timed canary control cannot authorize a public build. The production build explicitly selects `REACT_APP_OTC_WRITE_MODE=public`. The compiled write default stays false; the same-origin runtime control is required before preflight and immediately before a wallet prompt. To activate, run `gh workflow run otc-runtime-control.yml --ref main -f mode=public`. To stop new prompts, run the same workflow with `-f mode=off` and verify success. Public service stays enabled until stopped; timed `on` trials still require an expiry within 24 hours. See [runtime control](otc-runtime-control.md) for credential rotation and verification.

A control or Ethereum verification failure blocks new signing. Shutdown preserves submitted-transaction and recovery tracking. A prompt already issued or a signed transaction cannot be recalled by the switch; the immutable contract has no Ophis pause function. Order cancellation and allowance revocation through the interface also require runtime permission.

Both token legs retain the reviewed token policy. Contract identity, exact order terms and allowance are checked on Ethereum, the exact request is simulated, and the connected wallet's chain, head, account and pending nonce are verified before signing. The application persists an exact-intent proof before the prompt and reconciles confirmations using an independent reader. Do not edit the supplied nonce or sign competing transactions while a submission is pending.

A missing wallet response or uncertain receipt stays locked. Use the wallet activity hash in the recovery field; only a verified matching transaction or identical repricing resolves the attempt. A rejection error code alone cannot establish that no transaction was broadcast. Do not clear browser storage or repeat an uncertain create from another browser/device. Tabs on the same origin coordinate through browser storage and native Web Locks; this does not coordinate independent clients.

## Release verification

Run the existing ERC-20 lifecycle and runtime-shutdown browser scenarios with `OTC_PUBLIC_REHEARSAL=true` against local Anvil and an independent reader configured for that fork. Keep Anvil mining current-time blocks so the canonical freshness guard remains meaningful. Keep the trial policy empty; mock only runtime control and unrelated host token lists, never OTC RPC results. Check the English interface and compiled Spanish/Russian catalogs (locale selection follows the existing global internationalization flag) and verify supported-token, maker-only cancellation, proof/replacement and shutdown tests.

After deployment, verify signed asset provenance, public create/browse/detail rendering, unauthenticated control rejection, and shutdown in existing and fresh tabs. Enable public service only after these checks pass. Production activation verifies control delivery and the user interface; local fork tests are the funded transaction evidence. No funded mainnet transaction is required for deployment.
