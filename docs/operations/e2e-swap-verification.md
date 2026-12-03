# E2E Swap Verification (Phase 3.1)

The first real $5 USDC→WETH swap on Optimism mainnet through ophis.fi. This
playbook walks the operator through initiating + verifying it end-to-end.

## What this proves

End-to-end pipeline integrity:

| Stage | Verifier |
|---|---|
| 1. Order signed in browser | MetaMask popup; no failure here = signature valid |
| 2. Order accepted by orderbook | autopilot log: `created auction` |
| 3. Solvers bid | driver log: `received N solutions` (N≥1) |
| 4. Driver picks winner + simulates | driver log: `winner solver=...`, `simulation passed` |
| 5. Driver broadcasts to 3 mempools (raced) | driver log: `submission accepted by ...` |
| 6. Settlement(driver_EOA) lands on-chain | `verify-e2e-swap.sh` reports `SETTLEMENT EVENT DETECTED` |
| 7. Trade event with `owner = user_wallet` | `verify-e2e-swap.sh` reports `Trade events for owner: 1` |
| 8. Partner-fee transfers to Safe (if applicable) | `verify-e2e-swap.sh` reports `Transfer→partner-fee: N` |

## Prereqs

- Stack healthy: `docker compose ps` shows all 13 containers up
- Driver EOA `0x92B9bE5e96795E8630fDC61efb0e705E75b1A1B1` funded (≥ 0.005 ETH on OP)
- User wallet funded on OP: ≥ 6 USDC (5 swap + 1 buffer) + ~0.001 ETH for gas
- `cast` (foundry) + `jq` installed locally

## Procedure

### Step 1 — Start the watcher

In **terminal A**, from `infra/optimism-mainnet/`:

```bash
./scripts/verify-e2e-swap.sh --owner <0xYourWallet> --timeout 900
```

This tails autopilot/driver/orderbook/solver logs in parallel AND polls the
on-chain Settlement contract for events matching the driver EOA. Leave it
running.

### Step 2 — Initiate the swap

In a **browser**, on the operator's primary machine (must be reachable to the
stack — Mac mini):

1. Open https://ophis.fi
2. Click **Connect** → choose MetaMask
3. Confirm wallet is on **Optimism** (chain 10). Switch if needed.
4. **Sell** field: `5 USDC` (native USDC `0x0b2C639c…3d097Ff85`, not bridged USDC.e)
5. **Buy** field: select `WETH` (`0x4200…06`)
6. If first-time: approve USDC for the VaultRelayer (~$0.10 gas on OP)
7. Click **Swap** → review quote → sign the order in MetaMask

The order is now an *off-chain signature* held by our orderbook. Settlement
typically lands within 30s (next auction tick).

### Step 3 — Observe terminal A

You should see, in approximate order:

```
[orderbook]   POST /api/v1/orders → 201
[autopilot]   created auction 12345 (1 order)
[okx-solver]  solving auction 12345
[kyberswap-solver]  solving auction 12345
[velora-solver]  solving auction 12345
[driver]      winner: okx-solver, surplus: 0.0001 ETH
[driver]      simulation passed
[driver]      submission accepted by publicnode-op (or mainnet-op-foundation / tenderly-op)
[driver]      tx 0x... included in block 151840xxx
...
════════════════════════════════════════════
  ✓ SETTLEMENT EVENT DETECTED (1 this scan)
════════════════════════════════════════════
  Tx: 0x...
  Block:                    151840xxx
  Gas used:                 285000
  Trade events for owner:   1
  Transfer→partner-fee:     1 (or 0 if sub-threshold)

✅ END-TO-END VERIFIED
```

Watcher exits 0.

### Step 4 — Cross-check the receipt

In **terminal B**:

```bash
# Replace TX_HASH with the one from step 3
cast receipt 0xTX_HASH --rpc-url http://localhost:4001/main/evm/10
```

Confirm:
- `status: 1`
- `gasUsed` is sane (~200-400k)
- `logs[]` includes Settlement + Trade + Transfer events

