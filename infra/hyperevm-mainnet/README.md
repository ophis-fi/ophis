# HyperEVM on Ophis

This directory contains the fork tests and supervised runtime for chain 999.
It does not register HyperEVM with any public service. The checkpoint is for a
disposable database only. Never reuse that checkpoint to start a mainnet index.

The exact-input market uses native HYPE and the ERC-20s listed in
`crates/chain/src/hyperevm.rs`. HYPE sales use EthFlow deposits. Purchases
deliver native HYPE. Only the pools and settlement use WHYPE. ERC-20
sales use the vault relayer with an exact approval. HyperEVM rejects
partial fills, unlisted tokens, balance transfers from the Balancer
vault, hooks and native payouts to addresses with contract code, including
delegated accounts. Direct deposits can bypass the API. Reconcile those
orders and their refund behavior before taking deposits.

The driver pins one block hash for both Ophis solvers in each auction or
quote batch. Each solver makes up to two Multicall3 reads, with at most
24 calls per read. Both reject a missing snapshot or one aged five seconds.
The first read compares direct pools with first legs. The second prices
each second pool at the largest intermediate amount it can quote. A few
thin pools have individual input ceilings because crossing empty ticks can
exhaust the shared quote call. Other pools remain eligible. Each solver
submits its best eligible proposal for full driver simulation.

