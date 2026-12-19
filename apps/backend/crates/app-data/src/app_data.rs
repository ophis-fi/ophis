use {
    crate::{AppDataHash, Hooks, app_data_hash::hash_full_app_data},
    alloy_primitives::{Address, U256, address},
    anyhow::{Result, anyhow},
    bytes_hex::BytesHex,
    moka::sync::Cache,
    number::serialization::HexOrDecimalU256,
    serde::{Deserialize, Deserializer, Serialize, Serializer, de},
    serde_with::serde_as,
    std::{
        collections::HashMap,
        fmt::{self, Display},
        slice::Iter,
        sync::Arc,
    },
};

/// The minimum valid empty app data JSON string.
pub const EMPTY: &str = "{}";

/// Allowlist of partner-fee recipient addresses that orders are permitted to
/// route fees to. Closes audit Phase 2 finding C3 / adversarial F6: the
/// `recipient` field on `partnerFee` is fully user-controlled in app-data, so
/// without an allowlist anyone can craft app-data naming themselves as
/// recipient and harvest fees on orders that reference that document.
///
/// **Entries:**
/// - `0x858f0F5eE954846D47155F5203c04aF1819eCeF8` — Ophis partner-fee Safe
///   (2-of-3 multisig, threshold verified on-chain; CIP-75 partner-fee
///   receiver for the "CoW Swap" appCode integration).
///
/// **Adding entries:** new partners must be onboarded through this constant
/// after the partner-fee Safe address is independently verified (multisig
/// owners, deployment proof, signed agreement). Do NOT take recipient
/// addresses from app-data documents — that's the attack we're preventing.
pub const PARTNER_FEE_RECIPIENT_ALLOWLIST: &[Address] = &[
    // Ophis partner-fee Safe (verified EIP-55 checksum; cross-referenced
    // against memory/project_ophis.md and used by CIP-75 integrators).
    Address::new([
        0x85, 0x8f, 0x0F, 0x5e, 0xE9, 0x54, 0x84, 0x6D, 0x47, 0x15, 0x5F, 0x52, 0x03, 0xc0, 0x4a,
        0xF1, 0x81, 0x9e, 0xCe, 0xF8,
    ]),
];

/// The canonical Ophis partner-fee recipient (index 0 of the allowlist above),
/// named so the per-recipient fee floor and the autopilot clamp can key on it.
pub const OPHIS_PARTNER_FEE_RECIPIENT: Address =
    address!("0x858f0F5eE954846D47155F5203c04aF1819eCeF8");

/// The program-wide cap on a THIRD-PARTY partner's Volume-policy bps
/// (partner-fees Phase A). No self-serve registered partner can charge more
/// than this, even if a future admin path sets a higher per-partner
/// `max_volume_bps`: the registry snapshot clamps every cap down to this value
/// before it reaches the [`RecipientPolicy`]. Sits under the autopilot's 100 bps
/// operator clamp (`max_partner_fee`), so the auto-activation worst case is a
/// bounded 0.9% (owner decision 16 / 19; the plan's C3/F6 bounding control).
/// Pinned in lockstep with `packages/sdk/src/partner-fee.ts`
/// (`OPHIS_MAX_PARTNER_REQUEST_BPS`).
pub const MAX_THIRD_PARTY_VOLUME_BPS: u64 = 90;

/// Maximum number of `partnerFee` entries a single app-data document may carry.
/// Bounds the per-order fee-stacking surface and the registry lookups the
/// ingress validator performs per order.
pub const MAX_PARTNER_FEE_ENTRIES: usize = 3;

/// The partner share of net partner-fee revenue, in bps (owner decision 20):
/// the partner earns 80%, Ophis retains 20%. Defined once here and shared so
/// the Phase B accrual pipeline reads a single source of truth (mirrored in
/// `apps/rebate-indexer/src/partnerFees/split.ts` as
/// `PARTNER_FEE_PARTNER_SHARE_BPS`). Phase A ships no payout logic; this is the
/// accrual-ready constant only.
pub const PARTNER_FEE_PARTNER_SHARE_BPS: u64 = 8000;

/// Upper Volume-bps ceiling `validate()` applies to the always-allowed Ophis
/// recipient: the 100% (10000 bps) autopilot-clamp ceiling. `validate()` is
/// token-blind, so the true lower bound (the token-pair floor) is enforced in
/// the order validator and the autopilot; on the upper side the only real bound
/// is the operator-set `max_partner_fee`. Keeping the Ophis ceiling at 10000
/// preserves the pre-registry behavior where any Volume bps to the Ophis Safe
/// is accepted at `validate()`.
const OPHIS_VALIDATE_VOLUME_CEILING_BPS: u64 = 10_000;

/// Decides whether a `partnerFee` recipient may receive a fee and, if so, the
/// maximum Volume-policy bps it may charge at ingress. This is the single
/// abstraction that makes partner-fee validation registry-aware without the
/// `app-data` crate depending on the database: the orderbook and autopilot wire
/// a Postgres-backed snapshot (`shared::partner_fee_registry::PartnerFeeRegistry`)
/// that implements this trait, while tests and read paths use the built-in
/// policies below.
pub trait RecipientPolicy: Send + Sync {
    /// The maximum Volume-policy bps `recipient` may charge, or `None` if the
    /// recipient is not permitted to receive a partner fee at all.
    fn allowed_volume_bps(&self, recipient: &Address) -> Option<u64>;
}

/// Recipient policy backed solely by the compile-time
/// [`PARTNER_FEE_RECIPIENT_ALLOWLIST`] (the Ophis Safe). This is the pre-registry
/// behavior: it allows only the always-allowed Ophis recipient and rejects every
/// third party. Used as the default/test policy and as the base the live
/// registry composes on top of (the Ophis Safe is always allowed regardless of
/// registry contents).
#[derive(Clone, Copy, Debug, Default)]
pub struct AllowlistRecipientPolicy;

impl RecipientPolicy for AllowlistRecipientPolicy {
    fn allowed_volume_bps(&self, recipient: &Address) -> Option<u64> {
        PARTNER_FEE_RECIPIENT_ALLOWLIST
            .contains(recipient)
            .then_some(OPHIS_VALIDATE_VOLUME_CEILING_BPS)
    }
}

/// Recipient policy that permits ANY recipient at the uncapped ceiling. Used on
/// READ paths only (e.g. the replaced-order app-data lookup): those paths must
/// parse stored orders unconditionally so that suspending a recipient in the
/// registry never bricks an order that already passed ingress. Never wire this
/// into an ingress path.
#[derive(Clone, Copy, Debug, Default)]
pub struct PermissiveRecipientPolicy;

impl RecipientPolicy for PermissiveRecipientPolicy {
    fn allowed_volume_bps(&self, _recipient: &Address) -> Option<u64> {
        Some(OPHIS_VALIDATE_VOLUME_CEILING_BPS)
    }
}