Bridge confirmation:
- User's MetaMask shows WETH balance increase (~0.0014 WETH @ $3500/ETH)
- User's MetaMask shows USDC balance -5
- [Safe app](https://app.safe.global/home?safe=eth:0x858f0F5eE954846D47155F5203c04aF1819eCeF8)
  shows USDC balance increase by the partner-fee delta (typically 1-5 bps of sell)

## Failure modes

| Symptom | Likely cause | Fix |
|---|---|---|
| `verify-e2e-swap.sh` TIMEOUT, no Settlement | Driver out of gas, or all 3 mempools rejected | Check driver logs for `submission failed` + the per-mempool `mempool_submission{result!="success"}` series. Top up driver EOA if balance is low. |
| Settlement landed, `Trade events for owner: 0` | Your order was matched but another user's was in the same batch instead | Re-submit — the auction will retry. |
| Frontend can't get a quote | NLP / `/api/intent` 5xx | Check `pnpm logs` for the frontend; LibertAI rate limit (429) is the usual cause. |
| MetaMask shows "wrong network" | App is on wrong chain | The frontend should request a switch — if not, manually switch in MM. |
| `Approve` infinite-pending | USDC approval gas estimate failed | Add manual gas in MM (use 50k limit + 0.001 gwei priority fee). |

## Tip-lag note (operational gotcha)

`eth_getLogs` against the local eRPC has a tip-lag of ~5 blocks where 2-of-3
consensus is not reliable (publicnode-op indexes faster than tenderly + the
self-hosted node's log index). The verifier accounts for this with
`TIP_LAG_BLOCKS=5`. This adds ~10s to event-detection latency but ensures
consensus-validated reads.

The driver itself uses `eth_call` + `eth_sendRawTransaction` which don't
hit the log index, so production settlement is unaffected. This only matters
for retrospective audit/indexing.

## Next: 3.2-3.5

After 3.1 confirms the happy path, run:
- **3.2** browser/wallet matrix (Chrome/FF/Safari × MM/WC/Rabby)
- **3.3** mobile UX (375/414/768 viewports)
- **3.4** error states (insufficient balance, expired quote, rejected sig)
- **3.5** quote types (exact-in, exact-out, market, limit)

## Relay bridge integration (disabled by default)

Relay competes with Across V4 and NEAR Intents for supported EVM routes. Ophis
still selects and executes the source swap. Relay receives an exact ERC-20
deposit from the user's Shed, with no origin swap or destination calls. Source
price improvement above that deposit returns to the wallet on the source chain.
The comparison uses the signed minimum destination output after Relay's costs
and the 3 bps Ophis app fee. Relay accrues that fee in its offchain USDC balance;
it is not an immediate onchain payout to the Safe.

Before explicitly enabling `REACT_APP_ENABLE_RELAY_BRIDGE=true`:

1. Review and deploy `infra/relay-rate-limit/wrangler.jsonc` only after release
   approval. Bind its `RelayRateLimiter` namespace from Worker
   `ophis-relay-limits` to the swap Pages project as
   `OPHIS_RELAY_RATE_LIMITER`. Pages supports external Durable Object bindings;
   a native Workers rate-limit binding is not interchangeable. All environments
   sharing the same Relay App quota must share the global limiter namespace.
   The persistent rolling limit admits 40 quotes/minute, below Relay's default
   50/minute App quota, and 160 combined status/uncached-chain reads per minute,
   below the default 200/minute read quota. Coalesced or cached discovery does
   not consume extra read slots. Deploy the updated limiter before Pages.
   Other integrations using that App still consume quota.
2. Add `RELAY_API_KEY` as a **server-side Pages secret**. Never use a
   `REACT_APP_` variable for the key. Neither the supplied key ID nor App ID is
   an authentication header. Missing secret or limiter makes the proxy fail
   closed. Explorer status reads use the swap proxy with CORS.
   Quotes use `POST /quote/v3`, which answers `401 UNAUTHORIZED_QUOTE` to an
   unknown or deactivated key. Chain discovery and status reads do not check
   the key, so a wrong secret disables Relay quotes (the proxy returns 502)
   while the rest still answers. After setting or rotating the key, request
   one quote through `/api/relay/quote` to confirm it.
3. Run the Relay unit/signing/proxy tests and the opt-in
   `ophisRelayHooks.fork.test.ts` against an isolated Optimism Anvil fork.
   Set `OPHIS_RELAY_FORK_RPC` and `REACT_APP_NETWORK_URL_10` to the same loopback
   URL. The test checks the Anvil client before funding its public test-only
   account. It verifies a reverted empty-proxy call, exact allowance/deposit,
   surplus return, and replay rejection against the deployed contracts.
   Refresh the signed WETH quote fixture before rehearsals after its November
   20, 2026 deadline; do not bypass commitment or expiry validation.
4. After separate approval for a funded rehearsal, verify the source settlement
   Trade, payment into the Shed, ERC-20 pull into the pinned Depository, and
   `RelayErc20Deposit` in the same receipt. Match its signed `orderId` to stored
   appData; poll using the separate API `requestId`. Confirm the destination
   receipt and actual received amount, plus fee accrual and refund handling.
   Ophis labels the signed minimum explicitly; Relay's status endpoint does
   not provide the actual delivered or refunded amount. Refund displays link
   to Relay rather than assuming a source-chain refund of the full deposit.

Availability follows live Relay chain/token discovery, Ophis's trusted token
list, and existing source execution gates. Destination coverage does not prove
source execution. Non-EVM routes, including Starknet, continue through NEAR.
The existing SDK also excludes an intermediate identical to the sell token;
the Ophis swap form handles outbound Arc USDC with a direct wallet deposit.

Ophis limits placement and the signed deposit hook to five minutes; Relay's
signed fill/refund deadline is separate and can be much longer. Do not describe
this as a five-minute refund guarantee. Only a confirmed `success` with a fill
transaction counts as completed. Refund failures requiring intervention stop
automatic polling and show recovery instructions with a Relay transaction link.
Refunds can lose gas costs or require manual handling under Relay's screening
and settlement rules. No funded fill, refund or app-fee withdrawal is established
by the local fork test.

References: [Relay contract deposits](https://docs.relay.link/references/api/api_core_concepts/wallet-detection),
[commitments and deposit IDs](https://docs.relay.link/references/protocol/guides/for-apps),
[status](https://docs.relay.link/references/api/get-intents-status-v3),
[app fees](https://docs.relay.link/features/app-fees),
[Pages Durable Object bindings](https://developers.cloudflare.com/pages/functions/bindings/#durable-objects).

### Across V5

The production Pages workflow reads `ACROSS_V5_API_KEY` from the GitHub
Production environment and installs it as the swap project's `ACROSS_API_KEY`
runtime secret. It also installs the environment variable `ACROSS_APP_FEE_BPS`.
Set it to `10` for the verified 0.10% Ophis app fee. Across uses separate limiter
buckets through the existing `OPHIS_RELAY_RATE_LIMITER` Pages binding.

New quotes use V5. The fixed deposit comes out of the CoW Shed and the same
hook returns any remainder to the order owner on the source chain. The explorer
tracks the V5 order ID after matching its `PrefundingStored` event and token pull.
V4 status reads remain available for pre-migration orders while the legacy
endpoint serves them.

For outbound Arc USDC, the swap form can fund Across or Relay directly from a
personal wallet. Select USDC on Arc and USDC on the destination, choose the
provider, and review the quoted minimum. The wallet approves the exact amount
and sends the deposit on Arc. Both providers deliver to the same wallet address.
On reload, Ophis resumes tracking the order from this browser. To verify a funded
transfer, match the Arc deposit receipt to the provider order and check the
destination receipt for the recipient, token and amount.

### Intent parser

The Pages intent parser uses the same `OPHIS_RELAY_RATE_LIMITER` binding with
its own bucket for 40 LibertAI cache misses per rolling minute. Production
and any preview with `LIBERTAI_API_KEY` must use the same Durable Object
namespace when they share that credential. A missing or unavailable binding
returns HTTP 503 for cache misses. Loopback development can use the local
per-IP limiter without the binding.
