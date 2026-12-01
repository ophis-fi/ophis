# Ethereum OTC desk integration review

Reviewed the desk changes against `dd4d9633` on 2026-12-01. The change moves recent Ethereum reads to a dedicated RPC, separates wallet verification from trial admission, updates the interface and enables eight additional ERC-20s through the desk’s address allowlist. It changes no deployed Solidity. This is a local engineering review using the Trail of Bits differential-review method and three focused Pashov-method source reviews.

## Findings and changes

| Priority | Finding | Resolution |
| --- | --- | --- |
| Low | Some ERC-20s interpret the maximum uint256 approval as permanent. The desk previously accepted this value as an exact amount. | Reject this value on either leg of a new trade, including before approval. Keep existing orders readable, maker cancellation available, and approval revocation available. Regression coverage exercises both sides and recovery. |
| Low | The review checkbox referred to issuer risks that a maker could first see after deposit. The cancellation summary promised an exact refund even if USDT changed its fee. | Show relevant issuer controls when reviewing terms. Label the recorded deposit and offered amount. Explain transfer blocking, USDT fees, and ZCHF protocol spending rights where applicable. |
| Test coverage | Two browser checks picked the first button in the form. After the token menus were introduced, the shutdown assertion could pass on a menu button. | Target the primary transaction button directly. On a fresh visit after a competing fill, wait for the connected recovery action before asserting the remaining allowance. |

The three passes traced token amounts and allowance boundaries, wallet and transaction preflight, and maker/taker recovery and disclosures. The production integration uses verified chain data, simulates the exact request and checks the public runtime control before signing. An issuer can change its settings while an order is open. An ERC-20 fork test establishes behavior at the tested state.

## Verification

- **Foundry.** All 15 tests in `contracts/test/otc-fork/OtcSwapboardEthereumFork.t.sol` passed against a local fork of Ethereum. Each new token was tested against USDC as the deposited and requested asset, with exact base units, approval, revocation, refund and full settlement. The suite also checks the deployed bytecode hash and configured WETH address.
- **Frontend and edge.** All 499 executed OTC Jest tests and 47 shared token-policy tests passed. Seven frontend tests were skipped under the default test configuration. The Pages Functions suite passed 128 tests. A read-only live control request returned public mode and no-store browser/CDN headers. A malformed nonce returned HTTP 400.
- **Browser.** Six injected-wallet scenarios passed in Chrome against Anvil, including full settlement, cancellation, revocation after a competing fill and mobile keyboard access. A separate Chromium runtime-control scenario passed for a mounted page, reload and provider failure. Chromium and WebKit passed 12 layout checks across three widths and two themes. All 11 logos decoded on desktop and mobile, and the picker supported keyboard and touch selection.
- **Secrets.** Gitleaks detected no secrets in the branch changes with the repository configuration and full redaction.
- **Semgrep.** OSS registry security, secrets, React, TypeScript and GitHub Actions rules reported zero findings. Trail of Bits generic, JavaScript and YAML rules reported zero findings. Decurity’s 57 Solidity rules scanned the fork fixture and suggested replacing two existing error-encoding expressions with `abi.encodeCall`. Those lines encode expected custom-error revert data in tests. One pre-existing shell expression in the deployment workflow produced partial-parse warnings. The only modified workflow setting is the OTC reader URL. The third-party rules were loaded from their rule directories because their top-level repository CI YAML is not a Semgrep configuration.
- **Dependencies.** Trivy scanned the frontend production lockfile. It reported three medium advisories in glob, request and uuid, and three low advisories in elliptic, web3-core-method and web3-core-subscriptions. The lockfile matches the base commit. No high or critical finding was reported.
- **Verity.** The three proofs in `contracts/verity/OtcEscrow/Properties.lean` check the deposit delta, restoration of the previous escrow balance on release, and conservation across an exact transfer. They use the framework’s uint256 arithmetic under explicit balance, monotonicity and overflow assumptions. They do not prove issuer behavior or deployed-bytecode equivalence. Lean reported only `propext` and `Quot.sound` as axioms.

To reproduce the proofs, use Verity commit `98533b72d2c93546e135d6b9e3aac08c5dbc06a8` with its pinned Lean 4.31.0 toolchain. From that checkout run `lake build Verity.Core.Uint256`, then `lake env lean /absolute/path/to/ophis/contracts/verity/OtcEscrow/Properties.lean`.

All funded transactions in this review used disposable fork accounts. Public control status shows whether the production desk permits new prompts. It does not establish that a specific user's browser session or wallet provider was healthy.