/// Standard Ophis volume fee (0.01%). This MUST stay in lockstep with the frontend
/// (modules/volumeFee/state/volumeFeeAtom.ts + ophis/partnerFeeDefault.ts +
/// ophis/boostedTokens.ts) and the SDK (packages/sdk/src/partner-fee.ts). They
/// are the MINIMUM Volume bps the OP self-hosted backend will accept for a fee to
/// an allowlisted recipient — closing the prior bypass where a Volume fee to the
/// Ophis recipient could be set to 0 and still settle on our solver stack.
pub const OPHIS_DEFAULT_VOLUME_FEE_BPS: u64 = 1;
pub const OPHIS_STABLE_VOLUME_FEE_BPS: u64 = 1;

/// The MINIMUM non-stable Volume bps the OP self-hosted backend ACCEPTS for a
/// fee to an allowlisted recipient (the anti-zero-bypass floor). DECOUPLED from
/// OPHIS_DEFAULT_VOLUME_FEE_BPS (the 1 bp sovereign base the frontend and SDK
/// mirror). Invariant: OPHIS_STABLE_VOLUME_FEE_BPS (1) ==
/// OPHIS_NON_STABLE_FLOOR_BPS (1) == OPHIS_DEFAULT_VOLUME_FEE_BPS (1) <= the
/// autopilot max_partner_fee cap (100). A floor (min accepted), never an upper
/// bound and never the fee a user is charged.
pub const OPHIS_NON_STABLE_FLOOR_BPS: u64 = 1;

/// Optimism (chain 10) stablecoin set, mirrored from the frontend
/// `OPTIMISM_STABLECOINS` (libs/common-const/src/tokens.ts). A swap where BOTH
/// tokens are in this set is a same-chain stable pair and floors at the reduced
/// rate. Unichain and Robinhood Chain have their own operated-chain sets below;
/// CoW-hosted chains are validated by CoW and never reach this floor path.
/// Kept in sync with the frontend by the CI gate scripts/check-floor-invariant.sh
/// (the hard gate, since the backend Rust suite does not run in CI) and, locally,
/// by the `optimism_stablecoins_match_frontend_source_of_truth` unit test, so the
/// floor never rejects a legitimate 1 bp stable order.
const OPTIMISM_STABLECOINS: &[Address] = &[
    address!("0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85"), // USDC (native)
    address!("0x7F5c764cBc14f9669B88837ca1490cCa17c31607"), // USDC.e (bridged)
    address!("0x94b008aA00579c1307B0EF2c499aD98a8ce58e58"), // USDT
    address!("0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1"), // DAI
];

const UNICHAIN_STABLECOINS: &[Address] = &[
    address!("0x078D782b760474a361dDA0AF3839290b0EF57AD6"), // USDC
];

const ROBINHOOD_STABLECOINS: &[Address] = &[
    address!("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"), // USDG
];

const ARC_STABLECOINS: &[Address] = &[
    address!("0x3600000000000000000000000000000000000000"), // USDC (ERC-20)
    address!("0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1"), // EURC
];

/// Optimism boosted-token set (mirrors the frontend `OPHIS_BOOSTED_TOKENS[10]`).
/// Empty today (ALEPH is Mainnet/Base only); a swap where EITHER side is boosted
/// floors at the reduced rate. Kept explicit so adding an OP boosted token to the
/// frontend also requires updating the backend: the CI gate
/// scripts/check-floor-invariant.sh diffs this set against the frontend
/// `OPHIS_BOOSTED_TOKENS[SupportedChainId.OPTIMISM]` and fails on drift (the OP
/// frontend entry must be a single-line `new Set([...])` per the gate's parser).
const OPTIMISM_BOOSTED_TOKENS: &[Address] = &[];

/// Non-stable base floor for an allowlisted recipient. The default Ophis
/// recipient is held to the full rate; authorized partners get a lower agreed
/// tier here, keyed on the RECIPIENT (the only field bound via the allowlist —
/// never appCode/referrer, which are client-controlled). New partner tiers are
/// added after the partner Safe is independently verified and allowlisted.
fn recipient_base_floor_bps(_recipient: Address) -> u64 {
    // Only the Ophis Safe is allowlisted today, floored at OPHIS_NON_STABLE_FLOOR_BPS
    // (1 bp). The frontend and SDK charge the same sovereign base; hosted-chain
    // pricing is enforced by the hosted orderbook and is outside this floor.
    //   if recipient == LAGOON_PARTNER_FEE_RECIPIENT { 4 } else { OPHIS_NON_STABLE_FLOOR_BPS }
    OPHIS_NON_STABLE_FLOOR_BPS
}

/// Minimum Volume-policy bps the OP backend accepts for a partner fee to an
/// allowlisted recipient, given the order's token pair. Same-chain stable pairs
/// (both tokens OP stablecoins) or boosted pairs (either side boosted) floor at
/// the reduced rate; everything else floors at the recipient's base tier. Keyed
/// on on-chain token addresses and the allowlisted recipient (both
/// non-spoofable), never on appData strings. Mirrors the frontend rate logic.
pub fn partner_fee_floor_bps(sell_token: Address, buy_token: Address, recipient: Address) -> u64 {
    let either_boosted = OPTIMISM_BOOSTED_TOKENS.contains(&sell_token)
        || OPTIMISM_BOOSTED_TOKENS.contains(&buy_token);
    let both_stable =
        OPTIMISM_STABLECOINS.contains(&sell_token) && OPTIMISM_STABLECOINS.contains(&buy_token);
    if either_boosted || both_stable {
        OPHIS_STABLE_VOLUME_FEE_BPS
    } else {
        recipient_base_floor_bps(recipient)
    }
}

/// Whether both legs are recognized stablecoins on an Ophis-operated chain. The autopilot uses
/// this non-spoofable token-pair classification to select Ophis's reduced 50%
/// stablecoin price-improvement capture instead of the standard 80% policy.
pub fn is_ophis_stable_pair(chain_id: u64, sell_token: Address, buy_token: Address) -> bool {
    let stablecoins = match chain_id {
        10 => OPTIMISM_STABLECOINS,
        130 => UNICHAIN_STABLECOINS,
        4663 => ROBINHOOD_STABLECOINS,
        5042 => ARC_STABLECOINS,
        _ => return false,
    };
    stablecoins.contains(&sell_token) && stablecoins.contains(&buy_token)
}