For direct swaps the first Ophis solver evaluates [Project X](https://www.prjx.com/),
[HyperSwap](https://docs.hyperswap.exchange/docs/amm/contracts/hyper-evm/v3/),
[Ramses](https://docs.ramses.exchange/pages/contract-addresses),
[Hybra V3](https://hybra-foundation.gitbook.io/hybra-foundation/security/contracts)
and [UltraSolid V3](https://app.ultrasolid.xyz/).
The second evaluates [KittenSwap](https://docs.kittenswap.finance/tokenomics/deployed-contracts),
Hybra V4, [WOOFi](https://learn.woo.org/dev-docs/references/readme/hyperevm),
[Nest](https://docs.usenest.xyz/protocol-and-security/contracts) and the
[Curve StableSwap NG](https://docs.curve.finance/developer/integration/stableswap-ng/)
WHYPE and beHYPE pool. Verify pool 37 against the Hyperliquid StableSwap
[factory](https://docs.curve.finance/deployments.json) before changing it.
The pool holds WHYPE at index 0 and beHYPE at index 1. Ophis uses
the five-argument exchange with settlement as the receiver.
For two-pool swaps the first tests WHYPE as an intermediate asset, and
the second tests USDC and USDT0. Either leg can use any listed venue
with a matching entry in `crates/shared/src/hyperevm/markets.rs`.
Liquidity, fees and successful simulation determine which quotes are available.

Both instances use one engine and one settlement signer. Each proposal
has one full fill. The driver and signer check the exact inputs, routers,
tiers, zero call values, minimum outputs and settlement recipient. A
second pool can spend only the amount guaranteed by the first swap.
The intermediate approval must equal that amount and name the second router.

With the unsigned local stack on loopback and quote verification enforced,
run `node apps/backend/crates/e2e/tests/hyperevm_routing.cjs --read-only-live`
from the repository root. This exercises the orderbook, driver, solver and
settlement simulation. It does not sign or post orders.

## Private runtime

`runtime/rpc.mjs` listens on loopback. It requires two matching responses.
bloXroute and HypurrScan handle recent blocks with Hyperliquid as backup.
When a provider stalls, the relay can request a third vote after 800 ms
for headers and 1,200 ms for pinned reads.
If neither primary supplies a usable head, including when both return the
same stale block, two other sources can confirm a fresh common height. A second stall during backfill can use an
additional source for the same block. Within a relay session the verified
height cannot go back. A header conflict invalidates cached and in-flight
reads, including requests for specific block hashes.
If PublicNode falls behind on state, [SwiftNodes](https://swiftnodes.io/public-rpc/hyperliquid)
can help confirm the tip and numbered headers up to 64 blocks behind it.
The relay limits SwiftNodes to one request per second and 45 per minute.
The [BlockReq public trial](https://blockreq.com/docs/build/public-endpoints/)
can confirm a recent block or supply a missing fee-history vote during a
disruption. Its shared local limits are two calls per second and 24 per
minute. A regular provider must agree on the block,
including the transaction list. Missing or conflicting votes stop the read
unless two providers agree.
When PublicNode lags on state, [Pocket Network](https://docs.pocket.network/developers/supported-chains/)
can replace it for numbered blocks 64 to 10,000 behind the verified tip.
Pocket and PublicNode can report the same delayed tip. They cannot
verify one another. The relay limits Pocket to four calls per second
and 90 per minute, with no tip, log, state or signing requests.

Chain ID checks require two header providers and two separate state providers
to confirm chain 999. SwiftNodes or BlockReq can supply one missing header
vote for this check. They cannot form a pair or resolve a split.

PublicNode and Purroof normally handle state calls. When PublicNode
misses the verified tip during its first two seconds, the relay waits
450 ms and retries that exact block once. A persistent miss lowers the
peer's priority for 15 seconds. The relay can use
keyless dRPC and then NodeFlare for state, or NodeFlare, Sentio and
BlockReq for fee history. If Purroof or NodeFlare refuses requests while PublicNode
is unavailable or lagging, Sentio can also supply a state vote. Sentio
can fill a missing pending nonce vote using the same pending tag. Each
pending nonce request to a provider times out after 1,100 ms.
If both providers time out or refuse a request with HTTP 403 or 429,
two other providers can confirm the pending nonce for that account.
The relay never retries a refused request with the same provider.
Two independent answers must agree.
When both state providers have missed pinned blocks, timely peers and
the eligible reserve precede the delayed replicas. The public dRPC
endpoint can then supply a missing fee vote under its shared limits.
It cannot resolve a disagreement between two fee responses. Incomplete
results, including five samples for a 60-block request, are rejected.
A pinned read can wait up to 1,050 ms for a short request window to
clear. BlockVectra balance, code and confirmed nonce reads can wait up
to 2,100 ms so the account checks can share three request windows. If both primary reads fail, two backups must agree. Untried
sources can fill missing votes only when the responses do not conflict.

The [BlockVectra public endpoint](https://blockvectra.com/en/free/)
can confirm a missing chain ID, balance, code, confirmed nonce, contract
call or fee history result when the relay has a verified tip at most five seconds
old. State reads and the end of a fee history must be within eight
blocks of that tip. The original block selector and full fee history
request are preserved. This source cannot break a tie, supply a pending
nonce, estimate gas or provide historical backfill.
Local limits are three requests per second, 18 per ten seconds, 90 per
minute and 6,000 per rolling day. Contract calls and fee requests stop
when total usage reaches two per second, 12 per ten seconds or 3,000
per rolling day to leave capacity for chain, balance and code checks.

The dRPC limits are six calls per second, 30 per ten seconds, 165 per
minute and 12,000 per six hours. The [NodeFlare public endpoint](https://nodeflare.app/docs/rate-limits)
has a shared IP quota. The relay limits it to four calls per second,
36 per ten seconds, 180 per minute and 16,000 per day. Sentio shares one
budget across methods, with three calls per second, 12 per ten seconds,
40 per minute and 600 per hour. Only fee history may use the last 300
requests in the hourly window. These local counters
reset on process restart. Check earlier usage before restarting and avoid
overlapping relays. Gas prices normally come from Hyperliquid
and PublicNode with HypurrScan and bloXroute as alternatives. Two votes
must agree in the same round. If neither primary replies within one
second, both unused sources must agree. After three different prices, the relay can
start up to three new rounds within 2.3 seconds. Each discards every prior
vote. Two conflicting pairs stop the read. During an outage, the relay prefers other
sources for recent blocks after 60 requests in a minute to Hyperliquid.
All methods share the existing cap of 78 per minute on that endpoint.
The relay rejects writes. Its local budgets
limit requests and do not guarantee upstream capacity.

For quote pricing the orderbook and autopilot try the relay's gas price
first. If it fails, they ask the local driver's `/gasprice` endpoint.
The driver uses a 60-block fee history with the 20th reward percentile
and requires agreement at the same height. The existing driver client
caches a successful estimate for five seconds. Settlement and refund
checks retain their own fee ceilings and fresh admission checks.

On chain 999 the orderbook checks the verified block's base fee before
requesting solver quotes. It returns HTTP 503 when the fee is zero or the
1.5 gwei refund limit cannot cover the fee, a 12.5% margin and the
0.001 gwei refund tip. This early check cannot authorize an order.

The orderbook caches a HYPE reference price for up to 30 seconds. The
autopilot cache holds a price for up to 90 seconds. A missing driver estimate
on HyperEVM remains retryable. If both solvers time out, check the next
reference price and verify the RPC votes before admitting another order.
The relay skips a second full wait on a timed out replica. A standby must
still confirm the same pinned state.

Verify the archive against the deployment block and existing database before
using `--resume`. Preserve the database and all three index cursors on restart.
Check the settlement, order and refund cursors against the verified head before
admitting an order. Stop admission on stale reads or disagreement.

Build the swap app and Explorer with the same network settings. Set
`REACT_APP_HYPEREVM_ENABLED=true` and
`REACT_APP_HYPEREVM_ORDERBOOK_URL=https://hyperevm.ophis.fi` in the build
environment. For the private trial, also set
`REACT_APP_HYPEREVM_SUPERVISED=true` for both builds. That mode uses only
the orderbook at `http://127.0.0.1:4319` and requires that browser origin.
Copy the Explorer build's `index.html` to `explorer.html` and its `assets`
directory into the swap build before hashing the files. The private server
routes `/hyperevm/` to that Explorer and keeps the usual swap network menu.

The attended supervisor checks both protected roles and the remaining
gas budget before admitting orders. The orderbook also requires a fresh
revision-bound admission file for readiness, order metadata uploads and new
orders on chain 999. The native flow checks admission again after the upload,
before returning success to the wallet client. The file expires after eight
seconds. Reconcile native deposits independently.
Sending HYPE directly to EthFlow does not pass through the orderbook.

## Staged gateway

Build the image from `runtime/gateway`. It connects to the private orderbook
on the Mac at `host.docker.internal:18099`. Keep the filesystem read-only,
mount an 8 MiB tmpfs at `/tmp`, drop all capabilities and disable privilege
escalation. The gateway expects the Host header `hyperevm.ophis.fi`. Only a
trusted tunnel may supply the client IP header. Keep the port unpublished
during rehearsal. All clients share a sustained limit of twelve quotes
per minute. Short bursts can use up to eight additional slots. The gateway
spaces forwarded quotes 2.5 seconds apart and queues at most three for up
to 7.5 seconds. Excess requests receive HTTP 429. These settings do
not guarantee RPC availability.

Run `check_gateway.py` in a separate Python container sharing the test
gateway's network namespace. Set the test gateway's network to `none` and
map `host.docker.internal` to `127.0.0.1` for that isolated fixture only.
The test uses a mock orderbook and checks methods, origin, private routes,
header handling, request limits and closed admission.

For rollout, apply the [Cloudflare checks](../cloudflare/orderbook-protection.md)
and verify the origin before enabling either public frontend. The attended
signers have a finite transaction budget. Keep public trading disabled until
the supervised trades reconcile and ongoing settlement and refund capacity
are funded and authorized.

## Monitoring before public activation

The optional Prometheus config in `runtime/observability` reads four private
metrics endpoints during trading. It checks service availability, advancing
block observations and maintenance, successful refund loops and submission
failures. A warning also covers maintenance falling more than ten blocks
behind or repeated maintenance timeouts within a minute. Check the three
database cursors directly before resuming. The trading rules expect the
refunder to run. Keep them out of read-only mode and keep every metrics
port private.

Run `promtool check config prometheus.yml` and `promtool test rules alerts.test.yml`
from that directory. The supplied config sends no notifications. The attended supervisor reads
all four targets directly and displays alerts in the operator terminal.
Test alert delivery and the closed state before activation.
Preserve the chain and chain ID labels. The Optimism notification templates
identify their incidents as OP.

Check the three database cursors, RPC agreement, disk space, signer reserves
and remaining transaction limits separately before taking orders. Keep new
orders closed if readiness fails. Reconcile deposits, cancellations and any
pending transaction before stopping a live signer.

## Read-only comparison

From apps/backend, build with `cargo build --locked -p solvers --example hyperevm_probe`.
Run `target/debug/examples/hyperevm_probe` for one HYPE sale or add `--reverse`
for one USDT0 sale. The optional `--observe` mode alternates the direction
and uses 1 and 0.1 HYPE or 100 and 10 USDT0. It attempts up to 288 samples
over 48 hours with at least 600 seconds between attempts. Terminate the
process to stop it. It has no listener, signing key or transaction API.

Hyperliquid and HypurrScan compare the same recent block. Stakely can replace
one temporarily unavailable header source. Two distinct sources must agree on
the height, hash, parent hash, timestamp and three roots. Each accepted sample
records both sources in `header_sources`. PublicNode and Purroof must still give
identical results for both groups at that block hash.

Missing prices, mismatches, malformed replies and stale data stop the process.
If an outage prevents agreement, observation mode logs a miss and retries the
same direction and size at the next scheduled check using a fresh block.
This includes a provider returning code -32001 for the exact canonical hash
requested when a replica is behind. Single quotes still fail on that response.
Three consecutive misses stop the process. These samples measure direct pool
quotes. They cannot establish production quota or end-to-end capacity.

## Native HYPE quote preview

The public SDK orderbook map remains unchanged. A pool estimate cannot be signed.
The ordinary EVM widget requires both the explicit release flag and the pinned
Ophis orderbook URL. Neither should be configured during rehearsal. Keep all
real wallets disconnected from forks, which also run with chain ID 999.

The local Vite preview uses `REACT_APP_HYPEREVM_PREVIEW=true` in development on
`http://127.0.0.1:4319/#/999/swap`. Choose HyperEVM from the normal network menu.
The shared swap form requests a live pool estimate for the exact sell amount at
`POST /api/hyperevm/market`. The read-only probe accepts `--quote HYPE BASE_UNITS`
or `--quote USDT0 BASE_UNITS`. It selects the highest eligible output from the
two groups at the same block. This preview cannot submit a route. The estimate
excludes gas and Ophis fees. It expires 30 seconds after the block timestamp.
A missing or mismatched price clears the result. Refresh is manual.

The private adapter on port 4328 also accepts `POST /api/hyperevm/quote` for
isolated orderbook tests at block 55,046,965. It supplies the disposable receiver
and only exposes chain and block metadata on the local RPC route. Both price
requests accept only `sell` and `amount`. The snapshot is never a fallback for
the live estimate. Trading, deposits and signing remain disabled.

## Disposable fork

From this directory, run the tests against a history-capable RPC with Foundry
and solc 0.8.30. Use a provider with a suitable rate allowance.

```sh
cd fork
forge test --fork-url "$ARCHIVE_RPC" --fork-block-number 55046965 --threads 1 --compute-units-per-second 65
```

The test pins the chain and block, uses synthetic accounts and simulates the
manager role inside the fork. It exercises settlement, recipient balances,
authorization, refunds and direct routers. It cannot change a production role.

The four `testPartial` cases deposit 1 HYPE directly, sell half and check that
the user recovers 0.5 HYPE by cancelling or through a batch call after expiry.
They cover both native and wrapped remainders with zero order fee. The batch
call is explicit. The automatic refunder excludes partially fillable orders,
so keep partial orders disabled in Ophis.

`testClearLegacyHyperSwapAllowance` checks that an authorized solver can clear
the settlement contract's unlimited WHYPE approval to HyperSwap without moving
funds or changing the native order contract's relayer approval. The next sale
must leave zero router allowance. Solver rotation alone leaves this approval
in place. Verify its removal on chain before enabling public orders.

For a service rehearsal, fork the same block with Anvil on loopback port 18599
and chain ID 999. Use a disposable migrated Postgres database named hype with
user hype on loopback port 15999. Run `python3 render.py "$PRIVATE_DIR"` in
the fork directory with an empty private output directory. The renderer
verifies the fork and writes TOML files without passwords. Supply the disposable
database password via PGPASSWORD only to the orderbook and autopilot processes.
Give the orderbook, autopilot and driver one shared disposable service
token. Use solver ports 18891 and 18892 for the
hyperevm subcommand, driver port 19099, autopilot port 19199 and orderbook port
18099. Bind every listener and the refunder metrics IP to loopback. The rendered
driver uses an address-only account and cannot sign. The rehearsal requires
verified quotes, including fast requests and stored quotes. Discard all credentials,
configuration and local state after the run.

## Database and service credentials

The Mini keeps the database login and inter-service token on a private
tmpfs in a separate container with no network or persistent volume. Only
processes with access to the local Docker daemon can read the store directly.
Restrict that access to the operator. Keep swap disabled in the Docker VM.
The host passes each service its own credentials at startup. The two
quoting solvers receive neither credential. Keep process environments out
of diagnostics. Wallet keys remain outside Docker.

Each full check verifies the presence, format and permissions of both
credentials. A relay restart or detected fork invalidates the operator's
cached checks. Loss of the store closes admission on the next full check. Before recovery,
close intake, stop both protected roles and stop the orderbook, autopilot
and driver. Verify the existing database and confirm no client sessions
remain. With the verified runtime, call `start_credentials()` and
`rotate_login()` from `database.py` in that order. Restart the read
services, verify the three cursors and reconcile deposits and gas records
before resuming. Never initialize a new index to recover credentials.

## Attended production signing

The orderbook and both solvers use local read services. The driver accepts
one zero-value settlement target and validates the order, approval, router,
minimum output and native wrap or unwrap. Only a previously reserved nonce
can be cancelled with an empty 21,000 gas transaction to the signer itself.
The refunder can submit batches of one through eight eligible orders to
EthFlow. It uses a separate account. Both accounts must be unlocked by
the operator in the protected session.

The first release reserves up to 0.005 HYPE for settlement and cancellations
and 0.0075 HYPE for refunds across restarts. A settlement has a maximum of
1,000,000 gas at 2.21238938 gwei. This leaves room for a 13% replacement
at the same nonce within the 2.5 gwei limit. A refund batch has a maximum of 2,500,000 gas at
1.5 gwei. The combined 0.0125 HYPE authorization has no automatic renewal.
Only the pinned macOS roles can use these allowances. The protected installer
creates one root-owned, append-only journal per role and retires the earlier
launchers. Settlement accounting begins at nonce 3 and refunds at nonce 0.

Each signer locks its journal and records the maximum fee before signing.
A replacement at the same nonce reserves only the increase. Unused reserves
are retained even when a submission fails or costs less. Never remove,
truncate or recreate a journal to recover capacity. If the journal and
chain disagree, close intake and reconcile both accounts and all deposits.

Admission requires enough authorization for another full call in each role,
the settlement account balance floor of 0.1 HYPE in addition to remaining
reserves, and no known pending orders or expired deposits. The supervisor
rechecks the index, RPC, process health, metrics and journals before renewing
the short-lived proof. Keep the attended terminal open. STOP removes the
proof before the final reconciliation. A dropped connection closes intake
once the proof expires. Inspect the on-chain state before restarting. Direct
deposits to EthFlow can still occur while intake is closed and may need a
separate recovery session. Never promise an automatic refund after the
authorized capacity is exhausted.

The driver requests 60 blocks of fee history to reduce the effect of isolated
high tips. Check the returned history length before admitting an RPC provider.
Estimates above the cap can interrupt quotes and settlement. Test with both
ordinary and high tips and keep the cap in force during recovery.

## Isolated container rehearsal

The ARM64 runtime uses one executable per container. Build the locked backend
from a reviewed checkout and pass its full commit as OPHIS_GIT_SHA to Cargo
for a release build. Put just the stripped binaries in an empty build context.
From this directory, build runtime/Dockerfile with the matching target for
each of driver, solvers, orderbook, autopilot and refunder. Build
runtime/Dockerfile.postgres separately with an empty context. Record the
binary hashes and immutable image IDs. Never use an unversioned build for a
release or include a credential, config directory or database in a build.

Run two solver processes. Keep the driver, each solver, orderbook, autopilot,
refunder and database in separate containers. Run the application images as
UID 10001 and Postgres as UID 70 with a dedicated data volume. Use a read-only
root, no capabilities, no privilege escalation, no core dumps, no Docker
socket, no published ports and separate read-only configuration mounts.
Use a private network namespace with just loopback for disconnected tests.
The fork renderer and its database checkpoint are exclusively for tests.

Use an address-only driver in the container rehearsal. The production signer
requires the protected Mini and its append-only records. Keep live wallet
files outside containers and build contexts. The driver reports unhealthy
below 0.1 HYPE. Close new orders and alert the operator on a low balance.

On chain 999 the refunder requires --chain-id 999 and --refunder-stdin-address
with its own independently pinned public address. A separate trusted launcher
must deliver exactly 32 raw bytes through a noninteractive private pipe and
close it. Never place the key in Docker configuration, environment variables,
command arguments, logs or a terminal. Do not reuse the solver account.
The refunder needs a fresh pipe after each restart. The other chains retain
their existing key argument. All chains check the network at startup.

Use pg_isready over loopback on the configured port and check the schema
before starting the application. Test a dump, restore and restart against a
separate database before a cutover. In the application network namespace,
run python3 runtime/health.py with the full release commit. The external
check verifies both solver endpoints, driver readiness, autopilot and
refunder liveness and readiness, and the orderbook version. It fails on
unversioned builds. The minimal images rely on external checks. Check index
lag, upstream agreement, gas funds and disk space independently.

## Public activation

The public builds read the two network settings from the repository variables.
Leave them unset until activation. Keep supervised mode out of public builds.
Verify that a disabled build omits chain 999, that a stale orderbook override
cannot re-enable it and that enabled receipts open on the HyperEVM Explorer.

Keep public ordering disabled pending a review of the legacy authorization
contract and permissions, the full historical index, signer and refunder
funding, capacity and recovery checks, and native wallet integration. Do not
put production credentials into these fixtures.
