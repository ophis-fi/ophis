//! Driver-level allowlist for `Custom` interactions returned by solvers.
//!
//! This is the C2 layer-2 hardening from the 2026-05-18 Phase 2 backend
//! audit (synthesis: `docs/audits/2026-05-18-phase2-backend.md`). Solver-
//! level allowlists (KyberSwap, Velora, OKX) already exist per-DEX. This
//! driver-level allowlist is a defense-in-depth backstop that applies to
//! ALL solvers — including future integrations that forget to add their
//! own allowlist.
//!
//! It enforces three invariants on every `Custom` interaction the driver
//! receives from a solver:
//!
//!   1. `Custom.target` must be on the per-chain allowlist.
//!   2. Each `allowance.spender` must be on the per-chain allowlist.
//!   3. Each `allowance.amount` must be ≤ `MAX_CUSTOM_ALLOWANCE`. This rejects
//!      `U256::MAX` (the structural "unlimited approval" anti- pattern flagged
//!      by the audit) plus any value in the top ~50-orders-of-magnitude band —
//!      none of which any real order needs.
//!
//! The per-chain lists below mirror the union of all currently-deployed
//! solver allowlists at the time of audit closure (2026-05-22). When a
//! new solver integration ships, its router/spender addresses MUST be
//! added here in the same PR — verified independently against upstream
//! docs, NOT taken from an API response (that's the attack vector this
//! gate prevents).
//!
//! ## What counts as verification (2026-07-26)
//!
//! `eth_getCode` is NOT verification. It proves only that *some* bytecode
//! exists at an address — never who deployed or controls it. An attacker
//! able to poison an API response could deploy a same-shaped contract at
//! the address they returned. An explorer's "verified source" plus a
//! contract *name* is likewise insufficient: these routers are open
//! source, so anyone can deploy and verify a copy under the same name.
//!
//! Acceptable bases for an entry, in order of preference:
//!   1. The upstream's canonical deployment records (e.g. LI.FI publishes
//!      `deployments/<network>.json` at github.com/lifinance/contracts;
//!      KyberSwap and Velora publish per-chain address docs).
//!   2. A canonical upstream record of a deterministic deployment covering
//!      the destination chain. Address equality on another chain alone does
//!      not establish the code, constructor parameters or controller here.
//! On-chain and API evidence is corroboration that a contract is deployed
//! and in use — never the basis for trusting it.
//!
//! PROVENANCE AUDIT STATUS (2026-09-20): LI.FI's three entries matched its
//! canonical repo. DODO's Optimism widget router and DODOApprove now match
//! its Optimism deployment docs; both OKX approval spenders match its official
//! Token Approval table. The OKX routers were repinned on 2026-11-13 to its
//! canonical per-chain DEX Router table, corroborated by authenticated V6
//! responses and chain-id/bytecode reads. DODO's Unichain pair still lacks
//! independently established per-chain provenance.
//! Address pinning does not validate generic calldata, recipient or token
//! conservation: these integrations retain trust in the solver/router.

use {
    crate::domain::competition::solution::interaction,
    alloy::primitives::{Address, U256, address},
    shared::{arc_routes, arc_sushi, hyperevm, metric},
    std::time::{SystemTime, UNIX_EPOCH},
};

const ETHEREUM_FXUSD: Address = address!("085780639CC2cACd35E474e71f4d000e2405d8f6");
const ETHEREUM_SETTLEMENT: Address = address!("9008D19f58Aabd9eD0D60971565AA8510560ab41");
const FXUSD_REDEEM_SELECTOR: [u8; 4] = [0xf3, 0xf0, 0x94, 0xa1];
const OPTIMISM_CURVE_3POOL: Address = address!("1337BedC9D22ecbe766dF105c9623922A27963EC");
const CURVE_EXCHANGE_SELECTOR: [u8; 4] = [0x3d, 0xf0, 0x21, 0x24];
const OPTIMISM_CURVE_3POOL_COINS: [Address; 3] = [
    address!("DA10009cBd5D07dd0CeCc66161FC93D7c9000da1"),
    address!("7F5c764cBc14f9669B88837ca1490cCa17c31607"),
    address!("94b008aA00579c1307B0EF2c499aD98a8ce58e58"),
];
const OPTIMISM_WOOFI_ROUTER: Address = address!("4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7");
const OPTIMISM_SETTLEMENT: Address = address!("310784c7FCE12d578dA6f53460777bAc9718B859");
const WOOFI_SWAP_SELECTOR: [u8; 4] = [0x7d, 0xc2, 0x03, 0x82];
const OPTIMISM_UNISWAP_V4_ADAPTER: Address = address!("833fA253e3A0cb2be15F14Cb0B0Ad0C17dD57b12");
const OPTIMISM_WETH: Address = address!("4200000000000000000000000000000000000006");
const OPTIMISM_USDC: Address = address!("0b2C639c533813f4Aa9D7837CAf62653d097Ff85");
const UNISWAP_V4_SWAP_EXACT_INPUT_SELECTOR: [u8; 4] = [0xd9, 0x95, 0x94, 0x9a];
const ROBINHOOD_SETTLEMENT: Address = address!("886d9fd312F442C4E1f3cdeAE7b4AB73493e57cD");
// https://docs.elfomo.fi/integration — standard approval-based swap only.
const ROBINHOOD_ELFOMO: Address = address!("f0f0F0F0FB0d738452EfD03A28e8be14C76d5f73");
const ROBINHOOD_WETH: Address = address!("0Bd7D308f8E1639FAb988df18A8011f41EAcAD73");
const ROBINHOOD_EKUBO_ROUTER: Address = address!("7B2aA7Ecc0B5936b7C52E6259A19C3BA557d0748");
const ROBINHOOD_UP33_ROUTER: Address = address!("f5198743240fAC98db71868F34c70139b1eb0474");
const UP33_SWAP_EXACT_TOKENS_SELECTOR: [u8; 4] = [0xca, 0xc8, 0x8e, 0xa9];
const ROBINHOOD_UP33_FACTORY: Address = address!("FA5429AEBa338BEa2BFcc1b9a889862Ee395bc28");
// Official Velodrome contracts README and superchain deployment-addresses/unichain.json.
const OPTIMISM_VELODROME_ROUTER: Address = address!("a062aE8A9c5e11aaA026fc2670B0D65cCc8B2858");
const OPTIMISM_VELODROME_FACTORY: Address = address!("F1046053aa5682b4F9a81b5481394DA16BE5FF5a");
const UNICHAIN_VELODROME_ROUTER: Address = address!("3a63171DD9BebF4D07BC782FECC7eb0b890C2A45");
const UNICHAIN_VELODROME_FACTORY: Address = address!("31832f2a97Fd20664D76Cc421207669b55CE4BC0");
const ROBINHOOD_PANCAKESWAP_V3_ROUTER: Address =
    address!("13f4EA83D0bd40E75C8222255bc855a974568Dd4");