#[derive(Clone, Debug, PartialEq)]
pub struct ValidatedAppData {
    pub hash: AppDataHash,
    pub document: String,
    pub protocol: ProtocolAppData,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
#[cfg_attr(any(test, feature = "test_helpers"), derive(Serialize))]
#[serde(rename_all = "camelCase")]
pub struct ProtocolAppData {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ophis_wait_and_save: bool,
    #[serde(default)]
    pub hooks: Hooks,
    pub signer: Option<Address>,
    pub replaced_order: Option<ReplacedOrder>,
    #[serde(default)]
    pub partner_fee: PartnerFees,
    pub flashloan: Option<Flashloan>,
    #[serde(default)]
    pub wrappers: Vec<WrapperCall>,
}

/// Contains information to hint at how a solver could make
/// use of flashloans to settle the associated order.
/// Since using flashloans introduces a bunch of complexities
/// all these hints are not binding for the solver.
#[serde_as]
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
#[cfg_attr(any(test, feature = "test_helpers"), derive(Serialize))]
#[serde(rename_all = "camelCase")]
pub struct Flashloan {
    /// Which contract to request the flashloan from.
    pub liquidity_provider: Address,
    /// Which helper contract should be used to request
    /// the flashloan with.
    pub protocol_adapter: Address,
    /// Who should receive the borrowed tokens.
    pub receiver: Address,
    /// Which token to flashloan.
    pub token: Address,
    /// How much of the token to flashloan.
    #[serde_as(as = "HexOrDecimalU256")]
    pub amount: U256,
}

/// Contains information about wrapper contracts
#[serde_as]
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[cfg_attr(any(test, feature = "test_helpers"), derive(Serialize))]
#[serde(rename_all = "camelCase")]
pub struct WrapperCall {
    /// The address of the wrapper contract.
    pub address: Address,
    /// Additional calldata to be passed to the wrapper contract.
    #[serde_as(as = "BytesHex")]
    pub data: Vec<u8>,
    /// Declares whether this wrapper (and its data) needs to be included
    /// unmodified in a solution containing this order.
    #[serde(default)]
    pub is_omittable: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
#[cfg_attr(any(test, feature = "test_helpers"), derive(Serialize))]
pub struct ReplacedOrder {
    pub uid: OrderUid,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
#[cfg_attr(any(test, feature = "test_helpers"), derive(Serialize))]
pub struct PartnerFee {
    #[serde(flatten)]
    pub policy: FeePolicy,
    pub recipient: Address,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum FeePolicy {
    /// Fees should be captured from the difference between execution price
    /// and the orders' limit price (i.e. improvement over the price signed
    /// by the user).
    Surplus {
        /// How many bps of surplus should be captured as fees.
        bps: u64,
        /// How many bps of the total volume may be captured at most. Under some
        /// conditions there can be a lot of surplus so to not charge egrigious
        /// amounts there is a cap. Note that there is also a cap enforced by
        /// the protocol so effectively the partner can only lower the
        /// limit here.
        max_volume_bps: u64,
    },
    /// Fees should be captured from the difference between execution price
    /// and the price of the order's reference quote (i.e. improvement over the
    /// promised price).
    PriceImprovement {
        /// How many bps of surplus should be captured as fees.
        bps: u64,
        /// How many bps of the total volume may be captured at most. Under some
        /// conditions there can be a lot of surplus so to not charge egrigious
        /// amounts there is a cap. Note that there is also a cap enforced by
        /// the protocol so effectively the partner can only lower the
        /// limit here.
        max_volume_bps: u64,
    },
    /// Fees should be captured from an order's entire volume.
    /// In that case an order's execution must be so much better that
    /// taking a cut from the volume will not end up violating the
    /// order's limit price.
    Volume { bps: u64 },
}

impl Default for FeePolicy {
    fn default() -> Self {
        Self::Volume { bps: 0 }
    }
}

impl<'de> Deserialize<'de> for FeePolicy {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        // The untagged enum does not provide enough information when deserialization
        // fails since it thinks that any unknown or mismatched fields are just
        // an issue with the enum variant which the error will reflect —
        // something among the lines of "did not match any variant of the untagged enum"
        // This is an hacky way of ensuring we get proper behavior when failing to
        // deserialize numbers, for example, when users send bps as floats
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct FeePolicyDeserializer {
            surplus_bps: Option<u64>,
            max_volume_bps: Option<u64>,
            price_improvement_bps: Option<u64>,
            volume_bps: Option<u64>,
            bps: Option<u64>,
        }

        match FeePolicyDeserializer::deserialize(deserializer)? {
            FeePolicyDeserializer {
                surplus_bps: Some(surplus_bps),
                max_volume_bps: Some(max_volume_bps),
                price_improvement_bps: None,
                volume_bps: None,
                bps: None,
            } => Ok(FeePolicy::Surplus {
                bps: surplus_bps,
                max_volume_bps,
            }),
            FeePolicyDeserializer {
                surplus_bps: None,
                max_volume_bps: Some(max_volume_bps),
                price_improvement_bps: Some(price_improvement_bps),
                volume_bps: None,
                bps: None,
            } => Ok(FeePolicy::PriceImprovement {
                bps: price_improvement_bps,
                max_volume_bps,
            }),
            FeePolicyDeserializer {
                surplus_bps: None,
                max_volume_bps: None,
                price_improvement_bps: None,
                volume_bps: Some(volume_bps),
                bps: None,
            } => Ok(FeePolicy::Volume { bps: volume_bps }),
            FeePolicyDeserializer {
                surplus_bps: None,
                max_volume_bps: None,
                price_improvement_bps: None,
                volume_bps: None,
                bps: Some(bps),
            } => Ok(FeePolicy::Volume { bps }),
            _ => Err(serde::de::Error::custom("unknown fee policy format")),
        }
    }
}

#[cfg(any(test, feature = "test_helpers"))]
impl serde::Serialize for FeePolicy {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        enum Helper {
            Surplus {
                surplus_bps: u64,
                max_volume_bps: u64,
            },
            PriceImprovement {
                price_improvement_bps: u64,
                max_volume_bps: u64,
            },
            Volume {
                volume_bps: u64,
            },
        }

        let helper = match self {
            Self::Volume { bps } => Helper::Volume { volume_bps: *bps },
            Self::Surplus {
                bps,
                max_volume_bps,
            } => Helper::Surplus {
                surplus_bps: *bps,
                max_volume_bps: *max_volume_bps,
            },
            Self::PriceImprovement {
                bps,
                max_volume_bps,
            } => Helper::PriceImprovement {
                price_improvement_bps: *bps,
                max_volume_bps: *max_volume_bps,
            },
        };

        helper.serialize(serializer)
    }
}

#[derive(Clone)]
pub struct Validator {
    /// App data size limit (in bytes).
    size_limit: usize,
    /// Decides which partner-fee recipients are permitted and their per-partner
    /// Volume-bps cap. Production wires the live registry snapshot; read paths
    /// use [`PermissiveRecipientPolicy`]; tests use [`AllowlistRecipientPolicy`].
    recipient_policy: Arc<dyn RecipientPolicy>,
}

#[cfg(any(test, feature = "test_helpers"))]
impl Default for Validator {
    fn default() -> Self {
        Self {
            size_limit: 8192,
            recipient_policy: Arc::new(AllowlistRecipientPolicy),
        }
    }
}

impl Validator {
    /// Creates a new app data [`Validator`] with the provided app data
    /// `size_limit` (in bytes) and partner-fee `recipient_policy`. Ingress
    /// callers pass the live registry snapshot so partner-fee validation is
    /// registry-aware (resolution 6: output-hooks rebases onto this
    /// constructor).
    pub fn new(size_limit: usize, recipient_policy: Arc<dyn RecipientPolicy>) -> Self {
        Self {
            size_limit,
            recipient_policy,
        }
    }

    /// Creates a [`Validator`] that permits any partner-fee recipient
    /// ([`PermissiveRecipientPolicy`]). For READ paths only (e.g. the
    /// replaced-order app-data lookup): stored orders must parse unconditionally
    /// so a later suspension never bricks them. Never use on an ingress path.
    pub fn permissive(size_limit: usize) -> Self {
        Self {
            size_limit,
            recipient_policy: Arc::new(PermissiveRecipientPolicy),
        }
    }

