# Ophis OTC escrow

Ethereum full-fill escrow adapted from Swapboard v1 by Zak Cole for the Ethereum Community Foundation. Ophis modified settlement on 2 December 2026. The Ethereum deployment script fixes WETH and the existing Ophis fee Safe `0x858f0F5eE954846D47155F5203c04aF1819eCeF8`. The contract has no owner, fee setters, pause, upgrade or rescue functions. [Verified upstream source](https://repo.sourcify.dev/1/0x000000fF3D7A2d373615141d7489Ca66683DbecF) · [AGPL-3.0-only](LICENSE)

The Ophis escrow is deployed at `0x153Ed5cf6911ed4180d37Aa6f93A8AC137fB3A33` on Ethereum mainnet. The project Ledger deployed it at block 26,545,400. Its runtime code hash is `0x496a11d3b09baef0d1213b4980c23e5a1ebe1244051cf266513781057caf8f29`. Sourcify matched the deployed code exactly. [Deployment transaction](https://etherscan.io/tx/0xf566954c3304171fe2c071272829b62ae85f5ed6651b36ad972745831055f28a) · [Verified source](https://repo.sourcify.dev/1/0x153Ed5cf6911ed4180d37Aa6f93A8AC137fB3A33)


## Settlement

The maker posts an exact quantity of token A and a gross price in token B. On each successful fill, the maker pays 5 bps and the taker pays 10 bps. Both fees go directly to the Safe in token B. At a price of 100,000 USDC the taker pays 100,100 USDC, the maker receives 99,950 USDC and the Safe receives 150 USDC. Each fee rounds down independently to a whole token base unit. A cancelled order pays zero Ophis fees. Failed settlement reverts all transfers.

Call `quoteFees(amountB)` for the maker fee, taker fee, net maker proceeds and exact taker allowance. Native payment requires the exact taker total in ETH and settles proceeds and fees in WETH. `FeesPaid` records both amounts for each fill. Maker-only cancellation and optional fill deadlines follow v1. A fill deadline belongs to the taker’s transaction. Open orders have no automatic expiry.

Deposits and fills require exact token balance changes. A refund checks that the escrow spent exactly the deposited amount, so the maker can still recover what an issuer delivers if it starts taxing receipts. Token issuers can freeze transfers, and rebasing or dishonest tokens are outside the accounting assumptions. The desk’s token policy remains important.

## Local verification

From the repository root, initialize the pinned Foundry library. Run the rest from this directory. The fork suite runs the deployer locally against Ethereum block 26,537,143 and exercises the desk’s 11 listed assets. Supply an Ethereum archive RPC with state at that block.

```sh
git submodule update --init contracts/lib/forge-std
cd contracts/otc
npm ci --ignore-scripts
forge build
forge test --fuzz-runs 1024
FOUNDRY_PROFILE=fork forge test
```

Set `OTC_FORK_RPC_URL` for the fork tests. To simulate the deployment script with the same chain state:

```sh
forge script script/DeployOphisOtcEscrow.s.sol:DeployOphisOtcEscrow \
  --fork-url "$OTC_FORK_RPC_URL" --fork-block-number 26537143
```

The three fill functions take `(uint256 orderId, uint256 deadline, bytes32 expectedTermsHash)`. Compute the hash from the order the taker reviewed, using token addresses and base-unit amounts.

```solidity
keccak256(abi.encode(chainId, escrowAddress, orderId, maker, tokenA, amountA, tokenB, amountB))
```

All three fills reject a mismatch before moving tokens, ETH or fees. Each retains v1’s deadline behavior. The remaining ten v1 function selectors match the original. The desk uses its legacy ABI for Swapboard, verifies the reviewed active order at both the head and Ethereum’s finalized checkpoint, and withholds taker actions when finality is unavailable or trails the head by more than 30 minutes. Maker cancellation and allowance revocation use their existing paths. The desk uses escrow-specific links for new orders and preserves existing Swapboard order links and allowance recovery.

Slither 0.11.5 flagged ETH sent to the caller during unwrapping. Both callers of the payout helper first consume a live WETH order and require either its maker’s cancellation or successful full payment. Each unwraps exactly that order’s deposit. The unit suite checks authorization, failed delivery, replay and isolation between two makers’ deposits. Slither also flagged the guarded WETH deposit before order publication, the user-supplied timestamp deadline and the checked native transfer. These checks cover the proposed fork. The upstream audit predates the Ophis changes.