const ROBINHOOD_UNISWAP_V4_ADAPTER: Address = address!("b0F223B932B6C2a5CB6e3a6B04AAB82b44eA7C29");
const ROBINHOOD_FABLES_ADAPTER: Address = address!("C35FE0dBABd82f9E347CF6a7d9c795A18c902FbE");
const ROBINHOOD_USDG: Address = address!("5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const ROBINHOOD_RAMSES_V3_ROUTER: Address = address!("FCBBe2Af83F94e7E2a9C35a535B3A04719aFD2Ae");
const OPTIMISM_SLIPSTREAM_ROUTER: Address = address!("0792a633F0c19c351081CF4B211F68F79bCc9676");
const UNICHAIN_UNISWAP_V4_ADAPTER: Address = address!("e490d7aC34CDf92a3Bd16cd4cA3BB1F1a6671828");
const UNICHAIN_USDC: Address = address!("078D782b760474a361dDA0AF3839290b0EF57AD6");
const UNICHAIN_SETTLEMENT: Address = address!("108A678716e5E1776036eF044CAB7064226F714E");
const LEAF_SWAP_EXACT_TOKENS_SELECTOR: [u8; 4] = [0xf4, 0x17, 0x66, 0xd8];
const ROBINHOOD_EKUBO_VE33: Address = address!("D18685a514E59b06d59824e16Db07e73345d9953");

// First-party Arc deployment references, 2026-09-22: Synthra contract-addresses
// and AchSwap technical/contract-addresses; Uniswap developers deployment feed.
// Never learned from quote responses.
const ARC_SYNTHRA_ROUTER: Address = address!("a50eDe66a573eE5bB37E28AF5789B76aE5FEb828");
const ARC_ACHSWAP_ROUTER: Address = address!("EA0129203FBB99ebEea3f78B2d05b924f17FB556");
const ARC_UNISWAP_V3_ROUTER: Address = address!("53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
// https://archery.wtf/docs/security (Arc Mainnet deployment, 2026-09-26).
const ARC_ARCHERY_ROUTER: Address = address!("3b37e67c973683f7fe8a0f304dedfaf475fec138");

#[derive(Clone, Copy, Debug)]
pub struct RequiredAmounts {
    pub sell_token: Address,
    pub buy_token: Address,
    pub max_input: U256,
    pub min_output: U256,
    /// Routed input shared by the DTO-validated ordered funding + v4 swap bundle.
    pub arc_v4_input: Option<U256>,
}

/// Cap on the value of any allowance a solver can request via a `Custom`
/// interaction. = `2^200` ≈ `1.6e60`.
///
/// Why this value:
/// - Rejects `U256::MAX` and any "infinite approval" sentinel value.
/// - Plenty of headroom for legitimate orders: even an 18-decimal token at
///   `2^200` wei is `1.6e42` tokens — ~24 orders of magnitude beyond any
///   token's total supply.
/// - Power-of-two so the const can be expressed as `from_limbs` without a
///   runtime helper. Bit 200 lives in the 4th `u64` limb at offset `200 - 192 =
///   8`.
pub const MAX_CUSTOM_ALLOWANCE: U256 = U256::from_limbs([0, 0, 0, 1u64 << 8]);

/// Per-chain allowlist of contract addresses approved as `Custom.target`
/// or as `allowance.spender`.
///
/// **DESIGN — fail-secure for unconfigured chains.** Codex PR-227 review
/// P1 (`r3287846601`) flagged that solvers like KyberSwap/Velora support
/// chains beyond the explicitly configured deployment set (e.g. Ethereum
/// mainnet, Base, Arbitrum, Polygon, BSC). The driver allowlist *intentionally*
/// only covers chains where Ophis ACTUALLY DEPLOYS WITH CUSTOM-INTERACTION
/// SOLVERS — chains 10 (OP), 130 (Unichain), and 4663 (Robinhood). Per
/// `project_ophis.md`, Ophis has no mainnet deployments on chains
/// 1/8453/137/42161/etc. and no near-term plan to add them.
///
/// If a driver instance gets deployed on a new chain (e.g. Base mainnet
/// expansion), the operator MUST add a chain entry here in the SAME PR
/// as the new-chain deployment. The fail-secure default (`ChainNotConfigured`
/// error) ensures any unreviewed chain expansion fails at parse time
/// rather than silently routing Custom interactions through an
/// unvetted address set.
///
/// Adding a new chain: extend `ALLOWLIST` with `(chain_id, &CHAIN_NAME)`
/// and define `CHAIN_NAME: &[Address]` with verified addresses. Adding a
/// new contract on an existing chain: extend the relevant per-chain
/// slice. In both cases, verify against the upstream's canonical docs —
/// never take the address from a `/swap` or `/routes` response.
const ALLOWLIST: &[(u64, &[Address])] = &[
    (10, OPTIMISM_MAINNET),
    (130, UNICHAIN_MAINNET),
    (4663, ROBINHOOD_MAINNET),
    (
        5042,
        &[
            // LI.FI canonical deployments/arc.json (chain 5042).
            address!("A4072583658Fae592A3506A42431cb6316a8d40b"),
            // KyberSwap's explicit Arc entry (2026-09-22):
            // https://docs.kyberswap.com/developer-guide/aggregator-api/contracts
            address!("6131B5fae19EA4f9D964eAc0408E4408b66337b5"),
        ],
    ),
];

/// Optimism mainnet (chain 10). Verified against upstream docs.
/// Each address kept in its EIP-55 mixed-case canonical form so that
/// reviewers can sanity-check the value by eye against upstream pages.
const OPTIMISM_MAINNET: &[Address] = &[
    // KyberSwap MetaAggregationRouterV2 — CREATE2-deterministic across
    // all KyberSwap-supported chains. Single address serves as both
    // router (`tx.to`) and ERC-20 spender. Verified live 2026-05-16 via
    // upstream docs:
    // https://docs.kyberswap.com/Aggregator/aggregator-protocol-deployment/contracts-and-addresses
    address!("6131B5fae19EA4f9D964eAc0408E4408b66337b5"),
    // Velora Augustus V6.2 — single address across all 10 Velora-
    // supported chains (Optimism is in the list). Router == spender.
    // Verified live 2026-05-16 via `cast code` (49127 bytes) and
    // upstream docs:
    // https://developers.velora.xyz/augustus-swapper/augustus-v6.2-smart-contracts
    address!("6A000F20005980200259B80c5102003040001068"),
    // Canonical OKX Optimism V6 router, checked 2026-11-13 against
    // https://web3.okx.com/onchainos/dev-docs/trade/dex-smart-contract
    // Corroborated by authenticated /swap and chain-id/bytecode reads.
    address!("1f5b43127414e36c31ecb5ff5567262997cd24d0"),
    // OKX ERC-20 approval grantee on Optimism. Independently authenticated
    // 2026-09-20 against the Token Approval table (not the router table):
    // https://web3.okx.com/onchainos/dev-docs/trade/dex-smart-contract
    address!("68D6B739D2020067D1e2F713b999dA97E4d54812"),
    // Enso EnsoRouter on Optimism (10) -- tx.to == approval target.
    // CREATE2-deterministic (same as Unichain). Verified 2026-07-06 (3313 B).
    address!("F75584eF6673aD213a685a1B58Cc0330B8eA22Cf"),
    // LI.FI LiFiDiamond on Optimism (10) -- tx.to == approvalAddress.
    // Per-chain diamond. Provenance upgraded 2026-07-26: previously recorded as
    // "verified via li.quest + code size", which is API-plus-existence and does
    // NOT establish control (see the note on LIFI_ROUTER_ALLOWLIST). Now
    // AUTHENTICATED against LI.FI's canonical deployment records --
    // github.com/lifinance/contracts @ 24b24e0f112e542d3992aa42de31c31f6c84dc4c (immutable commit,
    // not a mutable branch path), deployments/optimism.json -> LiFiDiamond matches this
    // address exactly. Address unchanged; only the basis for trusting it is
    // now sound.
    address!("1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE"),
    // OpenOcean OpenOceanExchangeProxy on Optimism (10) -- router == spender.
    // Deterministic proxy (same as Unichain). Verified 2026-07-06 (2092 B).
    address!("6352a56caadC4F1E25CD6c75970Fa768A3304e64"),
    // DODOFeeRouteProxy (for widget) on Optimism. Authenticated 2026-09-20:
    // https://docs.dodoex.io/en/developer/contracts/dodo-v1-v2/contracts-address/optimism
    address!("8b09DB11ea380d6454D2592D334FFC319ce6EF3E"),
    // DODOApprove on Optimism, authenticated by the same deployment record.
    // This is the ERC-20 spender, distinct from DODOApproveProxy.
    address!("a492d6eABcdc3E204676f15B950bBdD448080364"),
];

/// Robinhood mainnet (chain 4663). KyberSwap + LI.FI as of 2026-07-26. Velora
/// and retired aggregators do not support 4663 (returning an
/// unsupported-network error listing their chains); OKX is parked. When another
/// aggregator adds 4663, append its router/spender here after upstream
/// verification.
///
/// NOTE: the LI.FI entry is a per-chain LiFiDiamond address (as on Optimism) —
/// the Unichain diamond has no code on 4663, so its address does not carry
/// over.
const ROBINHOOD_MAINNET: &[Address] = &[
    // pons SwapRouter02. Serves as both Custom interaction target and ERC-20
    // allowance spender for the direct pons solver. Authenticated from pons's
    // published integration contract registry (docs.ponsfamily.com); onchain
    // `factory()` resolves to the separately published pons V3 factory
    // 0x1f7d...EfA (verified 2026-08-03).
    address!("Caf681a66D020601342297493863E78C959E5cb2"),
    // KyberSwap MetaAggregationRouterV2. Router == ERC-20 spender.
    // AUTHENTICATION: this is byte-for-byte the SAME CREATE2-deterministic
    // address already allowlisted above for OP / HyperEVM / Unichain, each
    // sourced from KyberSwap's canonical contracts-and-addresses docs. That
    // prior-verified match is what justifies the entry — a poisoned routes
    // response could not introduce a NEW address here, only agree with one we
    // already trust. `cast code` on 4663 (13,724 bytes) and a live routes query
    // (0.1 WETH -> 191.09 USDG) are corroboration that it is deployed and used
    // on this chain, not the basis for trusting it.
    // Load-bearing for the same reason as Unichain: KyberSwap routes Uniswap v4,
    // where Robinhood's stock/stable liquidity lives and which baseline cannot read.
    address!("6131B5fae19EA4f9D964eAc0408E4408b66337b5"),
    // LiFiDiamond on Robinhood — serves as both `tx.to` and ERC-20 spender.
    // AUTHENTICATED 2026-07-26 against LI.FI's canonical public deployment
    // records (github.com/lifinance/contracts -> deployments/robinhood.json,
    // LiFiDiamond; config/networks.json confirms robinhood == chainId 4663),
    // which is independent of the quote endpoint this gate defends against.
    // On-chain/API evidence (verified LiFiDiamond with LI.FI facets on
    // Blockscout, 254-byte proxy, live quote match) is corroboration only:
    // eth_getCode proves existence, never control. Matches the solver-level
    // LIFI_ROUTER_ALLOWLIST.
    address!("B477751B76CF82d00a686A1232f5fCD772414Af3"),
];

/// Unichain mainnet (chain 130). KyberSwap + Velora + OpenOcean + DODO +
/// OKX + LI.FI + Enso. When a new aggregator is enabled on Unichain, append its
/// router/spender here after upstream verification — the SOLVER-level allowlist
/// is NOT sufficient: the driver independently rejects any non-allowlisted
/// Custom target / spender.
const UNICHAIN_MAINNET: &[Address] = &[
    // KyberSwap MetaAggregationRouterV2 — same CREATE2-deterministic address
    // as OP/HL. Verified live 2026-06-29: KyberSwap's Unichain aggregator
    // (aggregator-api.kyberswap.com/unichain) returns this exact router for
    // real Uniswap-v4 routes on chain 130. Router == ERC-20 spender.
    address!("6131B5fae19EA4f9D964eAc0408E4408b66337b5"),
    // Velora (ParaSwap) Augustus V6.2 — unified router AND tokenTransferProxy
    // (== ERC-20 spender). Verified live 2026-06-30: api.velora.xyz network=130
    // returns this exact contractAddress == tokenTransferProxy; matches the
    // solver-level VELORA_ROUTER_ALLOWLIST. Same address on all Velora chains.
    address!("6A000F20005980200259B80c5102003040001068"),
    // OpenOcean OpenOceanExchangeProxy on Unichain (130) — router (`tx.to`) ==
    // ERC-20 spender. Verified on-chain via `cast code` on chain 130; matches
    // the solver-level OPENOCEAN_ROUTER_ALLOWLIST.
    address!("6352a56caadC4F1E25CD6c75970Fa768A3304e64"),
    // DODO DODORouteProxy on Unichain (130) — the router we call as `to`.
    // Verified on-chain via `cast code` on chain 130; matches the solver-level
    // DODO_ROUTER_ALLOWLIST. DODO uses a SEPARATE ERC-20 approval target
    // (DODOApproveProxy, below) as the allowance spender — both must be
    // allowlisted because the driver validates BOTH target and spender.
    address!("89Ba4039841587B0a4cFfDF17AEE30caCF006f4D"),
    // DODO DODOApproveProxy on Unichain (130) — the ERC-20 approval target
    // (allowance spender, `targetApproveAddr`) the DODORouteProxy pulls the sell
    // token through. Distinct from the router `to` above. Verified on-chain via
    // `cast code`; matches the solver-level DODO_ROUTER_ALLOWLIST.
    address!("f3d60Ba9e76459A7075E9676740347B7413462Dd"),
    // Canonical OKX Unichain V6 router, same upstream table and verification
    // as Optimism (2026-11-13); matches the solver-level pin.
    address!("e3dab8bf5187f9b4e8e89ff5414d7cf71e2c82e1"),
    // OKX ERC-20 approval grantee on Unichain. Independently authenticated
    // 2026-09-20 against the Token Approval table (not the router table):
    // https://web3.okx.com/onchainos/dev-docs/trade/dex-smart-contract
    address!("2e28281Cf3D58f475cebE27bec4B8a23dFC7782c"),
    // LI.FI LiFiDiamond on Unichain (130) — BOTH the same-chain swap `tx.to` AND
    // the ERC-20 approval target (estimate.approvalAddress == tx.to). Verified
    // 2026-06-30 via li.quest/v1/quote + `eth_getCode` (254-byte EIP-2535 proxy);
    // matches the solver-level LIFI_ROUTER_ALLOWLIST.
    address!("864b314D4C5a0399368609581d3E8933a63b9232"),
    // Enso EnsoRouter on Unichain (130) — the Shortcuts /route `tx.to`, which is
    // ALSO the ERC-20 approval target (routingStrategy=router pulls tokenIn via
    // the approval). Verified 2026-06-30 via authenticated Enso probe +
    // `eth_getCode` (3313 B, stable across pairs); matches ENSO_ROUTER_ALLOWLIST.
    address!("F75584eF6673aD213a685a1B58Cc0330B8eA22Cf"),
];

/// Validation error from [`validate`] / [`validate_target`] /
/// [`validate_value`].
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum Error {
    #[error(
        "interaction target {target:?} not on driver allowlist for chain {chain_id} — refusing \
         interaction. If this is a legitimate new router, add it to ALLOWLIST in \
         driver/src/domain/competition/solution/custom_allowlist.rs after independent \
         verification."
    )]
    TargetNotAllowed { target: Address, chain_id: u64 },

    #[error(
        "Custom allowance spender {spender:?} not on driver allowlist for chain {chain_id} — \
         refusing approval. Add to ALLOWLIST after upstream-verified."
    )]
    SpenderNotAllowed { spender: Address, chain_id: u64 },

    #[error(
        "Custom allowance amount {amount} exceeds MAX_CUSTOM_ALLOWANCE (2^200). Solvers must not \
         request unlimited approvals (U256::MAX) — issue per-trade amounts scoped to the actual \
         order size."
    )]
    AmountTooLarge { amount: U256 },

    #[error(
        "interaction native-ETH value {value} exceeds MAX_INTERACTION_VALUE (2^200). Solvers must \
         not request unbounded native-token transfers — value must be scoped to settlement ETH \
         balance."
    )]
    ValueTooLarge { value: U256 },

    #[error(
        "Driver allowlist not configured for chain {chain_id}. Custom interactions on \
         unconfigured chains are rejected fail-secure. Add a per-chain entry to ALLOWLIST in \
         custom_allowlist.rs."
    )]
    ChainNotConfigured { chain_id: u64 },

    #[error("interaction calldata is not authorized for target {target:?} on chain {chain_id}")]
    CallDataNotAllowed { target: Address, chain_id: u64 },
}

impl Error {
    /// Stable, low-cardinality label for the `custom_interaction_rejected`
    /// Prometheus metric.
    pub fn metric_reason(&self) -> &'static str {
        match self {
            Error::TargetNotAllowed { .. } => "target_not_allowed",
            Error::SpenderNotAllowed { .. } => "spender_not_allowed",
            Error::AmountTooLarge { .. } => "amount_too_large",
            Error::ValueTooLarge { .. } => "value_too_large",
            Error::ChainNotConfigured { .. } => "chain_not_configured",
            Error::CallDataNotAllowed { .. } => "calldata_not_allowed",
        }
    }
}

/// Validate a `Custom` interaction against the driver-level allowlist.
///
/// Returns `Ok(())` if every check passes. Returns `Err(...)` on the first
/// violation — callers should log + emit `custom_interaction_rejected`
/// metric + propagate to the solver as a parse error.
const PROTECTED_TARGETS: &[Address] = &[
    ROBINHOOD_ELFOMO,
    arc_sushi::ROUTER,
    arc_routes::AERO_ROUTER,
    arc_routes::V4_ROUTER,
    ARC_UNISWAP_V3_ROUTER,
    ARC_SYNTHRA_ROUTER,
    ARC_ACHSWAP_ROUTER,
    ARC_ARCHERY_ROUTER,
    ETHEREUM_FXUSD,
    OPTIMISM_CURVE_3POOL,
    OPTIMISM_WOOFI_ROUTER,
    OPTIMISM_UNISWAP_V4_ADAPTER,
    ROBINHOOD_EKUBO_ROUTER,
    ROBINHOOD_UP33_ROUTER,
    OPTIMISM_VELODROME_ROUTER,
    UNICHAIN_VELODROME_ROUTER,
    ROBINHOOD_PANCAKESWAP_V3_ROUTER,
    ROBINHOOD_FABLES_ADAPTER,
    ROBINHOOD_UNISWAP_V4_ADAPTER,
    ROBINHOOD_RAMSES_V3_ROUTER,
    OPTIMISM_SLIPSTREAM_ROUTER,
    UNICHAIN_UNISWAP_V4_ADAPTER,
    metric::ROUTER,
];

pub(crate) fn is_protected_target(target: Address, chain_id: u64) -> bool {
    PROTECTED_TARGETS.contains(&target)
        || (chain_id == 999 && hyperevm::router_venue(target).is_some())
}

pub fn validate(custom: &interaction::Custom, chain_id: u64) -> Result<(), Error> {
    validate_with_required_output(custom, chain_id, None)
}

pub fn validate_with_required_output(
    custom: &interaction::Custom,
    chain_id: u64,
    required_amounts: Option<RequiredAmounts>,
) -> Result<(), Error> {
    validate_with_settlement(custom, chain_id, required_amounts, None)
}