    /// Returns the app data size limit (in bytes).
    pub fn size_limit(&self) -> usize {
        self.size_limit
    }

    /// Parses and validates the provided app data bytes, returns the validated
    ///
    /// Valid app data is considered to be:
    /// 1. Below or equal to [`Validator::size_limit`] in size.
    /// 2. A valid JSON & app data object.
    /// 3. CIP-75-compliant partner-fee fields (see [`validate_partner_fees`]).
    /// 4. No wrappers: Ophis has no authenticated wrapper execution policy.
    pub fn validate(&self, full_app_data: &[u8]) -> Result<ValidatedAppData> {
        if full_app_data.len() > self.size_limit {
            return Err(anyhow!(
                "app data has byte size {} which is larger than limit {}",
                full_app_data.len(),
                self.size_limit
            ));
        }

        let document = String::from_utf8(full_app_data.to_vec())?;
        let protocol = parse(full_app_data)?;
        if !protocol.wrappers.is_empty() {
            return Err(anyhow!("wrappers are not supported"));
        }
        validate_partner_fees(self.recipient_policy.as_ref(), &protocol.partner_fee)?;

        Ok(ValidatedAppData {
            hash: AppDataHash(hash_full_app_data(full_app_data)),
            document,
            protocol,
        })
    }
}

/// Validates the partner-fee entries of an app-data document against the
/// registry-aware `policy` (partner-fees Phase A). Enforces, in order:
///
/// 1. the per-document entry cap ([`MAX_PARTNER_FEE_ENTRIES`]);
/// 2. that each `recipient` is permitted by `policy` (the always-allowed Ophis
///    Safe, or a registered + active third-party recipient); an unknown or
///    suspended recipient is rejected;
/// 3. Volume policy only: `Surplus`/`PriceImprovement` partner fees carry no
///    enforced lower bound, so accepting them would reopen the fee-bypass the
///    Volume floor closes (an attacker would just switch policy variant);
/// 4. that the AGGREGATE Volume bps to any one recipient, summed across ALL its
///    entries in the document, does not exceed its registered per-partner cap
///    (already clamped to [`MAX_THIRD_PARTY_VOLUME_BPS`] by the registry). The
///    sum is checked, not each entry, so repeating a recipient across multiple
///    entries cannot stack past its cap (e.g. two 50 bps entries for a
///    50-bps-capped recipient is rejected).
///
/// The token-pair-aware Volume MINIMUM (the floor) is enforced in the order
/// validator (which has the sell/buy tokens in scope) and re-applied as an
/// upward clamp in the autopilot; this layer is token-blind. On the upper side
/// the Ophis recipient is bounded only by the operator-set global
/// `max_partner_fee`; a third party is additionally capped here.
fn validate_partner_fees(policy: &dyn RecipientPolicy, partner_fees: &PartnerFees) -> Result<()> {
    let count = partner_fees.iter().count();
    if count > MAX_PARTNER_FEE_ENTRIES {
        return Err(anyhow!(
            "partner fee document declares {count} entries, exceeding the maximum \
             of {MAX_PARTNER_FEE_ENTRIES}"
        ));
    }
    // Running Volume-bps total per recipient, so the per-partner cap binds
    // against the aggregate rather than each entry.
    let mut per_recipient_bps: HashMap<Address, u64> = HashMap::new();
    for fee in partner_fees.iter() {
        let Some(max_bps) = policy.allowed_volume_bps(&fee.recipient) else {
            return Err(anyhow!(
                "partner fee recipient {recipient:?} is not a registered, active \
                 partner-fee recipient. Third parties must register via \
                 POST /api/v1/partners (auto-activated at the default cap); the \
                 Ophis partner-fee Safe is always allowed.",
                recipient = fee.recipient,
            ));
        };
        match fee.policy {
            FeePolicy::Surplus { .. } | FeePolicy::PriceImprovement { .. } => {
                return Err(anyhow!(
                    "partner fee to recipient {recipient:?} must use the Volume \
                     policy; Surplus/PriceImprovement partner fees are not \
                     accepted (no enforced lower bound).",
                    recipient = fee.recipient,
                ));
            }
            FeePolicy::Volume { bps } => {
                let total = per_recipient_bps.entry(fee.recipient).or_insert(0);
                *total = total.saturating_add(bps);
                if *total > max_bps {
                    return Err(anyhow!(
                        "aggregate partner fee of {total} bps to recipient \
                         {recipient:?} exceeds the registered cap of {max_bps} bps",
                        recipient = fee.recipient,
                    ));
                }
            }
        }
    }
    Ok(())
}

pub fn parse(full_app_data: &[u8]) -> Result<ProtocolAppData, serde_json::Error> {
    let root = serde_json::from_slice::<Root>(full_app_data)?;
    let parsed = root
        .metadata
        .or_else(|| root.backend.map(ProtocolAppData::from))
        // If the key doesn't exist, default. Makes life easier for API
        // consumers, who don't care about protocol app data.
        .unwrap_or_default();
    Ok(parsed)
}

/// The root app data JSON object.
///
/// App data JSON is organised in an object of the form
///
/// ```text
/// {
///     "metadata": {}
/// }
/// ```
///
/// Where the protocol-relevant app-data fields appear in the `metadata` object
/// along side other valid metadata fields. For example:
///
/// ```text
/// {
///     "version": "0.9.0",
///     "appCode": "CoW Swap",
///     "environment": "barn",
///     "metadata": {
///         "quote": {
///             "slippageBps": "50"
///         },
///         "hooks": {
///             "pre": [
///                 {
///                     "target": "0x0000000000000000000000000000000000000000",
///                     "callData": "0x",
///                     "gasLimit": "21000"
///                 }
///             ]
///         }
///     }
/// }
/// ```
///
/// For more detailed information on the schema, see:
/// <https://github.com/cowprotocol/app-data>.
#[derive(Deserialize)]
#[cfg_attr(any(test, feature = "test_helpers"), derive(Clone, Serialize))]
pub struct Root {
    metadata: Option<ProtocolAppData>,
    /// DEPRECATED. The `backend` field was originally specified to contain all
    /// protocol-specific app data (such as hooks). However, after releasing
    /// hooks, we decided to move the fields to the existing `metadata` field.
    /// However, in order to not break existing integrations, we allow using the
    /// `backend` field for specifying hooks.
    backend: Option<BackendAppData>,
}

impl Root {
    pub fn new(metadata: Option<ProtocolAppData>) -> Self {
        Self {
            metadata,
            backend: None,
        }
    }

    pub fn wrappers(&self) -> &[WrapperCall] {
        self.metadata
            .as_ref()
            .map(|metadata| metadata.wrappers.as_slice())
            .unwrap_or_default()
    }
}

/// Caches whether a given app data document contains wrappers, keyed by
/// hash. This avoids re-parsing the same JSON across orders and auction
/// cycles. We're using the default TinyLFU eviction policy, but the capacity is
/// large enough that we don't expect eviction to be a problem in practice, but
/// we limit the size to prevent potential memory exhaustion attacks.
pub struct WrapperCache(Cache<AppDataHash, bool>);

impl WrapperCache {
    pub fn new(capacity: u64) -> Self {
        Self(Cache::new(capacity))
    }