/// The settlement comes from the driver's contracts, never from solver JSON.
pub fn validate_with_settlement(
    custom: &interaction::Custom,
    chain_id: u64,
    required_amounts: Option<RequiredAmounts>,
    settlement: Option<Address>,
) -> Result<(), Error> {
    let target = Address::from(custom.target);
    if chain_id == 999 {
        // No generic routers, native value, arbitrary recipients or
        // approval-only calls.
        let reject = || Error::CallDataNotAllowed { target, chain_id };
        let venue = hyperevm::router_venue(target).ok_or_else(reject)?;
        let required = required_amounts.ok_or_else(reject)?;
        if settlement != Some(hyperevm::SETTLEMENT) {
            return Err(reject());
        }
        let input = custom.inputs.first().ok_or_else(reject)?.amount.0;
        let output = custom.outputs.first().ok_or_else(reject)?.amount.0;
        let data = custom.call_data.as_ref();
        let deadline = if let Some(word) = venue.deadline_word() {
            let start = 4 + word * 32;
            let time = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| reject())?
                .as_secs();
            let expiry = u64::try_from(U256::from_be_slice(
                data.get(start..start + 32).ok_or_else(reject)?,
            ))
            .map_err(|_| reject())?;
            if expiry <= time || expiry > time.saturating_add(120) {
                return Err(reject());
            }
            expiry
        } else {
            0
        };
        let expected = venue
            .calldata(
                required.sell_token,
                required.buy_token,
                input,
                output,
                deadline,
            )
            .ok_or_else(reject)?;
        return if data == expected
            && validate_common_direct_swap(custom, required, target, input, output)
        {
            Ok(())
        } else {
            Err(reject())
        };
    }
    if chain_id == 5042 && target == arc_routes::AERO_ROUTER {
        let reject = || Error::CallDataNotAllowed { target, chain_id };
        let required = required_amounts.ok_or_else(reject)?;
        let recipient = settlement.filter(|s| !s.is_zero()).ok_or_else(reject)?;
        let input = custom.inputs.first().ok_or_else(reject)?.amount.0;
        let minimum = custom.outputs.first().ok_or_else(reject)?.amount.0;
        let expected = arc_routes::aero_calldata(
            required.sell_token,
            required.buy_token,
            input,
            minimum,
            recipient,
        )
        .ok_or_else(reject)?;
        return if validate_common_direct_swap(custom, required, target, input, minimum)
            && custom.call_data.as_ref() == expected
        {
            Ok(())
        } else {
            Err(reject())
        };
    }
    // required_custom_amounts permits this grammar only as an ordered, atomic
    // transfer+swap pair with one fulfillment and no pre/post interactions.
    if chain_id == 5042
        && (target == arc_routes::V4_ROUTER
            || required_amounts.is_some_and(|r| r.arc_v4_input.is_some() && target == r.sell_token))
    {
        return validate_arc_v4(custom, required_amounts);
    }
    // Ethereum's native f(x) lane is intentionally NOT added to the generic
    // address-only router allowlist. fxUSD is an ERC-20 proxy, so allowing the
    // address generically would also authorize `transfer(attacker, ...)` from
    // Settlement. Accept only the exact redeem shape emitted by the solver and
    // bind its receiver, assets and amounts to the declared interaction.
    if chain_id == 1 && Address::from(custom.target) == ETHEREUM_FXUSD {
        validate_value(custom.value.0)?;
        for required in &custom.allowances {
            if required.0.amount > MAX_CUSTOM_ALLOWANCE {
                return Err(Error::AmountTooLarge {
                    amount: required.0.amount,
                });
            }
        }
        return validate_fxusd_redeem(custom, required_amounts);
    }
    // Like f(x), direct Curve receives a selector-scoped exception rather than
    // joining the generic address allowlist. This binds pool indices, assets,
    // exact input, output floor and allowance to the declared interaction and
    // keeps the pool forbidden in arbitrary pre/post interaction slots.
    if chain_id == 10 && Address::from(custom.target) == OPTIMISM_CURVE_3POOL {
        validate_value(custom.value.0)?;
        for required in &custom.allowances {
            if required.0.amount > MAX_CUSTOM_ALLOWANCE {
                return Err(Error::AmountTooLarge {
                    amount: required.0.amount,
                });
            }
        }
        return validate_curve_exchange(custom, required_amounts, &OPTIMISM_CURVE_3POOL_COINS, 10);
    }
    // WOOFi's router also exposes arbitrary external-swap functionality. Keep
    // it out of the address-only allowlist and accept only the exact direct
    // swap shape, bound to the fulfillment and Settlement recipient.
    if chain_id == 10 && Address::from(custom.target) == OPTIMISM_WOOFI_ROUTER {
        validate_value(custom.value.0)?;
        for required in &custom.allowances {
            if required.0.amount > MAX_CUSTOM_ALLOWANCE {
                return Err(Error::AmountTooLarge {
                    amount: required.0.amount,
                });
            }
        }
        return validate_woofi_swap(custom, required_amounts);
    }
    // The immutable Ophis adapter has no arbitrary-call or recipient surface,
    // but still receives a selector-scoped exception so a compromised solver
    // cannot misdeclare its pair, input, output floor, or allowance.
    if (chain_id == 10 && Address::from(custom.target) == OPTIMISM_UNISWAP_V4_ADAPTER)
        || (chain_id == 130 && Address::from(custom.target) == UNICHAIN_UNISWAP_V4_ADAPTER)
        || (chain_id == 4663 && Address::from(custom.target) == ROBINHOOD_FABLES_ADAPTER)
        || (chain_id == 4663 && Address::from(custom.target) == ROBINHOOD_UNISWAP_V4_ADAPTER)
    {
        validate_value(custom.value.0)?;
        for required in &custom.allowances {
            if required.0.amount > MAX_CUSTOM_ALLOWANCE {
                return Err(Error::AmountTooLarge {
                    amount: required.0.amount,
                });
            }
        }
        return validate_uniswap_v4_swap(custom, required_amounts, chain_id);
    }
    // Ekubo's Yul router has no ABI selector and embeds route instructions in
    // packed calldata. Keep it out of the generic allowlist: accept only the
    // Core-hop grammar emitted by the dedicated solver, with forwarding scoped
    // exclusively to Robinhood's authenticated Ve33 deployment.
    if chain_id == 4663 && Address::from(custom.target) == ROBINHOOD_EKUBO_ROUTER {
        validate_value(custom.value.0)?;
        return validate_ekubo_route(custom, required_amounts);
    }
    // UP33's Solidly V2 router exposes more functionality than Ophis needs.
    // Permit only exact-input paths bound to the fulfillment and Settlement.
    if chain_id == 4663 && Address::from(custom.target) == ROBINHOOD_UP33_ROUTER {
        validate_value(custom.value.0)?;
        return validate_solidly_swap(
            custom,
            required_amounts,
            4663,
            ROBINHOOD_UP33_ROUTER,
            ROBINHOOD_UP33_FACTORY,
            ROBINHOOD_SETTLEMENT,
            ROBINHOOD_WETH,
            false,
        );
    }
    if (chain_id == 10 && Address::from(custom.target) == OPTIMISM_VELODROME_ROUTER)
        || (chain_id == 130 && Address::from(custom.target) == UNICHAIN_VELODROME_ROUTER)
    {
        let (router, factory, settlement, leaf) = if chain_id == 10 {
            (
                OPTIMISM_VELODROME_ROUTER,
                OPTIMISM_VELODROME_FACTORY,
                OPTIMISM_SETTLEMENT,
                false,
            )
        } else {
            (
                UNICHAIN_VELODROME_ROUTER,
                UNICHAIN_VELODROME_FACTORY,
                UNICHAIN_SETTLEMENT,
                true,
            )
        };
        validate_value(custom.value.0)?;
        return validate_solidly_swap(
            custom,
            required_amounts,
            chain_id,
            router,
            factory,
            settlement,
            OPTIMISM_WETH,
            leaf,
        );
    }
    let target = Address::from(custom.target);
    if (chain_id == 4663
        && [ROBINHOOD_PANCAKESWAP_V3_ROUTER, ROBINHOOD_RAMSES_V3_ROUTER].contains(&target))
        || (chain_id == 10 && target == OPTIMISM_SLIPSTREAM_ROUTER)
        || (chain_id == 5042
            && [
                ARC_UNISWAP_V3_ROUTER,
                ARC_SYNTHRA_ROUTER,
                ARC_ACHSWAP_ROUTER,
                ARC_ARCHERY_ROUTER,
            ]
            .contains(&target))
    {
        return validate_direct_v3_swap(custom, required_amounts, chain_id, settlement);
    }
    if chain_id == 5042 && target == arc_sushi::ROUTER {
        let reject = || Error::CallDataNotAllowed { target, chain_id };
        let required = required_amounts.ok_or_else(reject)?;
        let settlement = settlement
            .filter(|address| !address.is_zero())
            .ok_or_else(reject)?;
        let (input, minimum) = arc_sushi::decode(
            custom.call_data.as_ref(),
            required.sell_token,
            required.buy_token,
            settlement,
        )
        .ok_or_else(reject)?;
        return if validate_common_direct_swap(custom, required, target, input, minimum) {
            Ok(())
        } else {
            Err(reject())
        };
    }
    if chain_id == 4663 && target == ROBINHOOD_ELFOMO {
        return validate_elfomo_swap(custom, required_amounts);
    }
    // Metric's router also exposes exact-output, externalSwap, sequence and
    // payment helpers, and never checks path tokens against the pools. Accept
    // only the canonical exact-input call over one pinned pool, or two pinned
    // pools joined by one token, bound to the fulfillment and Settlement.
    if chain_id == metric::CHAIN_ID && target == metric::ROUTER {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(u64::MAX, |elapsed| elapsed.as_secs());
        return validate_metric_swap(custom, required_amounts, now);
    }
    let allowlist = chain_allowlist(chain_id)?;

    // (1) target — `ContractAddress(Address)` is opaque from outside its
    // defining crate; the public path is `Address::from(...)`.
    let target: Address = Address::from(custom.target);
    if !allowlist.contains(&target) {
        return Err(Error::TargetNotAllowed { target, chain_id });
    }

    // (2) Reject extreme native-value sentinels. This large cap is not a
    // balance-conservation bound; generic router calldata remains trusted.
    let value: U256 = custom.value.0;
    if value > MAX_INTERACTION_VALUE {
        return Err(Error::ValueTooLarge { value });
    }

    // (3) + (4) — each allowance
    for required in &custom.allowances {
        let allowance = required.0;
        if !allowlist.contains(&allowance.spender) {
            return Err(Error::SpenderNotAllowed {
                spender: allowance.spender,
                chain_id,
            });
        }
        if allowance.amount > MAX_CUSTOM_ALLOWANCE {
            return Err(Error::AmountTooLarge {
                amount: allowance.amount,
            });
        }
    }

    Ok(())
}

fn validate_common_direct_swap(
    custom: &interaction::Custom,
    required: RequiredAmounts,
    target: Address,
    amount_in: U256,
    min_out: U256,
) -> bool {
    let Some(input) = custom.inputs.first().filter(|_| custom.inputs.len() == 1) else {
        return false;
    };
    let Some(output) = custom.outputs.first().filter(|_| custom.outputs.len() == 1) else {
        return false;
    };
    let Some(allowance) = custom
        .allowances
        .first()
        .filter(|_| custom.allowances.len() == 1)
    else {
        return false;
    };
    let allowance = allowance.0;
    amount_in <= required.max_input
        && min_out >= required.min_output
        && Address::from(input.token) == required.sell_token
        && input.amount.0 == amount_in
        && Address::from(output.token) == required.buy_token
        && output.amount.0 == min_out
        && allowance.token == required.sell_token.into()
        && allowance.spender == target
        && allowance.amount == amount_in
        && allowance.amount <= MAX_CUSTOM_ALLOWANCE
        && custom.value.0.is_zero()
        && !custom.internalize
}