    /// Returns `true` if order appData contains non-empty wrappers
    pub fn has_wrappers(&self, hash: &AppDataHash, document: Option<&str>) -> bool {
        if let Some(cached) = self.0.get(hash) {
            return cached;
        }
        let result = document.is_some_and(|doc| {
            serde_json::from_str::<Root>(doc)
                .ok()
                .and_then(|root| root.metadata)
                .is_some_and(|m| !m.wrappers.is_empty())
        });
        self.0.insert(*hash, result);
        result
    }
}

// uid as 56 bytes: 32 for orderDigest, 20 for ownerAddress and 4 for validTo
#[derive(Clone, Copy, Eq, Hash, PartialEq, PartialOrd, Ord)]
pub struct OrderUid(pub [u8; 56]);

impl Display for OrderUid {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut bytes = [0u8; 2 + 56 * 2];
        bytes[..2].copy_from_slice(b"0x");
        // Unwrap because the length is always correct.
        const_hex::encode_to_slice(self.0.as_slice(), &mut bytes[2..]).unwrap();
        // Unwrap because the string is always valid utf8.
        let str = std::str::from_utf8(&bytes).unwrap();
        f.write_str(str)
    }
}

impl fmt::Debug for OrderUid {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self}")
    }
}

impl Default for OrderUid {
    fn default() -> Self {
        Self([0u8; 56])
    }
}

impl Serialize for OrderUid {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.to_string().as_str())
    }
}

impl<'de> Deserialize<'de> for OrderUid {
    fn deserialize<D>(deserializer: D) -> Result<OrderUid, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct Visitor {}
        impl de::Visitor<'_> for Visitor {
            type Value = OrderUid;

            fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
                write!(formatter, "an uid with orderDigest_owner_validTo")
            }

            fn visit_str<E>(self, s: &str) -> Result<Self::Value, E>
            where
                E: de::Error,
            {
                let s = s.strip_prefix("0x").ok_or_else(|| {
                    de::Error::custom(format!(
                        "{s:?} can't be decoded as hex uid because it does not start with '0x'"
                    ))
                })?;
                let mut value = [0u8; 56];
                const_hex::decode_to_slice(s, value.as_mut()).map_err(|err| {
                    de::Error::custom(format!("failed to decode {s:?} as hex uid: {err}"))
                })?;
                Ok(OrderUid(value))
            }
        }

        deserializer.deserialize_str(Visitor {})
    }
}

/// A list containing all the partner fees
#[derive(Clone, Debug, Default, Eq, PartialEq)]
#[cfg_attr(
    any(test, feature = "test_helpers"),
    derive(Serialize),
    serde(transparent)
)]
pub struct PartnerFees(Vec<PartnerFee>);

impl PartnerFees {
    pub fn iter(&self) -> Iter<'_, PartnerFee> {
        self.0.iter()
    }
}

impl<'de> Deserialize<'de> for PartnerFees {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct PartnerFeesVisitor;

        impl<'de> de::Visitor<'de> for PartnerFeesVisitor {
            type Value = PartnerFees;

            fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
                formatter.write_str("a single partner fee object or an array of partner fees")
            }

            fn visit_map<A>(self, map: A) -> Result<Self::Value, A::Error>
            where
                A: de::MapAccess<'de>,
            {
                let fee = PartnerFee::deserialize(de::value::MapAccessDeserializer::new(map))?;
                Ok(PartnerFees(vec![fee]))
            }

            fn visit_seq<A>(self, seq: A) -> Result<Self::Value, A::Error>
            where
                A: de::SeqAccess<'de>,
            {
                let fees =
                    Vec::<PartnerFee>::deserialize(de::value::SeqAccessDeserializer::new(seq))?;
                Ok(PartnerFees(fees))
            }
        }

        deserializer.deserialize_any(PartnerFeesVisitor)
    }
}

/// The legacy `backend` app data object.
#[derive(Debug, Default, Deserialize)]
#[cfg_attr(any(test, feature = "test_helpers"), derive(Clone, Serialize))]
struct BackendAppData {
    #[serde(default)]
    pub hooks: Hooks,
}