fn validate_arc_v4(
    custom: &interaction::Custom,
    required: Option<RequiredAmounts>,
) -> Result<(), Error> {
    let target = Address::from(custom.target);
    let reject = || Error::CallDataNotAllowed {
        target,
        chain_id: 5042,
    };
    let required = required.ok_or_else(reject)?;
    let routed_input = required
        .arc_v4_input
        .filter(|amount| !amount.is_zero() && *amount <= required.max_input)
        .ok_or_else(reject)?;
    if !custom.value.0.is_zero()
        || custom.internalize
        || !custom.allowances.is_empty()
        || !arc_routes::valid_pair(required.sell_token, required.buy_token)
    {
        return Err(reject());
    }
    if target == arc_routes::V4_ROUTER {
        let output = custom
            .outputs
            .first()
            .filter(|_| custom.outputs.len() == 1)
            .ok_or_else(reject)?;
        if !custom.inputs.is_empty()
            || Address::from(output.token) != required.buy_token
            || output.amount.0 < required.min_output
            || !arc_routes::valid_v4_calldata(
                custom.call_data.as_ref(),
                required.sell_token,
                required.buy_token,
                routed_input,
                output.amount.0,
            )
        {
            return Err(reject());
        }
    } else {
        let input = custom
            .inputs
            .first()
            .filter(|_| custom.inputs.len() == 1)
            .ok_or_else(reject)?;
        if target != required.sell_token
            || Address::from(input.token) != required.sell_token
            || input.amount.0 != routed_input
            || !custom.outputs.is_empty()
            || custom.call_data.as_ref() != arc_routes::v4_funding(routed_input)
        {
            return Err(reject());
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn validate_solidly_swap(
    custom: &interaction::Custom,
    required_amounts: Option<RequiredAmounts>,
    chain_id: u64,
    router: Address,
    expected_factory: Address,
    settlement: Address,
    weth: Address,
    leaf: bool,
) -> Result<(), Error> {
    let reject = || Error::CallDataNotAllowed {
        target: router,
        chain_id,
    };
    let data = custom.call_data.as_ref();
    let stride = if leaf { 96 } else { 128 };
    let selector = if leaf {
        LEAF_SWAP_EXACT_TOKENS_SELECTOR
    } else {
        UP33_SWAP_EXACT_TOKENS_SELECTOR
    };
    if data.len() < 4 + 32 * 6 + stride || data[..4] != selector {
        return Err(reject());
    }
    let word = |offset: usize| U256::from_be_slice(&data[offset..offset + 32]);
    let address = |offset: usize| Address::from_slice(&data[offset + 12..offset + 32]);
    let amount_in = word(4);
    let min_out = word(36);
    if word(68) != U256::from(160) || address(100) != settlement || word(132) != U256::MAX {
        return Err(reject());
    }
    let route_len: usize = word(164).try_into().map_err(|_| reject())?;
    if !(1..=2).contains(&route_len) || data.len() != 4 + 32 * 6 + stride * route_len {
        return Err(reject());
    }
    let mut current = address(196);
    let sell = current;
    for i in 0..route_len {
        let offset = 196 + i * stride;
        let from = address(offset);
        let to = address(offset + 32);
        let stable = word(offset + 64);
        let factory = if leaf {
            expected_factory
        } else {
            address(offset + 96)
        };
        if from != current || stable > U256::from(1) || factory != expected_factory {
            return Err(reject());
        }
        current = to;
        if route_len == 2 && i == 0 && current != weth {
            return Err(reject());
        }
    }
    let Some(required) = required_amounts else {
        return Err(reject());
    };
    if sell != required.sell_token
        || current != required.buy_token
        || !validate_common_direct_swap(custom, required, router, amount_in, min_out)
    {
        return Err(reject());
    }
    Ok(())
}

fn validate_direct_v3_swap(
    custom: &interaction::Custom,
    required: Option<RequiredAmounts>,
    chain_id: u64,
    configured_settlement: Option<Address>,
) -> Result<(), Error> {
    let target = Address::from(custom.target);
    let reject = || Error::CallDataNotAllowed { target, chain_id };
    let cl = [
        ROBINHOOD_RAMSES_V3_ROUTER,
        OPTIMISM_SLIPSTREAM_ROUTER,
        ARC_ARCHERY_ROUTER,
    ]
    .contains(&target);
    let legacy = target == ARC_ACHSWAP_ROUTER;
    let deadline = cl || legacy;
    let settlement = if chain_id == 5042 {
        configured_settlement
            .filter(|address| !address.is_zero())
            .ok_or_else(reject)?
    } else if chain_id == 10 {
        OPTIMISM_SETTLEMENT
    } else {
        ROBINHOOD_SETTLEMENT
    };
    let data = custom.call_data.as_ref();
    let selector = if cl {
        [0xa0, 0x26, 0x38, 0x3e]
    } else if legacy {
        [0x41, 0x4b, 0xf3, 0x89]
    } else {
        [0x04, 0xe4, 0x5a, 0xaf]
    };
    if data.len() != 4 + 32 * if deadline { 8 } else { 7 } || data[..4] != selector {
        return Err(reject());
    }
    let word = |i: usize| U256::from_be_slice(&data[4 + i * 32..4 + (i + 1) * 32]);
    let address = |i: usize| Address::from_slice(&data[4 + i * 32 + 12..4 + (i + 1) * 32]);
    for i in [0, 1, 3] {
        if data[4 + i * 32..4 + i * 32 + 12].iter().any(|&b| b != 0) {
            return Err(reject());
        }
    }
    let amount_index = if deadline { 5 } else { 4 };
    let Some(required) = required else {
        return Err(reject());
    };
    if address(0) != required.sell_token
        || address(1) != required.buy_token
        || address(3) != settlement
        || word(2).is_zero()
        || word(2) > U256::from(if cl { 32_767 } else { 999_999 })
        || (deadline && word(4) != U256::MAX)
        || !word(amount_index + 2).is_zero()
        || !validate_common_direct_swap(
            custom,
            required,
            target,
            word(amount_index),
            word(amount_index + 1),
        )
    {
        return Err(reject());
    }
    Ok(())
}

fn validate_elfomo_swap(
    custom: &interaction::Custom,
    required: Option<RequiredAmounts>,
) -> Result<(), Error> {
    use alloy::sol_types::SolCall;
    alloy::sol! {
        function swap(address fromToken, address toToken, int256 specifiedAmount,
            uint256 limitAmount, address receiver, uint256 partnerId) external;
    }
    let reject = || Error::CallDataNotAllowed {
        target: ROBINHOOD_ELFOMO,
        chain_id: 4663,
    };
    let required = required.ok_or_else(reject)?;
    let data = custom.call_data.as_ref();
    let call = swapCall::abi_decode(data).map_err(|_| reject())?;
    if call.abi_encode() != data
        || call.specifiedAmount <= alloy::primitives::I256::ZERO
        || call.limitAmount.is_zero()
        || call.fromToken != required.sell_token
        || call.toToken != required.buy_token
        || call.fromToken.is_zero()
        || call.toToken.is_zero()
        || call.fromToken == call.toToken
        || call.receiver != ROBINHOOD_SETTLEMENT
        || !call.partnerId.is_zero()
        || !validate_common_direct_swap(
            custom,
            required,
            ROBINHOOD_ELFOMO,
            call.specifiedAmount.into_raw(),
            call.limitAmount,
        )
    {
        return Err(reject());
    }
    Ok(())
}

fn validate_metric_swap(
    custom: &interaction::Custom,
    required: Option<RequiredAmounts>,
    now: u64,
) -> Result<(), Error> {
    let reject = || Error::CallDataNotAllowed {
        target: metric::ROUTER,
        chain_id: metric::CHAIN_ID,
    };
    let required = required.ok_or_else(reject)?;
    let (input, minimum) = metric::decode(
        custom.call_data.as_ref(),
        required.sell_token,
        required.buy_token,
        ROBINHOOD_SETTLEMENT,
        now,
    )
    .ok_or_else(reject)?;
    if validate_common_direct_swap(custom, required, metric::ROUTER, input, minimum) {
        Ok(())
    } else {
        Err(reject())
    }
}

fn validate_ekubo_route(
    custom: &interaction::Custom,
    required_amounts: Option<RequiredAmounts>,
) -> Result<(), Error> {
    let reject = || Error::CallDataNotAllowed {
        target: ROBINHOOD_EKUBO_ROUTER,
        chain_id: 4663,
    };
    let data = custom.call_data.as_ref();
    const HEADER: usize = 78;
    const CORE_HOP: usize = 89;
    if data.len() < HEADER + 17 + CORE_HOP || data[0] != 1 {
        return Err(reject());
    }
    let split_count = usize::from(data[1]) + 1;
    if split_count > 8 {
        return Err(reject());
    }
    let specified = Address::from_slice(&data[2..22]);
    let calculated = Address::from_slice(&data[22..42]);
    let threshold = i128::from_be_bytes(data[42..58].try_into().map_err(|_| reject())?);
    let recipient = Address::from_slice(&data[58..78]);
    let Some(required) = required_amounts else {
        return Err(reject());
    };
    if specified != required.sell_token
        || calculated != required.buy_token
        || recipient != ROBINHOOD_SETTLEMENT
        || threshold <= 0
    {
        return Err(reject());
    }
    let mut cursor = HEADER;
    let mut total_in = U256::ZERO;
    for _ in 0..split_count {
        if cursor + 17 > data.len() {
            return Err(reject());
        }
        let amount =
            i128::from_be_bytes(data[cursor..cursor + 16].try_into().map_err(|_| reject())?);
        if amount <= 0 {
            return Err(reject());
        }
        total_in = total_in
            .checked_add(U256::from(amount as u128))
            .ok_or_else(reject)?;
        let hops = usize::from(data[cursor + 16]) + 1;
        if hops > 4 {
            return Err(reject());
        }
        cursor += 17;
        let mut current = specified;
        for _ in 0..hops {
            if cursor + CORE_HOP > data.len() {
                return Err(reject());
            }
            let kind = data[cursor];
            cursor += 1;
            let expected_extension = if kind == 0 {
                Address::ZERO
            } else if kind == 1 {
                if cursor + 20 + CORE_HOP - 1 > data.len() {
                    return Err(reject());
                }
                let forwardee = Address::from_slice(&data[cursor..cursor + 20]);
                cursor += 20;
                if forwardee != ROBINHOOD_EKUBO_VE33 {
                    return Err(reject());
                }
                forwardee
            } else {
                return Err(reject());
            };
            let token0 = Address::from_slice(&data[cursor..cursor + 20]);
            let token1 = Address::from_slice(&data[cursor + 20..cursor + 40]);
            // PoolConfig follows token0/token1; its high 160 bits are extension.
            let extension = Address::from_slice(&data[cursor + 40..cursor + 60]);
            // The final four bytes are Ekubo's route control word. Non-zero
            // controls can change the linear hop semantics validated here.
            if token0 >= token1
                || extension != expected_extension
                || data[cursor + 84..cursor + 88] != [0; 4]
            {
                return Err(reject());
            }
            current = if current == token0 {
                token1
            } else if current == token1 {
                token0
            } else {
                return Err(reject());
            };
            cursor += CORE_HOP - 1;
        }
        if current != calculated {
            return Err(reject());
        }
    }
    let min_out = U256::from(threshold as u128);
    if cursor != data.len()
        || !validate_common_direct_swap(custom, required, ROBINHOOD_EKUBO_ROUTER, total_in, min_out)
    {
        return Err(reject());
    }
    Ok(())
}

fn validate_fxusd_redeem(
    custom: &interaction::Custom,
    required_amounts: Option<RequiredAmounts>,
) -> Result<(), Error> {
    let reject = || Error::CallDataNotAllowed {
        target: ETHEREUM_FXUSD,
        chain_id: 1,
    };
    let data = custom.call_data.as_ref();
    if data.len() != 4 + 32 * 4 || data[..4] != FXUSD_REDEEM_SELECTOR || !custom.value.0.is_zero() {
        return Err(reject());
    }
    let word_address = |offset: usize| Address::from_slice(&data[offset + 12..offset + 32]);
    let word_u256 = |offset: usize| U256::from_be_slice(&data[offset..offset + 32]);
    let base_token = word_address(4);
    let amount_in = word_u256(36);
    let receiver = word_address(68);
    let min_out = word_u256(100);
    let Some(required) = required_amounts else {
        return Err(reject());
    };
    if required.sell_token != ETHEREUM_FXUSD
        || base_token != required.buy_token
        || amount_in > required.max_input
        || min_out < required.min_output
    {
        return Err(reject());
    }

    let Some(input) = custom
        .inputs
        .as_slice()
        .first()
        .filter(|_| custom.inputs.len() == 1)
    else {
        return Err(reject());
    };
    let Some(output) = custom
        .outputs
        .as_slice()
        .first()
        .filter(|_| custom.outputs.len() == 1)
    else {
        return Err(reject());
    };
    let Some(required) = custom
        .allowances
        .as_slice()
        .first()
        .filter(|_| custom.allowances.len() == 1)
    else {
        return Err(reject());
    };
    let allowance = required.0;
    if receiver != ETHEREUM_SETTLEMENT
        || Address::from(input.token) != ETHEREUM_FXUSD
        || input.amount.0 != amount_in
        || Address::from(output.token) != base_token
        || output.amount.0 != min_out
        || allowance.token != ETHEREUM_FXUSD.into()
        || allowance.spender != ETHEREUM_SETTLEMENT
        || allowance.amount != amount_in
        || custom.internalize
    {
        return Err(reject());
    }
    Ok(())
}

fn validate_curve_exchange(
    custom: &interaction::Custom,
    required_amounts: Option<RequiredAmounts>,
    coins: &[Address],
    chain_id: u64,
) -> Result<(), Error> {
    let reject = || Error::CallDataNotAllowed {
        target: Address::from(custom.target),
        chain_id,
    };
    let data = custom.call_data.as_ref();
    if data.len() != 4 + 32 * 4 || data[..4] != CURVE_EXCHANGE_SELECTOR || !custom.value.0.is_zero()
    {
        return Err(reject());
    }
    let word_u256 = |offset: usize| U256::from_be_slice(&data[offset..offset + 32]);
    let i = word_u256(4);
    let j = word_u256(36);
    let amount_in = word_u256(68);
    let min_out = word_u256(100);
    let Ok(i): Result<usize, _> = i.try_into() else {
        return Err(reject());
    };
    let Ok(j): Result<usize, _> = j.try_into() else {
        return Err(reject());
    };
    if i == j || i >= coins.len() || j >= coins.len() {
        return Err(reject());
    }
    let sell_token = coins[i];
    let buy_token = coins[j];
    let Some(required) = required_amounts else {
        return Err(reject());
    };
    if sell_token != required.sell_token
        || buy_token != required.buy_token
        || amount_in.is_zero()
        || min_out.is_zero()
        || amount_in > required.max_input
        || min_out < required.min_output
    {
        return Err(reject());
    }
    let Some(input) = custom.inputs.first().filter(|_| custom.inputs.len() == 1) else {
        return Err(reject());
    };
    let Some(output) = custom.outputs.first().filter(|_| custom.outputs.len() == 1) else {
        return Err(reject());
    };
    let Some(required) = custom
        .allowances
        .first()
        .filter(|_| custom.allowances.len() == 1)
    else {
        return Err(reject());
    };
    let allowance = required.0;
    if Address::from(input.token) != sell_token
        || input.amount.0 != amount_in
        || Address::from(output.token) != buy_token
        || output.amount.0 != min_out
        || allowance.token != sell_token.into()
        || allowance.spender != Address::from(custom.target)
        || allowance.amount != amount_in
        || allowance.amount > MAX_CUSTOM_ALLOWANCE
        || custom.internalize
    {
        return Err(reject());
    }
    Ok(())
}

fn validate_woofi_swap(
    custom: &interaction::Custom,
    required_amounts: Option<RequiredAmounts>,
) -> Result<(), Error> {
    let reject = || Error::CallDataNotAllowed {
        target: OPTIMISM_WOOFI_ROUTER,
        chain_id: 10,
    };
    let data = custom.call_data.as_ref();
    if data.len() != 4 + 32 * 6 || data[..4] != WOOFI_SWAP_SELECTOR || !custom.value.0.is_zero() {
        return Err(reject());
    }
    let word_address = |offset: usize| Address::from_slice(&data[offset + 12..offset + 32]);
    let word_u256 = |offset: usize| U256::from_be_slice(&data[offset..offset + 32]);
    let sell_token = word_address(4);
    let buy_token = word_address(36);
    let amount_in = word_u256(68);
    let min_out = word_u256(100);
    let recipient = word_address(132);
    let rebate = word_address(164);
    let Some(required) = required_amounts else {
        return Err(reject());
    };
    if sell_token != required.sell_token
        || buy_token != required.buy_token
        || sell_token.is_zero()
        || buy_token.is_zero()
        || sell_token == buy_token
        || amount_in > required.max_input
        || min_out < required.min_output
        || recipient != OPTIMISM_SETTLEMENT
        || !rebate.is_zero()
    {
        return Err(reject());
    }
    let Some(input) = custom.inputs.first().filter(|_| custom.inputs.len() == 1) else {
        return Err(reject());
    };
    let Some(output) = custom.outputs.first().filter(|_| custom.outputs.len() == 1) else {
        return Err(reject());
    };
    let Some(allowance) = custom
        .allowances
        .first()
        .filter(|_| custom.allowances.len() == 1)
    else {
        return Err(reject());
    };
    let allowance = allowance.0;
    if Address::from(input.token) != sell_token
        || input.amount.0 != amount_in
        || Address::from(output.token) != buy_token
        || output.amount.0 != min_out
        || allowance.token != sell_token.into()
        || allowance.spender != OPTIMISM_WOOFI_ROUTER
        || allowance.amount != amount_in
        || custom.internalize
    {
        return Err(reject());
    }
    Ok(())
}

fn validate_uniswap_v4_swap(
    custom: &interaction::Custom,
    required_amounts: Option<RequiredAmounts>,
    chain_id: u64,
) -> Result<(), Error> {
    let adapter = Address::from(custom.target);
    let reject = || Error::CallDataNotAllowed {
        target: adapter,
        chain_id,
    };
    let (stablecoin, weth) = match (chain_id, adapter) {
        (10, OPTIMISM_UNISWAP_V4_ADAPTER) => (OPTIMISM_USDC, OPTIMISM_WETH),
        (130, UNICHAIN_UNISWAP_V4_ADAPTER) => (UNICHAIN_USDC, OPTIMISM_WETH),
        (4663, ROBINHOOD_FABLES_ADAPTER | ROBINHOOD_UNISWAP_V4_ADAPTER) => {
            (ROBINHOOD_USDG, ROBINHOOD_WETH)
        }
        _ => return Err(reject()),
    };
    let data = custom.call_data.as_ref();
    if data.len() != 4 + 32 * 3
        || data[..4] != UNISWAP_V4_SWAP_EXACT_INPUT_SELECTOR
        || !custom.value.0.is_zero()
    {
        return Err(reject());
    }
    let word_address = |offset: usize| Address::from_slice(&data[offset + 12..offset + 32]);
    let word_u256 = |offset: usize| U256::from_be_slice(&data[offset..offset + 32]);
    let sell_token = word_address(4);
    let amount_in = word_u256(36);
    let min_out = word_u256(68);
    let buy_token = if sell_token == weth {
        stablecoin
    } else if sell_token == stablecoin {
        weth
    } else {
        return Err(reject());
    };
    let Some(required) = required_amounts else {
        return Err(reject());
    };
    if required.sell_token != sell_token
        || required.buy_token != buy_token
        || amount_in > required.max_input
        || min_out < required.min_output
    {
        return Err(reject());
    }
    let Some(input) = custom.inputs.first().filter(|_| custom.inputs.len() == 1) else {
        return Err(reject());
    };
    let Some(output) = custom.outputs.first().filter(|_| custom.outputs.len() == 1) else {
        return Err(reject());
    };
    let Some(allowance) = custom
        .allowances
        .first()
        .filter(|_| custom.allowances.len() == 1)
    else {
        return Err(reject());
    };
    let allowance = allowance.0;
    if Address::from(input.token) != sell_token
        || input.amount.0 != amount_in
        || Address::from(output.token) != buy_token
        || output.amount.0 != min_out
        || allowance.token != sell_token.into()
        || allowance.spender != adapter
        || allowance.amount != amount_in
        || custom.internalize
    {
        return Err(reject());
    }
    Ok(())
}

/// Cap on the native-ETH `value` field of any solver-supplied interaction
/// (Custom + raw pre/post). Identical numeric to [`MAX_CUSTOM_ALLOWANCE`]
/// (`2^200`); kept as a distinct alias so future tuning of one doesn't
/// silently affect the other.
pub const MAX_INTERACTION_VALUE: U256 = MAX_CUSTOM_ALLOWANCE;

/// Validate a bare interaction target against the per-chain allowlist.
///
/// Used for solver-supplied `pre_interactions` and `post_interactions`
/// (`Call` DTOs at `solver/dto/solution.rs:150,259`) which bypass the
/// `Custom` wrapper entirely but ultimately land in the settlement
/// calldata via `encoding.rs:217`. Without this check, a malicious solver
/// could route arbitrary calls through pre/post slots and avoid the
/// `Custom` allowlist completely. Closes the HIGH from the 2026-05-22
/// Codex Cyber PR-E audit.
pub fn validate_target(target: Address, chain_id: u64) -> Result<(), Error> {
    let allowlist = chain_allowlist(chain_id)?;
    if !allowlist.contains(&target) {
        return Err(Error::TargetNotAllowed { target, chain_id });
    }
    Ok(())
}

/// Validate a bare interaction native-ETH value against
/// [`MAX_INTERACTION_VALUE`]. Used alongside [`validate_target`] for
/// pre/post interactions.
pub fn validate_value(value: U256) -> Result<(), Error> {
    if value > MAX_INTERACTION_VALUE {
        return Err(Error::ValueTooLarge { value });
    }
    Ok(())
}

fn chain_allowlist(chain_id: u64) -> Result<&'static [Address], Error> {
    ALLOWLIST
        .iter()
        .find(|(c, _)| *c == chain_id)
        .map(|(_, list)| *list)
        .ok_or(Error::ChainNotConfigured { chain_id })
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        crate::domain::competition::solution::interaction::Custom,
        alloy::primitives::{Bytes, U256, address},
        eth_domain_types as eth,
    };

    // KyberSwap router (verified on both OP and HL).
    const KYBER: Address = address!("6131B5fae19EA4f9D964eAc0408E4408b66337b5");
    // Velora Augustus V6.2 (OP only).
    // OKX V6 router on OP (used in the OKX coverage test below).
    const OKX_OP_ROUTER: Address = address!("1f5b43127414e36c31ecb5ff5567262997cd24d0");
    // OKX V6 spender on OP (separate from router — verifies router/spender
    // distinct-address handling).
    const OKX_OP_SPENDER: Address = address!("68D6B739D2020067D1e2F713b999dA97E4d54812");
    // pons SwapRouter02 on Robinhood mainnet.
    const PONS_ROUTER: Address = address!("Caf681a66D020601342297493863E78C959E5cb2");
    // Random off-allowlist address (audit-style attacker control).
    const ATTACKER: Address = address!("4242424242424242424242424242424242424242");

    fn make_custom(target: Address, allowances: Vec<(Address, U256)>) -> Custom {
        Custom {
            target: target.into(),
            value: eth::Ether(U256::ZERO),
            call_data: Bytes::new(),
            allowances: allowances
                .into_iter()
                .map(|(spender, amount)| {
                    eth::allowance::Required(eth::allowance::Allowance {
                        token: address!("0000000000000000000000000000000000000001").into(),
                        spender,
                        amount,
                    })
                })
                .collect(),
            inputs: vec![],
            outputs: vec![],
            internalize: false,
        }
    }

    fn make_fx_redeem(receiver: Address) -> Custom {
        let base = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
        let amount_in = U256::from(1_000u64);
        let min_out = U256::from(990u64);
        let mut data = Vec::with_capacity(132);
        data.extend_from_slice(&FXUSD_REDEEM_SELECTOR);
        for word in [
            U256::from_be_slice(base.as_slice()),
            amount_in,
            U256::from_be_slice(receiver.as_slice()),
            min_out,
        ] {
            data.extend_from_slice(&word.to_be_bytes::<32>());
        }
        Custom {
            target: ETHEREUM_FXUSD.into(),
            value: eth::Ether(U256::ZERO),
            call_data: data.into(),
            allowances: vec![
                eth::Allowance {
                    token: ETHEREUM_FXUSD.into(),
                    spender: ETHEREUM_SETTLEMENT,
                    amount: amount_in,
                }
                .into(),
            ],
            inputs: vec![eth::Asset {
                token: ETHEREUM_FXUSD.into(),
                amount: eth::TokenAmount(amount_in),
            }],
            outputs: vec![eth::Asset {
                token: base.into(),
                amount: eth::TokenAmount(min_out),
            }],
            internalize: false,
        }
    }

    fn make_curve_exchange(i: usize, j: usize) -> Custom {
        let amount_in = U256::from(1_000u64);
        let min_out = U256::from(990u64);
        let mut data = Vec::with_capacity(132);
        data.extend_from_slice(&CURVE_EXCHANGE_SELECTOR);
        for word in [U256::from(i), U256::from(j), amount_in, min_out] {
            data.extend_from_slice(&word.to_be_bytes::<32>());
        }
        let sell = OPTIMISM_CURVE_3POOL_COINS[i];
        let buy = OPTIMISM_CURVE_3POOL_COINS[j];
        Custom {
            target: OPTIMISM_CURVE_3POOL.into(),
            value: eth::Ether(U256::ZERO),
            call_data: data.into(),
            allowances: vec![
                eth::Allowance {
                    token: sell.into(),
                    spender: OPTIMISM_CURVE_3POOL,
                    amount: amount_in,
                }
                .into(),
            ],
            inputs: vec![eth::Asset {
                token: sell.into(),
                amount: eth::TokenAmount(amount_in),
            }],
            outputs: vec![eth::Asset {
                token: buy.into(),
                amount: eth::TokenAmount(min_out),
            }],
            internalize: false,
        }
    }

    fn make_woofi_swap(sell: Address, buy: Address) -> Custom {
        let amount_in = U256::from(1_000u64);
        let min_out = U256::from(990u64);
        let mut data = Vec::with_capacity(196);
        data.extend_from_slice(&WOOFI_SWAP_SELECTOR);
        for word in [
            U256::from_be_slice(sell.as_slice()),
            U256::from_be_slice(buy.as_slice()),
            amount_in,
            min_out,
            U256::from_be_slice(OPTIMISM_SETTLEMENT.as_slice()),
            U256::ZERO,
        ] {
            data.extend_from_slice(&word.to_be_bytes::<32>());
        }
        Custom {
            target: OPTIMISM_WOOFI_ROUTER.into(),
            value: eth::Ether(U256::ZERO),
            call_data: data.into(),
            allowances: vec![
                eth::Allowance {
                    token: sell.into(),
                    spender: OPTIMISM_WOOFI_ROUTER,
                    amount: amount_in,
                }
                .into(),
            ],
            inputs: vec![eth::Asset {
                token: sell.into(),
                amount: eth::TokenAmount(amount_in),
            }],
            outputs: vec![eth::Asset {
                token: buy.into(),
                amount: eth::TokenAmount(min_out),
            }],
            internalize: false,
        }
    }

    fn make_uniswap_v4_swap(sell: Address, buy: Address) -> Custom {
        let amount_in = U256::from(1_000u64);
        let min_out = U256::from(990u64);
        let mut data = Vec::with_capacity(100);
        data.extend_from_slice(&UNISWAP_V4_SWAP_EXACT_INPUT_SELECTOR);
        for word in [U256::from_be_slice(sell.as_slice()), amount_in, min_out] {
            data.extend_from_slice(&word.to_be_bytes::<32>());
        }
        Custom {
            target: OPTIMISM_UNISWAP_V4_ADAPTER.into(),
            value: eth::Ether(U256::ZERO),
            call_data: data.into(),
            allowances: vec![
                eth::Allowance {
                    token: sell.into(),
                    spender: OPTIMISM_UNISWAP_V4_ADAPTER,
                    amount: amount_in,
                }
                .into(),
            ],
            inputs: vec![eth::Asset {
                token: sell.into(),
                amount: eth::TokenAmount(amount_in),
            }],
            outputs: vec![eth::Asset {
                token: buy.into(),
                amount: eth::TokenAmount(min_out),
            }],
            internalize: false,
        }
    }

    fn required(sell: Address, buy: Address, max_input: u64, min_output: u64) -> RequiredAmounts {
        RequiredAmounts {
            sell_token: sell,
            buy_token: buy,
            max_input: U256::from(max_input),
            min_output: U256::from(min_output),
            arc_v4_input: None,
        }
    }

    fn direct_custom(
        target: Address,
        sell: Address,
        buy: Address,
        amount: u64,
        output: u64,
        data: Vec<u8>,
    ) -> Custom {
        Custom {
            target: target.into(),
            value: eth::Ether(U256::ZERO),
            call_data: data.into(),
            allowances: vec![
                eth::Allowance {
                    token: sell.into(),
                    spender: target,
                    amount: U256::from(amount),
                }
                .into(),
            ],
            inputs: vec![eth::Asset {
                token: sell.into(),
                amount: eth::TokenAmount(U256::from(amount)),
            }],
            outputs: vec![eth::Asset {
                token: buy.into(),
                amount: eth::TokenAmount(U256::from(output)),
            }],
            internalize: false,
        }
    }

    #[test]
    fn hyperevm_limits_routes_to_the_exact_fulfillment() {
        use hyperevm::{FIRST, SECOND, SETTLEMENT, USDT0, WRAPPED};
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        for venue in FIRST.iter().chain(SECOND) {
            let Some(target) = venue.router() else {
                continue;
            };
            assert!(is_protected_target(target, 999));
            assert_eq!(
                is_protected_target(target, 10),
                PROTECTED_TARGETS.contains(&target)
            );
            assert!(validate_target(target, 999).is_err());
            for (sell, buy) in [(WRAPPED, USDT0), (USDT0, WRAPPED)] {
                let amounts = Some(required(sell, buy, 1000, 990));
                let make = |deadline| {
                    direct_custom(
                        target,
                        sell,
                        buy,
                        1000,
                        990,
                        venue
                            .calldata(sell, buy, U256::from(1000), U256::from(990), deadline)
                            .unwrap(),
                    )
                };
                let validate =
                    |c: &Custom| validate_with_settlement(c, 999, amounts, Some(SETTLEMENT));
                let normal = make(now + 90);
                assert_eq!(validate(&normal), Ok(()));
                assert!(validate_with_settlement(&normal, 999, None, Some(SETTLEMENT)).is_err());
                assert!(validate_with_settlement(&normal, 999, amounts, None).is_err());
                assert!(validate_with_settlement(&normal, 10, amounts, Some(SETTLEMENT)).is_err());
                assert!(
                    validate_with_settlement(
                        &normal,
                        999,
                        Some(required(sell, buy, 1000, 991)),
                        Some(SETTLEMENT)
                    )
                    .is_err()
                );
                if venue.deadline_word().is_some() {
                    assert!(validate(&make(now - 1)).is_err());
                    assert!(validate(&make(now + 3600)).is_err());
                }
                let mut bad = make(now + 90);
                bad.allowances.clear();
                assert!(validate(&bad).is_err());
                bad = make(now + 90);
                bad.value = eth::Ether(U256::from(1));
                assert!(validate(&bad).is_err());
                bad = make(now + 90);
                let mut data = bad.call_data.to_vec();
                for i in [0, 4, 36, 68, 100, data.len() - 1] {
                    data[i] ^= 1;
                    bad.call_data = data.clone().into();
                    assert!(validate(&bad).is_err());
                    data[i] ^= 1;
                }
            }
        }
    }

    #[test]
    fn arc_router_guards_reject_mutations_and_raw_calls() {
        use shared::arc_routes::*;
        let settlement = Address::repeat_byte(0x42);
        for (sell, buy) in [(USDC, EURC), (EURC, USDC)] {
            let aero = direct_custom(
                AERO_ROUTER,
                sell,
                buy,
                1000,
                990,
                aero_calldata(sell, buy, U256::from(1000), U256::from(990), settlement).unwrap(),
            );
            let mut swap = direct_custom(
                V4_ROUTER,
                sell,
                buy,
                1000,
                990,
                v4_calldata(sell, buy, (100, 1), U256::from(1000), U256::from(990)).unwrap(),
            );
            swap.inputs.clear();
            swap.allowances.clear();
            let mut funding =
                direct_custom(sell, sell, buy, 1000, 990, v4_funding(U256::from(1000)));
            funding.outputs.clear();
            funding.allowances.clear();
            for custom in [aero, funding, swap] {
                let mut required = required(sell, buy, 1000, 990);
                required.arc_v4_input =
                    (Address::from(custom.target) != AERO_ROUTER).then_some(U256::from(1000));
                let amounts = Some(required);
                let validate =
                    |c: &Custom| validate_with_settlement(c, 5042, amounts, Some(settlement));
                assert_eq!(validate(&custom), Ok(()));
                // Partial LIMIT fills can leave their surplus fee in Settlement:
                // both v4 calls bind the routed input, not the larger total debit.
                let with_fee = RequiredAmounts {
                    max_input: U256::from(1010),
                    ..required
                };
                assert_eq!(
                    validate_with_settlement(&custom, 5042, Some(with_fee), Some(settlement)),
                    Ok(())
                );
                assert!(validate_with_settlement(&custom, 1, amounts, Some(settlement)).is_err());
                assert!(validate_with_settlement(&custom, 5042, None, Some(settlement)).is_err());
                assert!(validate_target(Address::from(custom.target), 5042).is_err());
                for index in 0..custom.call_data.len() {
                    let mut poisoned = custom.clone();
                    let mut data = poisoned.call_data.to_vec();
                    data[index] ^= 1;
                    poisoned.call_data = data.into();
                    assert!(
                        validate(&poisoned).is_err(),
                        "accepted byte mutation at {index}"
                    );
                }
                let mut poisoned = custom.clone();
                poisoned.value = eth::Ether(U256::from(1));
                assert!(validate(&poisoned).is_err());
                poisoned = custom.clone();
                poisoned.internalize = true;
                assert!(validate(&poisoned).is_err());
                required.max_input = U256::from(999);
                required.min_output = U256::from(991);
                assert!(
                    validate_with_settlement(&custom, 5042, Some(required), Some(settlement))
                        .is_err()
                );
            }
        }
    }

    #[test]
    fn sushi_binds_nested_route_and_spend_to_order() {
        let sell = arc_routes::USDC;
        let buy = arc_routes::EURC;
        let settlement = Address::repeat_byte(7);
        let data = arc_sushi::calldata(
            sell,
            buy,
            10000,
            U256::from(1000),
            U256::from(900),
            settlement,
        )
        .unwrap();
        let custom = direct_custom(arc_sushi::ROUTER, sell, buy, 1000, 900, data);
        let amounts = Some(required(sell, buy, 1000, 900));
        assert_eq!(
            validate_with_settlement(&custom, 5042, amounts, Some(settlement)),
            Ok(())
        );
        assert!(validate_target(arc_sushi::ROUTER, 5042).is_err());
        assert!(validate_with_settlement(&custom, 1, amounts, Some(settlement)).is_err());
        assert!(validate_with_settlement(&custom, 5042, amounts, None).is_err());
        assert!(
            validate_with_settlement(
                &custom,
                5042,
                Some(required(sell, buy, 999, 900)),
                Some(settlement)
            )
            .is_err()
        );
        assert!(
            validate_with_settlement(
                &custom,
                5042,
                Some(required(sell, buy, 1000, 901)),
                Some(settlement)
            )
            .is_err()
        );
        let mut bad = custom.clone();
        bad.internalize = true;
        assert!(validate_with_settlement(&bad, 5042, amounts, Some(settlement)).is_err());
        let mut bad = custom.clone();
        bad.value.0 = U256::from(1);
        assert!(validate_with_settlement(&bad, 5042, amounts, Some(settlement)).is_err());
        let mut bad = custom.clone();
        bad.allowances.clear();
        assert!(validate_with_settlement(&bad, 5042, amounts, Some(settlement)).is_err());
    }

    #[test]
    fn direct_v3_guards_bind_calldata_to_fulfillment() {
        for (chain, target, settlement, cl, legacy) in [
            (
                5042,
                ARC_ARCHERY_ROUTER,
                Address::repeat_byte(0x42),
                true,
                false,
            ),
            (
                4663,
                ROBINHOOD_PANCAKESWAP_V3_ROUTER,
                ROBINHOOD_SETTLEMENT,
                false,
                false,
            ),
            (
                4663,
                ROBINHOOD_RAMSES_V3_ROUTER,
                ROBINHOOD_SETTLEMENT,
                true,
                false,
            ),
            (
                10,
                OPTIMISM_SLIPSTREAM_ROUTER,
                OPTIMISM_SETTLEMENT,
                true,
                false,
            ),
            (
                5042,
                ARC_UNISWAP_V3_ROUTER,
                Address::repeat_byte(0x42),
                false,
                false,
            ),
            (
                5042,
                ARC_SYNTHRA_ROUTER,
                Address::repeat_byte(0x42),
                false,
                false,
            ),
            (
                5042,
                ARC_ACHSWAP_ROUTER,
                Address::repeat_byte(0x42),
                false,
                true,
            ),
        ] {
            let sell = Address::repeat_byte(1);
            let buy = Address::repeat_byte(2);
            let mut data = if cl {
                vec![0xa0, 0x26, 0x38, 0x3e]
            } else if legacy {
                vec![0x41, 0x4b, 0xf3, 0x89]
            } else {
                vec![0x04, 0xe4, 0x5a, 0xaf]
            };
            let mut words = vec![
                U256::from_be_slice(sell.as_slice()),
                U256::from_be_slice(buy.as_slice()),
                U256::from(10),
                U256::from_be_slice(settlement.as_slice()),
            ];
            if cl || legacy {
                words.push(U256::MAX);
            }
            words.extend([U256::from(1000), U256::from(990), U256::ZERO]);
            for w in words {
                data.extend_from_slice(&w.to_be_bytes::<32>());
            }
            let custom = direct_custom(target, sell, buy, 1000, 990, data);
            let amounts = Some(required(sell, buy, 1000, 990));
            assert_eq!(
                validate_with_settlement(&custom, chain, amounts, Some(settlement)),
                Ok(())
            );
            assert!(validate_with_settlement(&custom, chain, None, Some(settlement)).is_err());
            if chain == 5042 {
                assert!(validate_with_required_output(&custom, chain, amounts).is_err());
                assert!(
                    validate_with_settlement(&custom, chain, amounts, Some(Address::ZERO)).is_err()
                );
                assert!(
                    validate_with_settlement(
                        &custom,
                        chain,
                        amounts,
                        Some(Address::repeat_byte(8))
                    )
                    .is_err()
                );
            }
            assert!(
                validate_target(target, chain).is_err(),
                "no raw pre/post bypass"
            );
            for index in [0, 4, 4 + 32 * 3 + 31, custom.call_data.len() - 1] {
                let mut poisoned = custom.clone();
                let mut bytes = poisoned.call_data.to_vec();
                bytes[index] ^= 1;
                poisoned.call_data = bytes.into();
                assert!(
                    validate_with_settlement(&poisoned, chain, amounts, Some(settlement)).is_err()
                );
            }
            let mut poisoned = custom.clone();
            poisoned.internalize = true;
            assert!(validate_with_settlement(&poisoned, chain, amounts, Some(settlement)).is_err());
            assert!(
                validate_with_settlement(
                    &custom,
                    chain,
                    Some(required(sell, buy, 999, 990)),
                    Some(settlement)
                )
                .is_err()
            );
            assert!(
                validate_with_settlement(
                    &custom,
                    chain,
                    Some(required(sell, buy, 1000, 991)),
                    Some(settlement)
                )
                .is_err()
            );
        }
    }

    #[test]
    fn metric_router_accepts_canonical_two_pool_route() {
        const NOW: u64 = 1_800_000_000;
        let (nvda, meta) = (metric::POOLS[3].1, metric::POOLS[2].1);
        let data = metric::calldata_via(
            &[nvda, ROBINHOOD_USDG, meta],
            &[metric::POOLS[3].0, metric::POOLS[2].0],
            U256::from(1000),
            U256::from(990),
            ROBINHOOD_SETTLEMENT,
            NOW + metric::DEADLINE_SECS,
        )
        .unwrap();
        let custom = direct_custom(metric::ROUTER, nvda, meta, 1000, 990, data);
        let check = |r: Option<RequiredAmounts>| validate_metric_swap(&custom, r, NOW);
        assert_eq!(check(Some(required(nvda, meta, 1000, 990))), Ok(()));
        assert!(check(Some(required(meta, nvda, 1000, 990))).is_err());
        assert!(check(Some(required(nvda, ROBINHOOD_USDG, 1000, 990))).is_err());
        assert!(check(Some(required(nvda, meta, 999, 990))).is_err());
        assert!(check(Some(required(nvda, meta, 1000, 991))).is_err());
    }

    #[test]
    fn metric_router_binds_pinned_pool_recipient_and_fulfillment() {
        use alloy::sol_types::SolCall;
        const NOW: u64 = 1_800_000_000;
        let deadline = NOW + metric::DEADLINE_SECS;
        let check = |c: &Custom, r: Option<RequiredAmounts>| validate_metric_swap(c, r, NOW);
        assert!(PROTECTED_TARGETS.contains(&metric::ROUTER));
        assert!(
            validate_target(metric::ROUTER, 4663).is_err(),
            "no raw pre/post"
        );
        for (sell, buy) in [
            (ROBINHOOD_WETH, ROBINHOOD_USDG),
            (ROBINHOOD_USDG, ROBINHOOD_WETH),
        ] {
            let data = metric::calldata(
                sell,
                buy,
                U256::from(1000),
                U256::from(990),
                ROBINHOOD_SETTLEMENT,
                deadline,
            )
            .unwrap();
            let custom = direct_custom(metric::ROUTER, sell, buy, 1000, 990, data.clone());
            let amounts = Some(required(sell, buy, 1000, 990));
            assert_eq!(check(&custom, amounts), Ok(()));
            // Partial LIMIT fills may leave their surplus fee in Settlement.
            assert_eq!(check(&custom, Some(required(sell, buy, 1010, 980))), Ok(()));
            assert!(check(&custom, None).is_err());
            assert!(check(&custom, Some(required(sell, buy, 999, 990))).is_err());
            assert!(check(&custom, Some(required(sell, buy, 1000, 991))).is_err());
            assert!(check(&custom, Some(required(buy, sell, 1000, 990))).is_err());
            let spcx = metric::POOLS[1].1;
            assert!(check(&custom, Some(required(sell, spcx, 1000, 990))).is_err());
            for chain in [1, 10, 130, 5042] {
                assert!(
                    validate_with_settlement(&custom, chain, amounts, Some(ROBINHOOD_SETTLEMENT))
                        .is_err()
                );
            }

            // Calldata: only sub-window deadline drift survives a bit flip;
            // flipped amounts no longer match the declared input/output.
            for index in (0..data.len()).filter(|i| !(290..292).contains(i)) {
                let mut bad = data.clone();
                bad[index] ^= 1;
                let poisoned = Custom {
                    call_data: bad.into(),
                    ..custom.clone()
                };
                assert!(check(&poisoned, amounts).is_err(), "byte {index}");
            }
            let with_data = |data: Vec<u8>| {
                check(
                    &Custom {
                        call_data: data.into(),
                        ..custom.clone()
                    },
                    amounts,
                )
            };
            let with_params = |f: &dyn Fn(&mut metric::ExactInputSingleParams)| {
                let mut call = metric::exactInputSingleCall::abi_decode(&data).unwrap();
                f(&mut call.params);
                with_data(call.abi_encode())
            };
            let attacker = ATTACKER;
            assert!(with_params(&|p| p.recipient = attacker).is_err());
            assert!(
                with_params(&|p| p.tokenOut = attacker).is_err(),
                "router ignores tokenOut"
            );
            assert!(with_params(&|p| p.tokenIn = buy).is_err());
            assert!(with_params(&|p| p.zeroForOne = !p.zeroForOne).is_err());
            assert!(with_params(&|p| p.pool = metric::POOLS[3].0).is_err());
            assert!(with_params(&|p| p.priceLimitX64 = 1).is_err());
            assert!(with_params(&|p| p.extensionData = vec![0].into()).is_err());
            assert!(
                with_params(&|p| p.amountIn = 1001).is_err(),
                "inflated input"
            );
            assert!(with_params(&|p| p.amountOutMinimum = 989).is_err());
            assert!(with_params(&|p| p.amountOutMinimum = 991).is_err());
            for bad in [0, NOW, NOW + metric::MAX_DEADLINE_SECS + 1] {
                assert!(with_params(&|p| p.deadline = U256::from(bad)).is_err());
            }
            assert!(
                with_params(&|p| p.deadline = U256::MAX).is_err(),
                "finite deadline"
            );
            let edge = NOW + metric::MAX_DEADLINE_SECS;
            assert_eq!(with_params(&|p| p.deadline = U256::from(edge)), Ok(()));
            let mut trailing = data.clone();
            trailing.extend([0; 32]);
            assert!(with_data(trailing).is_err());
            assert!(with_data(data[..data.len() - 32].to_vec()).is_err());
            // Payment helpers and alternate entrypoints on the same router.
            let word = |a: Address| a.into_word().to_vec();
            let mut sweep = vec![0xdf, 0x2a, 0xb5, 0xbb];
            sweep.extend(word(buy));
            sweep.extend(U256::from(990).to_be_bytes::<32>());
            sweep.extend(word(attacker));
            let mut unwrap = vec![0x49, 0x40, 0x4b, 0x7c];
            unwrap.extend(U256::from(990).to_be_bytes::<32>());
            unwrap.extend(word(attacker));
            let mut multicall = vec![0xac, 0x96, 0x50, 0xd8];
            multicall.extend(data[4..].iter().copied());
            for helper in [sweep, unwrap, vec![0x12, 0x21, 0x0e, 0x8a], multicall] {
                assert!(with_data(helper).is_err());
            }

            // Declared interaction: value, internalize, assets and approvals.
            let mutate = |f: &dyn Fn(&mut Custom)| {
                let mut c = custom.clone();
                f(&mut c);
                check(&c, amounts)
            };
            assert!(mutate(&|c| c.value = eth::Ether(U256::from(1))).is_err());
            assert!(mutate(&|c| c.internalize = true).is_err());
            assert!(mutate(&|c| c.allowances[0].0.amount = U256::from(1001)).is_err());
            assert!(mutate(&|c| c.allowances[0].0.amount = U256::MAX).is_err());
            assert!(mutate(&|c| c.allowances[0].0.spender = attacker).is_err());
            assert!(mutate(&|c| c.allowances[0].0.token = buy.into()).is_err());
            assert!(mutate(&|c| c.allowances.push(c.allowances[0].clone())).is_err());
            assert!(mutate(&|c| c.allowances.clear()).is_err());
            assert!(mutate(&|c| c.inputs[0].amount = eth::TokenAmount(U256::from(999))).is_err());
            assert!(mutate(&|c| c.inputs[0].token = buy.into()).is_err());
            assert!(mutate(&|c| c.inputs.push(c.inputs[0].clone())).is_err());
            assert!(
                mutate(&|c| c.outputs[0].amount = eth::TokenAmount(U256::from(991))).is_err(),
                "inflated output"
            );
            assert!(mutate(&|c| c.outputs[0].token = attacker.into()).is_err());
            assert!(mutate(&|c| c.outputs.clear()).is_err());
        }
        // The dispatcher applies the live clock to the same grammar.
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let data = metric::calldata(
            ROBINHOOD_WETH,
            ROBINHOOD_USDG,
            U256::from(1000),
            U256::from(990),
            ROBINHOOD_SETTLEMENT,
            now + metric::DEADLINE_SECS,
        )
        .unwrap();
        let custom = direct_custom(
            metric::ROUTER,
            ROBINHOOD_WETH,
            ROBINHOOD_USDG,
            1000,
            990,
            data,
        );
        let amounts = Some(required(ROBINHOOD_WETH, ROBINHOOD_USDG, 1000, 990));
        assert_eq!(
            validate_with_settlement(&custom, 4663, amounts, Some(ROBINHOOD_SETTLEMENT)),
            Ok(())
        );
        assert!(
            validate(&custom, 4663).is_err(),
            "requires fulfillment amounts"
        );
    }

    #[test]
    fn velodrome_guards_handle_both_route_abis() {
        for (chain, router, factory, settlement, leaf) in [
            (
                10,
                OPTIMISM_VELODROME_ROUTER,
                OPTIMISM_VELODROME_FACTORY,
                OPTIMISM_SETTLEMENT,
                false,
            ),
            (
                130,
                UNICHAIN_VELODROME_ROUTER,
                UNICHAIN_VELODROME_FACTORY,
                UNICHAIN_SETTLEMENT,
                true,
            ),
        ] {
            let sell = Address::repeat_byte(1);
            let buy = Address::repeat_byte(2);
            let mut data = if leaf {
                LEAF_SWAP_EXACT_TOKENS_SELECTOR.to_vec()
            } else {
                UP33_SWAP_EXACT_TOKENS_SELECTOR.to_vec()
            };
            let mut words = vec![
                U256::from(1000),
                U256::from(990),
                U256::from(160),
                U256::from_be_slice(settlement.as_slice()),
                U256::MAX,
                U256::from(1),
                U256::from_be_slice(sell.as_slice()),
                U256::from_be_slice(buy.as_slice()),
                U256::ZERO,
            ];
            if !leaf {
                words.push(U256::from_be_slice(factory.as_slice()));
            }
            for w in words {
                data.extend_from_slice(&w.to_be_bytes::<32>());
            }
            let custom = direct_custom(router, sell, buy, 1000, 990, data);
            let amounts = Some(required(sell, buy, 1000, 990));
            assert_eq!(
                validate_with_required_output(&custom, chain, amounts),
                Ok(())
            );
            assert!(validate_target(router, chain).is_err());
            for (index, value) in [(0, 0u8), (4 + 32 * 3 + 31, 0), (4 + 32 * 8 + 31, 2)] {
                let mut poisoned = custom.clone();
                let mut bytes = poisoned.call_data.to_vec();
                bytes[index] = value;
                poisoned.call_data = bytes.into();
                assert!(validate_with_required_output(&poisoned, chain, amounts).is_err());
            }
        }
    }

    #[test]
    fn retired_v4_adapters_are_not_allowed() {
        for (chain, old) in [
            (10, address!("d882da9CB91EB458337413E5846824CDCADB2Ddc")),
            (130, address!("4C41eC6850300d2D6Ba65d602fd31eC07F255b2C")),
            (4663, address!("8573C5Fcf5BD890f4EDD4a41e783Eac552B307ae")),
            (4663, address!("a0C33928831cB4518b8c4A7BE6c0f98BA8A22de5")),
        ] {
            assert!(validate_target(old, chain).is_err());
        }
    }

    #[test]
    fn new_v4_adapters_are_pair_and_chain_scoped() {
        for (chain, target, sell, buy) in [
            (
                10,
                OPTIMISM_UNISWAP_V4_ADAPTER,
                OPTIMISM_WETH,
                OPTIMISM_USDC,
            ),
            (
                4663,
                ROBINHOOD_UNISWAP_V4_ADAPTER,
                ROBINHOOD_WETH,
                ROBINHOOD_USDG,
            ),
            (
                130,
                UNICHAIN_UNISWAP_V4_ADAPTER,
                OPTIMISM_WETH,
                UNICHAIN_USDC,
            ),
            (
                4663,
                ROBINHOOD_FABLES_ADAPTER,
                ROBINHOOD_WETH,
                ROBINHOOD_USDG,
            ),
        ] {
            for (sell, buy) in [(sell, buy), (buy, sell)] {
                let mut data = UNISWAP_V4_SWAP_EXACT_INPUT_SELECTOR.to_vec();
                for w in [
                    U256::from_be_slice(sell.as_slice()),
                    U256::from(1000),
                    U256::from(990),
                ] {
                    data.extend_from_slice(&w.to_be_bytes::<32>());
                }
                let custom = direct_custom(target, sell, buy, 1000, 990, data);
                assert_eq!(
                    validate_with_required_output(
                        &custom,
                        chain,
                        Some(required(sell, buy, 1000, 990))
                    ),
                    Ok(())
                );
                assert!(
                    validate_with_required_output(
                        &custom,
                        chain,
                        Some(required(sell, Address::ZERO, 1000, 990))
                    )
                    .is_err()
                );
                assert!(
                    validate_with_required_output(&custom, 1, Some(required(sell, buy, 1000, 990)))
                        .is_err()
                );
                assert!(validate_target(target, chain).is_err());
                for context in [
                    None,
                    Some(required(sell, buy, 999, 990)),
                    Some(required(sell, buy, 1000, 991)),
                ] {
                    assert!(validate_with_required_output(&custom, chain, context).is_err());
                }
                let context = Some(required(sell, buy, 1000, 990));
                for field in 0..5 {
                    let mut poisoned = custom.clone();
                    match field {
                        0 => poisoned.allowances[0].0.spender = ATTACKER,
                        1 => poisoned.allowances[0].0.amount = U256::from(1001),
                        2 => poisoned.outputs[0].token = ATTACKER.into(),
                        3 => poisoned.internalize = true,
                        _ => poisoned.call_data = vec![0; 100].into(),
                    }
                    assert!(validate_with_required_output(&poisoned, chain, context).is_err());
                }
            }
        }
    }

    #[test]
    fn up33_swap_is_solidly_path_and_factory_scoped() {
        let sell = address!("020bfC650A365f8BB26819deAAbF3E21291018b4");
        let buy = address!("5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
        let mut data = Vec::new();
        data.extend_from_slice(&UP33_SWAP_EXACT_TOKENS_SELECTOR);
        for word in [
            U256::from(1_000),
            U256::from(990),
            U256::from(160),
            U256::from_be_slice(ROBINHOOD_SETTLEMENT.as_slice()),
            U256::MAX,
            U256::from(1),
            U256::from_be_slice(sell.as_slice()),
            U256::from_be_slice(buy.as_slice()),
            U256::ZERO,
            U256::from_be_slice(ROBINHOOD_UP33_FACTORY.as_slice()),
        ] {
            data.extend_from_slice(&word.to_be_bytes::<32>());
        }
        let custom = direct_custom(ROBINHOOD_UP33_ROUTER, sell, buy, 1_000, 990, data);
        assert_eq!(
            validate_with_required_output(&custom, 4663, Some(required(sell, buy, 1_000, 990))),
            Ok(())
        );
        let mut poisoned = custom.clone();
        let mut bytes = poisoned.call_data.to_vec();
        bytes[4 + 32 * 9 + 31] ^= 1;
        poisoned.call_data = bytes.into();
        assert!(matches!(
            validate_with_required_output(&poisoned, 4663, Some(required(sell, buy, 1_000, 990))),
            Err(Error::CallDataNotAllowed { .. })
        ));
    }

    #[test]
    fn ekubo_route_is_core_grammar_and_fulfillment_scoped() {
        let sell = address!("020bfC650A365f8BB26819deAAbF3E21291018b4");
        let buy = address!("5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
        let mut data = vec![1, 0];
        data.extend_from_slice(sell.as_slice());
        data.extend_from_slice(buy.as_slice());
        data.extend_from_slice(&990i128.to_be_bytes());
        data.extend_from_slice(ROBINHOOD_SETTLEMENT.as_slice());
        data.extend_from_slice(&1_000i128.to_be_bytes());
        data.push(0);
        data.push(0);
        data.extend_from_slice(sell.as_slice());
        data.extend_from_slice(buy.as_slice());
        let mut config_and_limits = [0u8; 32 + 12 + 4];
        // Ordinary core pools legitimately have non-zero fee/tick metadata
        // in the final 12 bytes of PoolConfig.
        config_and_limits[20..32].fill(1);
        data.extend_from_slice(&config_and_limits);
        let custom = direct_custom(ROBINHOOD_EKUBO_ROUTER, sell, buy, 1_000, 990, data);
        assert_eq!(
            validate_with_required_output(&custom, 4663, Some(required(sell, buy, 1_000, 990))),
            Ok(())
        );
        let mut ve33 = custom.clone();
        let mut bytes = ve33.call_data.to_vec();
        bytes[95] = 1;
        bytes.splice(96..96, ROBINHOOD_EKUBO_VE33.as_slice().iter().copied());
        bytes[156..176].copy_from_slice(ROBINHOOD_EKUBO_VE33.as_slice());
        ve33.call_data = bytes.into();
        assert_eq!(
            validate_with_required_output(&ve33, 4663, Some(required(sell, buy, 1_000, 990))),
            Ok(())
        );

        let mut extended = custom.clone();
        let mut bytes = extended.call_data.to_vec();
        bytes[136] = 1;
        extended.call_data = bytes.into();
        assert!(matches!(
            validate_with_required_output(&extended, 4663, Some(required(sell, buy, 1_000, 990))),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut forwarded = custom.clone();
        let mut bytes = forwarded.call_data.to_vec();
        bytes[95] = 2;
        forwarded.call_data = bytes.into();
        assert!(matches!(
            validate_with_required_output(&forwarded, 4663, Some(required(sell, buy, 1_000, 990))),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut controlled = custom;
        let mut bytes = controlled.call_data.to_vec();
        *bytes.last_mut().unwrap() = 1;
        controlled.call_data = bytes.into();
        assert!(matches!(
            validate_with_required_output(&controlled, 4663, Some(required(sell, buy, 1_000, 990))),
            Err(Error::CallDataNotAllowed { .. })
        ));
    }

    #[test]
    fn fx_redeem_is_selector_and_receiver_scoped() {
        let usdc = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
        assert_eq!(
            validate_with_required_output(
                &make_fx_redeem(ETHEREUM_SETTLEMENT),
                1,
                Some(required(ETHEREUM_FXUSD, usdc, 1_000, 990)),
            ),
            Ok(())
        );

        let mut transfer = make_fx_redeem(ETHEREUM_SETTLEMENT);
        let mut transfer_data = transfer.call_data.to_vec();
        transfer_data[..4].copy_from_slice(&[0xa9, 0x05, 0x9c, 0xbb]);
        transfer.call_data = transfer_data.into();
        assert!(matches!(
            validate_with_required_output(
                &transfer,
                1,
                Some(required(ETHEREUM_FXUSD, usdc, 1_000, 990)),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let attacker_receiver = make_fx_redeem(ATTACKER);
        assert!(matches!(
            validate_with_required_output(
                &attacker_receiver,
                1,
                Some(required(ETHEREUM_FXUSD, usdc, 1_000, 990)),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));

        assert!(matches!(
            validate_with_required_output(
                &make_fx_redeem(ETHEREUM_SETTLEMENT),
                1,
                Some(required(ETHEREUM_FXUSD, usdc, 1_000, 991)),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));

        // A protocol floor stricter than the credited fulfillment output is
        // safe and occurs on fee-bearing full-fill LIMIT orders.
        assert_eq!(
            validate_with_required_output(
                &make_fx_redeem(ETHEREUM_SETTLEMENT),
                1,
                Some(required(ETHEREUM_FXUSD, usdc, 1_000, 981)),
            ),
            Ok(())
        );

        // On a positive-fee partial LIMIT fill the fee can remain in
        // Settlement, so routed amountIn is below executed + fee. The upper
        // bound is the security invariant: redemption may not consume more
        // fxUSD than the fulfillment contributes.
        assert_eq!(
            validate_with_required_output(
                &make_fx_redeem(ETHEREUM_SETTLEMENT),
                1,
                Some(required(ETHEREUM_FXUSD, usdc, 1_010, 981)),
            ),
            Ok(())
        );

        assert!(matches!(
            validate_with_required_output(
                &make_fx_redeem(ETHEREUM_SETTLEMENT),
                1,
                Some(required(ETHEREUM_FXUSD, usdc, 999, 981)),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));

        assert!(matches!(
            validate_with_required_output(
                &make_fx_redeem(ETHEREUM_SETTLEMENT),
                1,
                Some(required(ETHEREUM_FXUSD, ATTACKER, 1_000, 981)),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));
    }

    #[test]
    fn target_allowlisted_op() {
        let c = make_custom(KYBER, vec![(KYBER, U256::from(1000u64))]);
        assert_eq!(validate(&c, 10), Ok(()));
    }

    #[test]
    fn pons_router_and_spender_allowlisted_only_on_robinhood() {
        let c = make_custom(PONS_ROUTER, vec![(PONS_ROUTER, U256::from(1000u64))]);
        assert_eq!(validate(&c, 4663), Ok(()));
        assert!(matches!(
            validate(&c, 10),
            Err(Error::TargetNotAllowed { .. })
        ));
    }

    #[test]
    fn excluded_ethereum_curve_pool_is_rejected() {
        let pool = address!("5018BE882DccE5E3F2f3B0913AE2096B9b3fB61f");
        let sell = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
        let buy = ETHEREUM_FXUSD;
        let mut data = vec![0x3d, 0xf0, 0x21, 0x24];
        for word in [0u64, 1, 1000, 990] {
            data.extend_from_slice(&U256::from(word).to_be_bytes::<32>());
        }
        let custom = direct_custom(pool, sell, buy, 1000, 990, data);
        assert!(
            validate_with_required_output(&custom, 1, Some(required(sell, buy, 1000, 990)))
                .is_err()
        );
    }

    #[test]
    fn curve_pool_target_and_spender_are_allowlisted_only_on_optimism() {
        let c = make_curve_exchange(0, 1);
        assert_eq!(
            validate_with_required_output(
                &c,
                10,
                Some(required(
                    OPTIMISM_CURVE_3POOL_COINS[0],
                    OPTIMISM_CURVE_3POOL_COINS[1],
                    1_000,
                    990,
                )),
            ),
            Ok(())
        );
        assert!(matches!(
            validate(&c, 130),
            Err(Error::TargetNotAllowed { .. })
        ));
        assert!(matches!(
            validate_target(OPTIMISM_CURVE_3POOL, 10),
            Err(Error::TargetNotAllowed { .. })
        ));
    }

    #[test]
    fn curve_exchange_rejects_mismatched_indices_and_assets() {
        let context = Some(required(
            OPTIMISM_CURVE_3POOL_COINS[0],
            OPTIMISM_CURVE_3POOL_COINS[1],
            1_000,
            990,
        ));
        let mut wrong_output = make_curve_exchange(0, 1);
        wrong_output.outputs[0].token = ATTACKER.into();
        assert!(matches!(
            validate_with_required_output(&wrong_output, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut wrong_selector = make_curve_exchange(0, 1);
        let mut data = wrong_selector.call_data.to_vec();
        data[..4].copy_from_slice(&[0xa9, 0x05, 0x9c, 0xbb]);
        wrong_selector.call_data = data.into();
        assert!(matches!(
            validate_with_required_output(&wrong_selector, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut wrong_spender = make_curve_exchange(0, 1);
        wrong_spender.allowances[0].0.spender = ATTACKER;
        assert!(matches!(
            validate_with_required_output(&wrong_spender, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut internalized = make_curve_exchange(0, 1);
        internalized.internalize = true;
        assert!(matches!(
            validate_with_required_output(&internalized, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        assert!(matches!(
            validate_with_required_output(
                &make_curve_exchange(0, 1),
                10,
                Some(required(
                    OPTIMISM_CURVE_3POOL_COINS[2],
                    OPTIMISM_CURVE_3POOL_COINS[1],
                    1_000,
                    990,
                )),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));

        assert!(matches!(
            validate_with_required_output(
                &make_curve_exchange(0, 1),
                10,
                Some(required(
                    OPTIMISM_CURVE_3POOL_COINS[0],
                    OPTIMISM_CURVE_3POOL_COINS[1],
                    999,
                    990,
                )),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));

        assert!(matches!(
            validate_with_required_output(
                &make_curve_exchange(0, 1),
                10,
                Some(required(
                    OPTIMISM_CURVE_3POOL_COINS[0],
                    OPTIMISM_CURVE_3POOL_COINS[1],
                    1_000,
                    991,
                )),
            ),
            Err(Error::CallDataNotAllowed { .. })
        ));
    }

    #[test]
    fn elfomo_swap_binds_tokens_recipient_amounts_and_approvals() {
        assert!(PROTECTED_TARGETS.contains(&ROBINHOOD_ELFOMO));
        assert!(validate_target(ROBINHOOD_ELFOMO, 4663).is_err());
        for (sell, buy) in [
            (ROBINHOOD_WETH, ROBINHOOD_USDG),
            (ROBINHOOD_USDG, ROBINHOOD_WETH),
        ] {
            // Independently encoded official ABI: swap(address,address,int256,uint256,address,uint256).
            let mut data = vec![0x59, 0x8e, 0xdc, 0xad];
            for word in [
                U256::from_be_slice(sell.as_slice()),
                U256::from_be_slice(buy.as_slice()),
                U256::from(1000),
                U256::from(990),
                U256::from_be_slice(ROBINHOOD_SETTLEMENT.as_slice()),
                U256::ZERO,
            ] {
                data.extend_from_slice(&word.to_be_bytes::<32>());
            }
            let custom = direct_custom(ROBINHOOD_ELFOMO, sell, buy, 1000, 990, data.clone());
            let required = Some(required(sell, buy, 1000, 990));
            assert_eq!(
                validate_with_required_output(&custom, 4663, required),
                Ok(())
            );
            assert!(validate_with_required_output(&custom, 4663, None).is_err());
            for chain in [1, 10, 130, 5042] {
                assert!(validate_with_required_output(&custom, chain, required).is_err());
            }
            for i in 0..data.len() {
                let mut bad = data.clone();
                bad[i] ^= 1;
                assert!(
                    validate_with_required_output(
                        &Custom {
                            call_data: bad.into(),
                            ..custom.clone()
                        },
                        4663,
                        required
                    )
                    .is_err(),
                    "byte {i}"
                );
            }
            let mut trailing = data.clone();
            trailing.push(0);
            assert!(
                validate_with_required_output(
                    &Custom {
                        call_data: trailing.into(),
                        ..custom.clone()
                    },
                    4663,
                    required
                )
                .is_err()
            );
            for mutate in [
                |c: &mut Custom| c.internalize = true,
                |c: &mut Custom| c.value = eth::Ether(U256::from(1)),
                |c: &mut Custom| c.allowances[0].0.amount = U256::MAX,
                |c: &mut Custom| c.allowances[0].0.spender = ATTACKER,
                |c: &mut Custom| c.outputs[0].amount = eth::TokenAmount(U256::from(991)),
                |c: &mut Custom| c.inputs[0].token = ATTACKER.into(),
            ] {
                let mut bad = custom.clone();
                mutate(&mut bad);
                assert!(validate_with_required_output(&bad, 4663, required).is_err());
            }
        }
    }

    #[test]
    fn woofi_swap_is_selector_recipient_and_fulfillment_scoped() {
        let sell = address!("4200000000000000000000000000000000000006");
        let buy = address!("0b2C639c533813f4Aa9D7837CAf62653d097Ff85");
        let context = Some(required(sell, buy, 1_000, 990));
        let valid = make_woofi_swap(sell, buy);
        assert_eq!(validate_with_required_output(&valid, 10, context), Ok(()));
        assert!(matches!(
            validate_target(OPTIMISM_WOOFI_ROUTER, 10),
            Err(Error::TargetNotAllowed { .. })
        ));

        let mut external_swap = valid.clone();
        let mut data = external_swap.call_data.to_vec();
        data[..4].copy_from_slice(&[0x6f, 0x40, 0x59, 0xb6]);
        external_swap.call_data = data.into();
        assert!(matches!(
            validate_with_required_output(&external_swap, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut attacker_recipient = valid.clone();
        let mut data = attacker_recipient.call_data.to_vec();
        data[144..164].copy_from_slice(ATTACKER.as_slice());
        attacker_recipient.call_data = data.into();
        assert!(matches!(
            validate_with_required_output(&attacker_recipient, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut rebate = valid.clone();
        let mut data = rebate.call_data.to_vec();
        data[176..196].copy_from_slice(ATTACKER.as_slice());
        rebate.call_data = data.into();
        assert!(matches!(
            validate_with_required_output(&rebate, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut unlimited = valid.clone();
        unlimited.allowances[0].0.amount = U256::MAX;
        assert!(matches!(
            validate_with_required_output(&unlimited, 10, context),
            Err(Error::AmountTooLarge { .. })
        ));
    }

    #[test]
    fn uniswap_v4_swap_is_pair_selector_and_fulfillment_scoped() {
        let context = Some(required(OPTIMISM_WETH, OPTIMISM_USDC, 1_000, 990));
        let valid = make_uniswap_v4_swap(OPTIMISM_WETH, OPTIMISM_USDC);
        assert_eq!(validate_with_required_output(&valid, 10, context), Ok(()));
        assert!(matches!(
            validate_target(OPTIMISM_UNISWAP_V4_ADAPTER, 10),
            Err(Error::TargetNotAllowed { .. })
        ));

        let reverse = make_uniswap_v4_swap(OPTIMISM_USDC, OPTIMISM_WETH);
        assert_eq!(
            validate_with_required_output(
                &reverse,
                10,
                Some(required(OPTIMISM_USDC, OPTIMISM_WETH, 1_000, 990)),
            ),
            Ok(())
        );

        let mut wrong_selector = valid.clone();
        let mut data = wrong_selector.call_data.to_vec();
        data[..4].copy_from_slice(&[0xa9, 0x05, 0x9c, 0xbb]);
        wrong_selector.call_data = data.into();
        assert!(matches!(
            validate_with_required_output(&wrong_selector, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut wrong_output = valid.clone();
        wrong_output.outputs[0].token = ATTACKER.into();
        assert!(matches!(
            validate_with_required_output(&wrong_output, 10, context),
            Err(Error::CallDataNotAllowed { .. })
        ));

        let mut unlimited = valid;
        unlimited.allowances[0].0.amount = U256::MAX;
        assert!(matches!(
            validate_with_required_output(&unlimited, 10, context),
            Err(Error::AmountTooLarge { .. })
        ));
    }

    #[test]
    fn target_not_allowlisted() {
        let c = make_custom(ATTACKER, vec![]);
        match validate(&c, 10) {
            Err(Error::TargetNotAllowed {
                target,
                chain_id: 10,
            }) if target == ATTACKER => {}
            other => panic!("expected TargetNotAllowed, got {other:?}"),
        }
    }

    #[test]
    fn spender_not_allowlisted() {
        let c = make_custom(KYBER, vec![(ATTACKER, U256::from(1000u64))]);
        match validate(&c, 10) {
            Err(Error::SpenderNotAllowed {
                spender,
                chain_id: 10,
            }) if spender == ATTACKER => {}
            other => panic!("expected SpenderNotAllowed, got {other:?}"),
        }
    }

    #[test]
    fn allowance_amount_u256_max_rejected() {
        let c = make_custom(KYBER, vec![(KYBER, U256::MAX)]);
        assert!(matches!(
            validate(&c, 10),
            Err(Error::AmountTooLarge { .. })
        ));
    }

    #[test]
    fn allowance_amount_above_cap_rejected() {
        // 2^201 = MAX_CUSTOM_ALLOWANCE * 2 — over the cap.
        let above_cap = MAX_CUSTOM_ALLOWANCE.saturating_mul(U256::from(2u64));
        let c = make_custom(KYBER, vec![(KYBER, above_cap)]);
        assert!(matches!(
            validate(&c, 10),
            Err(Error::AmountTooLarge { .. })
        ));
    }

    #[test]
    fn allowance_amount_at_cap_accepted() {
        let c = make_custom(KYBER, vec![(KYBER, MAX_CUSTOM_ALLOWANCE)]);
        assert_eq!(validate(&c, 10), Ok(()));
    }

    #[test]
    fn allowance_amount_large_but_under_cap_accepted() {
        // 1e30 — far above any real order size, well under 2^200.
        let large = U256::from(10u64).pow(U256::from(30u64));
        let c = make_custom(KYBER, vec![(KYBER, large)]);
        assert_eq!(validate(&c, 10), Ok(()));
    }

    #[test]
    fn unknown_chain_fail_secure() {
        // An unconfigured chain verifies the fail-secure default.
        let c = make_custom(KYBER, vec![]);
        match validate(&c, 777777) {
            Err(Error::ChainNotConfigured { chain_id: 777777 }) => {}
            other => panic!("expected ChainNotConfigured, got {other:?}"),
        }
    }

    #[test]
    fn metric_reason_stable() {
        // Stable low-cardinality label values for Prometheus.
        assert_eq!(
            Error::TargetNotAllowed {
                target: ATTACKER,
                chain_id: 10
            }
            .metric_reason(),
            "target_not_allowed"
        );
        assert_eq!(
            Error::SpenderNotAllowed {
                spender: ATTACKER,
                chain_id: 10
            }
            .metric_reason(),
            "spender_not_allowed"
        );
        assert_eq!(
            Error::AmountTooLarge { amount: U256::MAX }.metric_reason(),
            "amount_too_large"
        );
        assert_eq!(
            Error::ChainNotConfigured { chain_id: 777777 }.metric_reason(),
            "chain_not_configured"
        );
    }

    #[test]
    fn multiple_allowances_first_violation_wins() {
        // If multiple allowances are invalid, the first violation in
        // iteration order is returned. Documents the behavior so a
        // future refactor doesn't silently change error semantics.
        let c = make_custom(
            KYBER,
            vec![(ATTACKER, U256::from(1000u64)), (ATTACKER, U256::MAX)],
        );
        assert!(matches!(
            validate(&c, 10),
            Err(Error::SpenderNotAllowed { .. })
        ));
    }

    #[test]
    fn empty_allowances_ok_if_target_ok() {
        // No allowances at all = no value flow. Target check still applies.
        let c = make_custom(KYBER, vec![]);
        assert_eq!(validate(&c, 10), Ok(()));
    }

    #[test]
    fn validate_target_helper_accepts_kyber_on_op() {
        assert_eq!(validate_target(KYBER, 10), Ok(()));
    }

    #[test]
    fn validate_target_helper_rejects_attacker() {
        match validate_target(ATTACKER, 10) {
            Err(Error::TargetNotAllowed {
                target,
                chain_id: 10,
            }) if target == ATTACKER => {}
            other => panic!("expected TargetNotAllowed, got {other:?}"),
        }
    }

    #[test]
    fn validate_target_helper_unknown_chain_fail_secure() {
        assert!(matches!(
            validate_target(KYBER, 777777),
            Err(Error::ChainNotConfigured { chain_id: 777777 })
        ));
    }

    #[test]
    fn validate_value_under_cap_ok() {
        // Realistic order ETH value: 10 ETH = 1e19 wei.
        assert_eq!(
            validate_value(U256::from(10u64).pow(U256::from(19u64))),
            Ok(())
        );
    }

    #[test]
    fn validate_value_at_cap_ok() {
        assert_eq!(validate_value(MAX_INTERACTION_VALUE), Ok(()));
    }

    #[test]
    fn validate_value_u256_max_rejected() {
        assert!(matches!(
            validate_value(U256::MAX),
            Err(Error::ValueTooLarge { .. })
        ));
    }

    #[test]
    fn validate_value_above_cap_rejected() {
        let above_cap = MAX_INTERACTION_VALUE.saturating_mul(U256::from(2u64));
        assert!(matches!(
            validate_value(above_cap),
            Err(Error::ValueTooLarge { .. })
        ));
    }

    #[test]
    fn validate_custom_value_rejected_when_above_cap() {
        // Custom validation now also caps `value`. A KyberSwap-target
        // Custom with attacker-controlled native ETH transfer of
        // U256::MAX must be rejected even though target + spender are
        // allowlisted.
        let mut c = make_custom(KYBER, vec![(KYBER, U256::from(1000u64))]);
        c.value = eth::Ether(U256::MAX);
        assert!(matches!(validate(&c, 10), Err(Error::ValueTooLarge { .. })));
    }

    #[test]
    fn okx_router_and_distinct_spender_both_allowlisted() {
        // OKX V6 uses distinct addresses for the router (`tx.to`) and the
        // ERC-20 spender (`dexContractAddress`). Both must be on the
        // allowlist for an OKX-routed Custom interaction to validate.
        let c = make_custom(
            OKX_OP_ROUTER,
            vec![(OKX_OP_SPENDER, U256::from(1_000_000_000u64))],
        );
        assert_eq!(validate(&c, 10), Ok(()));
        let unichain = make_custom(
            address!("e3dab8bf5187f9b4e8e89ff5414d7cf71e2c82e1"),
            vec![(address!("2e28281cf3d58f475cebe27bec4b8a23dfc7782c"), U256::from(1_000u64))],
        );
        assert_eq!(validate(&unichain, 130), Ok(()));
        assert!(validate(&unichain, 10).is_err());
        for (chain, legacy) in [
            (10, address!("dd5e9b947c99aa60bab00ca4631dce63b49983e7")),
            (130, address!("6733eb2e75b1625f1fe5f18ad2cb2babda510d19")),
        ] {
            assert!(validate(&make_custom(legacy, vec![]), chain).is_err());
        }
    }

    #[test]
    fn wiring_markers_present_at_pre_and_post_sites() {
        // PR-E C2-layer-2 closure invariant: every solver-supplied raw
        // `Call` mapping path in dto/solution.rs MUST be guarded by
        // `validate_raw_interaction`. The two known wiring sites are
        // tagged with the curly-brace token below — the brace form is
        // intentionally unusual so it cannot appear in documentation
        // prose by accident.
        //
        // Pragmatic substitute for an end-to-end integration test
        // (Codex + sharp-edges PR-E re-audit LOW). If a future refactor
        // removes a wiring call without adding an equivalent guard,
        // this test fails loudly.
        let src = include_str!("../../../infra/solver/dto/solution.rs");
        let count = src.matches("{PR-E-WIRING-CALL}").count();
        assert_eq!(
            count, 2,
            "Expected exactly 2 [PR-E-WIRING] tags in driver dto/solution.rs (pre + post); found \
             {count}. Did a refactor drop a validate_raw_interaction call?"
        );
    }

    #[test]
    fn max_custom_allowance_is_2_pow_200() {
        assert_eq!(
            MAX_CUSTOM_ALLOWANCE,
            U256::from(1u64) << 200,
            "MAX_CUSTOM_ALLOWANCE should equal 2^200; check const limb layout"
        );
    }
}