impl From<BackendAppData> for ProtocolAppData {
    fn from(value: BackendAppData) -> Self {
        Self {
            hooks: value.hooks,
            ophis_wait_and_save: false,
            wrappers: Vec::new(),
            signer: None,
            replaced_order: None,
            partner_fee: PartnerFees::default(),
            flashloan: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use {super::*, crate::Hook};

    macro_rules! assert_app_data {
        ($s:expr_2021, $e:expr_2021 $(,)?) => {{
            let s = $s;
            let a = Validator::default().validate(s.as_ref()).unwrap();
            assert_eq!(a.protocol, $e);
        }};
    }

    #[test]
    fn empty_is_valid() {
        assert_app_data!(EMPTY, ProtocolAppData::default());
    }

    #[test]
    fn examples() {
        assert_app_data!(
            r#"
                {
                    "appCode": "CoW Swap",
                    "environment": "production",
                    "version": "0.9.0"
                }
            "#,
            ProtocolAppData::default(),
        );

        assert_app_data!(
            r#"
                {
                    "appCode": "CoW Swap",
                    "environment": "production",
                    "metadata": {
                        "quote": {
                            "slippageBips": "50"
                        },
                        "orderClass": {
                            "orderClass": "market"
                        }
                    },
                    "version": "0.9.0"
                }
            "#,
            ProtocolAppData::default(),
        );

        assert_app_data!(
            r#"
                {
                    "appCode": "CoW Swap",
                    "environment": "production",
                    "metadata": {
                        "quote": {
                            "slippageBips": "50"
                        },
                        "orderClass": {
                            "orderClass": "market"
                        },
                        "hooks": {
                            "pre": [
                                {
                                    "target": "0x0000000000000000000000000000000000000000",
                                    "callData": "0x",
                                    "gasLimit": "0"
                                }
                            ],
                            "post": [
                                {
                                    "target": "0x0101010101010101010101010101010101010101",
                                    "callData": "0x01",
                                    "gasLimit": "1"
                                },
                                {
                                    "target": "0x0202020202020202020202020202020202020202",
                                    "callData": "0x0202",
                                    "gasLimit": "2"
                                }
                            ]
                        }
                    },
                    "version": "0.9.0"
                }
            "#,
            ProtocolAppData {
                hooks: Hooks {
                    pre: vec![Hook {
                        target: Address::from_slice(&[0; 20]),
                        call_data: vec![],
                        gas_limit: 0,
                    }],
                    post: vec![
                        Hook {
                            target: Address::from_slice(&[1; 20]),
                            call_data: vec![1],
                            gas_limit: 1
                        },
                        Hook {
                            target: Address::from_slice(&[2; 20]),
                            call_data: vec![2, 2],
                            gas_limit: 2,
                        },
                    ],
                },
                ..Default::default()
            },
        );

        assert_app_data!(
            r#"
                {
                    "appCode": "CoW Swap",
                    "environment": "production",
                    "metadata": {
                        "signer": "0x4242424242424242424242424242424242424242"
                    },
                    "version": "0.9.0"
                }
            "#,
            ProtocolAppData {
                signer: Some(Address::from_slice(&[0x42; 20])),
                ..Default::default()
            },
        );

        assert_app_data!(
            r#"
                {
                    "appCode": "CoW Swap",
                    "environment": "production",
                    "metadata": {
                        "quote": {
                            "slippageBips": "50"
                        },
                        "orderClass": {
                            "orderClass": "market"
                        },
                        "partnerFee": {
                            "bps": 100,
                            "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8"
                        }
                    },
                    "version": "0.9.0"
                }
            "#,
            ProtocolAppData {
                partner_fee: PartnerFees(vec![PartnerFee {
                    policy: FeePolicy::Volume { bps: 100 },
                    recipient: PARTNER_FEE_RECIPIENT_ALLOWLIST[0],
                }]),
                ..Default::default()
            },
        );

        assert_app_data!(
            r#"
                {
                    "appCode": "CoW Swap",
                    "environment": "production",
                    "metadata": {
                        "quote": {
                            "slippageBips": "50"
                        },
                        "orderClass": {
                            "orderClass": "market"
                        },
                        "partnerFee": [
                            {
                                "bps": 100,
                                "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8"
                            },
                            {
                                "volumeBps": 1000,
                                "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8"
                            }
                        ]
                    },
                    "version": "0.9.0"
                }
            "#,
            ProtocolAppData {
                partner_fee: PartnerFees(vec![
                    // this one was parsed from the old format for volume fees
                    PartnerFee {
                        policy: FeePolicy::Volume { bps: 100 },
                        recipient: PARTNER_FEE_RECIPIENT_ALLOWLIST[0],
                    },
                    // this one is using the new format. Surplus/PriceImprovement
                    // entries were removed: they are now rejected for an
                    // allowlisted recipient (see
                    // surplus_and_price_improvement_rejected_for_allowlisted_recipient).
                    PartnerFee {
                        policy: FeePolicy::Volume { bps: 1000 },
                        recipient: PARTNER_FEE_RECIPIENT_ALLOWLIST[0],
                    },
                ]),
                ..Default::default()
            },
        );
    }

    #[test]
    fn legacy() {
        assert_app_data!(
            r#"
                {
                    "backend": {
                        "hooks": {
                            "pre": [
                                {
                                    "target": "0x0000000000000000000000000000000000000000",
                                    "callData": "0x",
                                    "gasLimit": "0"
                                }
                            ],
                            "post": [
                                {
                                    "target": "0x0101010101010101010101010101010101010101",
                                    "callData": "0x01",
                                    "gasLimit": "1"
                                },
                                {
                                    "target": "0x0202020202020202020202020202020202020202",
                                    "callData": "0x0202",
                                    "gasLimit": "2"
                                }
                            ]
                        }
                    }
                }
            "#,
            ProtocolAppData {
                hooks: Hooks {
                    pre: vec![Hook {
                        target: Address::from_slice(&[0; 20]),
                        call_data: vec![],
                        gas_limit: 0,
                    }],
                    post: vec![
                        Hook {
                            target: Address::from_slice(&[1; 20]),
                            call_data: vec![1],
                            gas_limit: 1
                        },
                        Hook {
                            target: Address::from_slice(&[2; 20]),
                            call_data: vec![2, 2],
                            gas_limit: 2,
                        },
                    ],
                },
                ..Default::default()
            },
        );

        // Note that if `metadata` is specified, then the `backend` field is
        // ignored.
        assert_app_data!(
            r#"
                {
                    "metadata": {},
                    "backend": {
                        "hooks": {
                            "pre": [
                                {
                                    "target": "0x0000000000000000000000000000000000000000",
                                    "callData": "0x",
                                    "gasLimit": "0"
                                }
                            ]
                        }
                    }
                }
            "#,
            ProtocolAppData::default(),
        );
    }

    #[test]
    fn wrappers_are_rejected_for_all_recipients_and_wrapper_shapes() {
        for validator in [Validator::default(), Validator::permissive(8192)] {
            for address in [
                "0x0000000000000000000000000000000000000000",
                "0x0000000000000000000000000000000000000001",
            ] {
                for omittable in [false, true] {
                    for data in ["0x", "0xdeadbeef"] {
                        let document = serde_json::json!({"metadata": {"wrappers": [{
                            "address": address, "data": data, "isOmittable": omittable
                        }]}})
                        .to_string();
                        assert_eq!(
                            validator
                                .validate(document.as_bytes())
                                .unwrap_err()
                                .to_string(),
                            "wrappers are not supported"
                        );
                    }
                }
            }
            for document in [r#"{}"#, r#"{"metadata":{"wrappers":[]}}"#] {
                assert!(validator.validate(document.as_bytes()).is_ok());
            }
        }
    }

    #[test]
    fn wrapper_cache_detects_wrappers() {
        let cache = WrapperCache::new(100);
        let h = |b: u8| AppDataHash([b; 32]);

        assert!(!cache.has_wrappers(&h(1), None));
        assert!(!cache.has_wrappers(&h(2), Some("{}")));
        assert!(!cache.has_wrappers(&h(3), Some(r#"{"metadata": {}}"#)));
        assert!(!cache.has_wrappers(&h(4), Some(r#"{"metadata": {"wrappers": []}}"#)));
        assert!(cache.has_wrappers(
            &h(5),
            Some(r#"{"metadata": {"wrappers": [{"address": "0x0000000000000000000000000000000000000001", "data": "0x"}]}}"#),
        ));

        // Second call hits the cache
        assert!(cache.has_wrappers(&h(5), None));
    }

    #[test]
    fn misc() {
        let mut validator = Validator::default();

        let not_json = "hello world".as_bytes();
        let err = validator.validate(not_json).unwrap_err();
        dbg!(err);

        let not_object = "[]".as_bytes();
        let err = validator.validate(not_object).unwrap_err();
        dbg!(err);

        let object = "{}".as_bytes();
        let validated = validator.validate(object).unwrap();
        dbg!(validated.hash);

        let ok_no_metadata = r#"{"hello":"world"}"#.as_bytes();
        validator.validate(ok_no_metadata).unwrap();

        let bad_metadata = r#"{"hello":"world","metadata":[1]}"#.as_bytes();
        let err = validator.validate(bad_metadata).unwrap_err();
        dbg!(err);

        let ok_metadata = r#"{"hello":"world","metadata":{}}"#.as_bytes();
        validator.validate(ok_metadata).unwrap();

        validator.size_limit = 1;
        let size_limit = r#"{"hello":"world"}"#.as_bytes();
        let err = validator.validate(size_limit).unwrap_err();
        dbg!(err);
    }

    fn partner_fee_json(policy: &str) -> String {
        format!(
            r#"{{
                "metadata": {{
                    "partnerFee": {policy}
                }}
            }}"#
        )
    }

    #[test]
    fn volume_policy_accepted_token_blind_at_validate() {
        // validate() is token-blind: it accepts any Volume policy to the allowlisted
        // recipient (the 9999 upper bound is bounded downstream by max_partner_fee).
        // The token-pair-aware MINIMUM (10/1 bps) is enforced in the order validator,
        // which has the sell/buy tokens; this layer must not reject Volume on bps.
        let validator = Validator::default();
        for policy in [
            r#"{ "volumeBps": 9999, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#,
            r#"{ "volumeBps": 10, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#,
            // 0 bps is accepted HERE (token-blind); the order validator floors it.
            r#"{ "volumeBps": 0, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#,
        ] {
            let doc = partner_fee_json(policy);
            validator.validate(doc.as_bytes()).unwrap_or_else(|err| {
                panic!("Volume policy was rejected at validate(): {policy} ({err:?})");
            });
        }
    }

    #[test]
    fn surplus_and_price_improvement_rejected_for_allowlisted_recipient() {
        // Ophis charges a Volume fee only. Surplus/PriceImprovement partner fees to
        // an allowlisted recipient are rejected outright (they have no enforced lower
        // bound, so accepting them would reopen the fee-bypass via policy-switching).
        let validator = Validator::default();
        for policy in [
            r#"{ "surplusBps": 2500, "maxVolumeBps": 50, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#,
            r#"{ "surplusBps": 0, "maxVolumeBps": 0, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#,
            r#"{ "priceImprovementBps": 100, "maxVolumeBps": 50, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#,
        ] {
            let doc = partner_fee_json(policy);
            let err = validator.validate(doc.as_bytes()).unwrap_err();
            assert!(
                err.to_string().contains("must use the Volume policy"),
                "expected Volume-only rejection for {policy}, got: {err}"
            );
        }
    }

    #[test]
    fn surplus_rejected_even_within_an_array_of_otherwise_valid_fees() {
        let validator = Validator::default();
        let doc = partner_fee_json(
            r#"[
                { "volumeBps": 100, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" },
                { "surplusBps": 100, "maxVolumeBps": 50, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }
            ]"#,
        );
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string().contains("must use the Volume policy"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn recipient_allowlist_accepts_registered_safe_volume() {
        // The Ophis partner-fee Safe is the only registered recipient today; a Volume
        // policy with that recipient passes validate() (the bps floor is downstream).
        let validator = Validator::default();
        let doc = partner_fee_json(
            r#"{ "volumeBps": 100, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#,
        );
        validator.validate(doc.as_bytes()).unwrap_or_else(|err| {
            panic!("allowlisted recipient with Volume policy was rejected: ({err:?})");
        });
    }

    #[test]
    fn partner_fee_floor_is_token_pair_aware() {
        // Mirrors the frontend: same-chain stable pairs (both OP stablecoins) and
        // boosted pairs floor at 1 bp; everything else floors at the recipient base
        // rate (1 bp for the Ophis recipient). Keyed on on-chain token addresses
        // (non-spoofable), closing the prior 0-fee bypass.
        let usdc = address!("0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85");
        let usdt = address!("0x94b008aA00579c1307B0EF2c499aD98a8ce58e58");
        let dai = address!("0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1");
        let weth = address!("0x4200000000000000000000000000000000000006"); // volatile
        let r = OPHIS_PARTNER_FEE_RECIPIENT;

        // stable <-> stable => reduced floor
        assert_eq!(partner_fee_floor_bps(usdc, usdt, r), OPHIS_STABLE_VOLUME_FEE_BPS);
        assert_eq!(partner_fee_floor_bps(dai, usdc, r), OPHIS_STABLE_VOLUME_FEE_BPS);
        // any volatile leg => the non-stable floor (this is the bypass the floor closes)
        assert_eq!(partner_fee_floor_bps(weth, usdc, r), OPHIS_NON_STABLE_FLOOR_BPS);
        assert_eq!(partner_fee_floor_bps(usdc, weth, r), OPHIS_NON_STABLE_FLOOR_BPS);
        assert_eq!(partner_fee_floor_bps(weth, weth, r), OPHIS_NON_STABLE_FLOOR_BPS);
        // floor is never zero
        assert!(partner_fee_floor_bps(weth, usdc, r) >= OPHIS_STABLE_VOLUME_FEE_BPS);
    }

    #[test]
    fn stable_pair_classification_is_chain_aware() {
        let optimism_usdc = address!("0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85");
        let optimism_usdt = address!("0x94b008aA00579c1307B0EF2c499aD98a8ce58e58");
        let unichain_usdc = address!("0x078D782b760474a361dDA0AF3839290b0EF57AD6");
        let robinhood_usdg = address!("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
        let arc_usdc = address!("0x3600000000000000000000000000000000000000");
        let arc_eurc = address!("0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1");

        assert!(is_ophis_stable_pair(10, optimism_usdc, optimism_usdt));
        assert!(is_ophis_stable_pair(130, unichain_usdc, unichain_usdc));
        assert!(is_ophis_stable_pair(4663, robinhood_usdg, robinhood_usdg));
        assert!(is_ophis_stable_pair(5042, arc_usdc, arc_eurc));
        assert!(is_ophis_stable_pair(5042, arc_eurc, arc_usdc));
        assert!(!is_ophis_stable_pair(5042, arc_usdc, optimism_usdc));
        assert!(!is_ophis_stable_pair(10, arc_usdc, arc_eurc));
        assert!(!is_ophis_stable_pair(130, optimism_usdc, optimism_usdt));
        assert!(!is_ophis_stable_pair(4663, unichain_usdc, unichain_usdc));
        assert!(!is_ophis_stable_pair(1, optimism_usdc, optimism_usdt));
    }

    #[test]
    fn optimism_stablecoins_match_frontend_source_of_truth() {
        // The OP partner-fee floor charges 1 bp for stable-stable pairs using
        // OPTIMISM_STABLECOINS. The frontend charges the matching 1 bp rate using
        // its own OPTIMISM_STABLECOINS list (libs/common-const/src/tokens.ts). If
        // the frontend adds a stablecoin and this Rust set is not updated, the
        // ingress floor would reject legitimate 1 bp stable orders (floor stays at
        // the 10 bp default). This drift guard reads the frontend source of truth
        // and asserts the two sets are byte-for-byte identical.
        let ts_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../frontend/libs/common-const/src/tokens.ts"
        );
        let source = std::fs::read_to_string(ts_path).unwrap_or_else(|e| {
            panic!(
                "could not read frontend tokens.ts at {ts_path} ({e}); the OP \
                 stablecoin floor set must stay in sync with the frontend. If the \
                 frontend moved, update this path."
            )
        });

        // Isolate the `const OPTIMISM_STABLECOINS = [ ... ]` array literal.
        let marker = "const OPTIMISM_STABLECOINS = [";
        let start = source
            .find(marker)
            .expect("OPTIMISM_STABLECOINS array not found in frontend tokens.ts");
        let rest = &source[start + marker.len()..];
        let end = rest
            .find(']')
            .expect("unterminated OPTIMISM_STABLECOINS array in frontend tokens.ts");

        // Extract single-quoted 0x-addresses (42 chars incl. prefix), lowercased.
        let frontend: std::collections::BTreeSet<String> = rest[..end]
            .split('\'')
            .filter(|tok| tok.starts_with("0x") && tok.len() == 42)
            .map(str::to_lowercase)
            .collect();
        let backend: std::collections::BTreeSet<String> = OPTIMISM_STABLECOINS
            .iter()
            .map(|a| format!("{a:#x}"))
            .collect();

        assert_eq!(
            frontend, backend,
            "Optimism stablecoin floor set drifted from the frontend source of \
             truth. frontend={frontend:?} backend={backend:?}"
        );
    }

    #[test]
    fn recipient_allowlist_rejects_arbitrary_address() {
        // The exact recipient an attacker would inject in app-data.
        let validator = Validator::default();
        let doc = partner_fee_json(
            r#"{ "volumeBps": 100, "recipient": "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef" }"#,
        );
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string()
                .contains("is not a registered, active"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn recipient_allowlist_rejects_zero_address() {
        // 0x0 is not a fee-burn convention; reject it explicitly so misconfigured
        // partner integrations fail loud.
        let validator = Validator::default();
        let doc = partner_fee_json(
            r#"{ "volumeBps": 100, "recipient": "0x0000000000000000000000000000000000000000" }"#,
        );
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string()
                .contains("is not a registered, active"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn recipient_allowlist_rejects_any_violating_entry_in_array() {
        // Mixed array: one entry has an arbitrary recipient. Validator must
        // reject the whole document on the first violation, regardless of
        // other entries being well-formed.
        let validator = Validator::default();
        let doc = partner_fee_json(
            r#"[
                { "volumeBps": 100, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" },
                { "volumeBps": 100, "recipient": "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef" }
            ]"#,
        );
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string()
                .contains("is not a registered, active"),
            "unexpected error: {err}"
        );
    }

    /// A test recipient policy that registers an arbitrary third party at a
    /// chosen cap (mirrors what the live Postgres-backed registry produces).
    struct TestRegistryPolicy {
        recipient: Address,
        cap: u64,
    }

    impl RecipientPolicy for TestRegistryPolicy {
        fn allowed_volume_bps(&self, recipient: &Address) -> Option<u64> {
            // The Ophis Safe is always allowed (uncapped at validate), exactly
            // as the live registry composes it on top of the snapshot.
            if PARTNER_FEE_RECIPIENT_ALLOWLIST.contains(recipient) {
                return Some(OPHIS_VALIDATE_VOLUME_CEILING_BPS);
            }
            (recipient == &self.recipient).then_some(self.cap)
        }
    }

    const THIRD_PARTY: Address = address!("0xabababababababababababababababababababab");

    fn validator_with(policy: impl RecipientPolicy + 'static) -> Validator {
        Validator::new(8192, Arc::new(policy))
    }

    #[test]
    fn registered_third_party_within_cap_is_accepted() {
        // A registered, active third party at the 50 bps default cap: a Volume
        // fee at or below the cap validates.
        let validator = validator_with(TestRegistryPolicy {
            recipient: THIRD_PARTY,
            cap: 50,
        });
        for bps in [1u64, 25, 50] {
            let doc = partner_fee_json(&format!(
                r#"{{ "volumeBps": {bps}, "recipient": "{THIRD_PARTY:?}" }}"#
            ));
            validator
                .validate(doc.as_bytes())
                .unwrap_or_else(|err| panic!("{bps} bps within the 50 bps cap was rejected: {err}"));
        }
    }

    #[test]
    fn registered_third_party_over_cap_is_rejected() {
        // Above the registered per-partner cap: rejected. This is the ingress
        // bound that keeps the auto-activation worst case bounded (C3/F6).
        let validator = validator_with(TestRegistryPolicy {
            recipient: THIRD_PARTY,
            cap: 50,
        });
        let doc = partner_fee_json(&format!(
            r#"{{ "volumeBps": 51, "recipient": "{THIRD_PARTY:?}" }}"#
        ));
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string().contains("exceeds the registered cap"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn duplicate_entries_cannot_stack_past_the_per_partner_cap() {
        // Two 50 bps Volume entries to the SAME 50-bps-capped recipient sum to
        // 100 bps and must be rejected: the cap binds against the aggregate, not
        // per entry, so duplicate-entry stacking cannot exceed it.
        let validator = validator_with(TestRegistryPolicy {
            recipient: THIRD_PARTY,
            cap: 50,
        });
        let one = format!(r#"{{ "volumeBps": 50, "recipient": "{THIRD_PARTY:?}" }}"#);
        let doc = partner_fee_json(&format!("[{one},{one}]"));
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string().contains("aggregate partner fee"),
            "unexpected error: {err}"
        );

        // Two entries summing to exactly the cap (30 + 20) are accepted.
        let doc = partner_fee_json(&format!(
            r#"[{{ "volumeBps": 30, "recipient": "{THIRD_PARTY:?}" }},
                {{ "volumeBps": 20, "recipient": "{THIRD_PARTY:?}" }}]"#
        ));
        validator
            .validate(doc.as_bytes())
            .expect("entries summing to exactly the cap must be accepted");
    }

    #[test]
    fn unregistered_third_party_is_rejected_even_when_registry_has_others() {
        // A recipient the policy does not know is rejected, regardless of other
        // registered recipients (suspension produces the same None result).
        let validator = validator_with(TestRegistryPolicy {
            recipient: THIRD_PARTY,
            cap: 50,
        });
        let doc = partner_fee_json(
            r#"{ "volumeBps": 10, "recipient": "0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd" }"#,
        );
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string().contains("is not a registered, active"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn third_party_surplus_policy_is_rejected() {
        // Volume-only applies to third parties too: a Surplus fee to a
        // registered third party is rejected (no enforced lower bound).
        let validator = validator_with(TestRegistryPolicy {
            recipient: THIRD_PARTY,
            cap: 90,
        });
        let doc = partner_fee_json(&format!(
            r#"{{ "surplusBps": 20, "maxVolumeBps": 50, "recipient": "{THIRD_PARTY:?}" }}"#
        ));
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string().contains("must use the Volume policy"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn entry_cap_rejects_more_than_max_entries() {
        // More than MAX_PARTNER_FEE_ENTRIES fee entries is rejected even when
        // every recipient is allowlisted and every policy is Volume.
        let validator = Validator::default();
        let one = r#"{ "volumeBps": 10, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#;
        let doc = partner_fee_json(&format!("[{one},{one},{one},{one}]"));
        let err = validator.validate(doc.as_bytes()).unwrap_err();
        assert!(
            err.to_string().contains("exceeding the maximum"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn entry_cap_allows_exactly_max_entries() {
        let validator = Validator::default();
        let one = r#"{ "volumeBps": 10, "recipient": "0x858f0F5eE954846D47155F5203c04aF1819eCeF8" }"#;
        let doc = partner_fee_json(&format!("[{one},{one},{one}]"));
        validator
            .validate(doc.as_bytes())
            .expect("exactly MAX_PARTNER_FEE_ENTRIES entries must validate");
    }

    #[test]
    fn permissive_policy_accepts_any_recipient() {
        // Read paths use the permissive policy so stored orders always parse,
        // even for a recipient that would be rejected at ingress (e.g. after a
        // later suspension).
        let validator = Validator::permissive(8192);
        let doc = partner_fee_json(
            r#"{ "volumeBps": 100, "recipient": "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef" }"#,
        );
        validator
            .validate(doc.as_bytes())
            .expect("permissive policy must accept any recipient on read paths");
    }
}
