//! Exact-input swaps between listed chain 999 assets. WHYPE is the pool
//! representation of native HYPE, never the wallet payout.
use alloy::{
    primitives::{Address, U256, address},
    sol,
    sol_types::SolCall,
};
pub use chain::hyperevm::{USDC, USDT0, WRAPPED, reference_amount};
pub const SETTLEMENT: Address = address!("0864b65F1EFe752a699d119Ae0419E7331a8Bfce");
pub const AUTH: Address = address!("9eFDcC2770Af6837B285702d386D558BD1066BA8");
pub const MULTICALL: Address = address!("ca11bde05977b3631167028862be2a173976ca11");

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Venue {
    ProjectX,
    HyperSwap,
    Ramses,
    HybraV3,
    Ultrasolid,
    Kitten,
    HybraV4,
    Woofi,
    Nest,
    CurveBeHype,
}
use Venue::*;
mod markets;

// Curve StableSwap NG factory pool 37. Both calls go directly to the pool.
const CURVE_BEHYPE: Address = address!("2786cd87444bcef6362b1b683a923c13b30d692c");

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Pool(pub Venue, u32);

pub fn pools(a: Address, b: Address) -> &'static [Pool] {
    markets::MARKETS
        .iter()
        .find_map(|&(x, y, pools)| ((x == a && y == b) || (x == b && y == a)).then_some(pools))
        .unwrap_or_default()
}

pub const HUBS: [Address; 3] = [WRAPPED, USDC, USDT0];

#[derive(Clone, Copy, Debug)]
pub struct Leg {
    pub pool: Pool,
    pub sell: Address,
    pub buy: Address,
    pub input: U256,
}

impl Leg {
    pub fn calldata(self, min: U256, deadline: u64) -> Option<Vec<u8>> {
        self.pool
            .calldata(self.sell, self.buy, self.input, min, deadline)
    }
}

/// Each batch is bound to the exact leg order used in its Multicall.
#[derive(Default)]
pub struct Batch(Vec<Leg>);

impl Batch {
    /// Use the largest eligible first-leg output for each pool, even when
    /// another pool on the same pair can accept a larger input.
    pub fn add(
        &mut self,
        sell: Address,
        buy: Address,
        inputs: impl IntoIterator<Item = U256> + Clone,
        group: Option<Group>,
    ) {
        self.0.extend(
            pools(sell, buy)
                .iter()
                .copied()
                .filter(|pool| group.is_none_or(|g| g.routes().any(|venue| venue == pool.0)))
                .filter_map(|pool| {
                    let input = inputs
                        .clone()
                        .into_iter()
                        .filter(|&amount| markets::quote_fits(pool, sell, buy, amount))
                        .max()?;
                    Some(Leg {
                        pool,
                        sell,
                        buy,
                        input,
                    })
                }),
        );
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn reads(&self) -> Option<Vec<u8>> {
        if !(1..=24).contains(&self.0.len()) {
            return None;
        }
        Some(
            tryAggregateCall {
                requireSuccess: false,
                calls: self
                    .0
                    .iter()
                    .map(|leg| Read {
                        target: leg.pool.0.quoter(),
                        callData: leg.pool.quote(leg.sell, leg.buy, leg.input).into(),
                    })
                    .collect(),
            }
            .abi_encode(),
        )
    }

    pub fn outputs(&self, bytes: &[u8]) -> Option<Vec<(Leg, U256)>> {
        if bytes.len() > 16384 {
            return None;
        }
        let rows = tryAggregateCall::abi_decode_returns_validate(bytes).ok()?;
        if rows.len() != self.0.len() {
            return None;
        }
        Some(
            self.0
                .iter()
                .copied()
                .zip(rows)
                .filter_map(|(leg, row)| {
                    if !row.success {
                        return None;
                    }
                    Some((leg, leg.pool.0.output(&row.returnData, leg.input)?))
                })
                .collect(),
        )
    }
}

/// Match the entire call, including exact spend, tier, recipient and deadline.
pub fn swap_minimum(
    router: Address,
    data: &[u8],
    sell: Address,
    buy: Address,
    input: U256,
    now: u64,
) -> Option<U256> {
    let venue = router_venue(router)?;
    let word = |i: usize| {
        data.get(4 + i * 32..4 + (i + 1) * 32)
            .map(U256::from_be_slice)
    };
    let (min, deadline) = match venue {
        Woofi | CurveBeHype => (word(3)?, 0),
        HyperSwap => (word(5)?, 0),
        _ => {
            let i = venue.deadline_word()?;
            let expiry = u64::try_from(word(i)?).ok()?;
            if expiry <= now || expiry > now.saturating_add(120) {
                return None;
            }
            (word(i + 2)?, expiry)
        }
    };
    pools(sell, buy)
        .iter()
        .any(|pool| {
            pool.0 == venue
                && pool.calldata(sell, buy, input, min, deadline).as_deref() == Some(data)
        })
        .then_some(min)
}

pub fn approval(router: Address, amount: U256) -> Vec<u8> {
    words(0x095ea7b3, &[addr(router), amount])
}

pub const FIRST: &[Venue] = &[ProjectX, HyperSwap, Ramses, HybraV3, Ultrasolid];
pub const SECOND: &[Venue] = &[Kitten, HybraV4, Woofi, Nest];

pub fn pair(sell: Address, buy: Address) -> bool {
    sell != buy && reference_amount(sell).is_some() && reference_amount(buy).is_some()
}

pub fn router_venue(router: Address) -> Option<Venue> {
    Group::First
        .routes()
        .chain(Group::Second.routes())
        .find(|v| v.router() == Some(router))
}

fn words(selector: u32, args: &[U256]) -> Vec<u8> {
    let mut result = selector.to_be_bytes().to_vec();
    for x in args {
        result.extend(x.to_be_bytes::<32>());
    }
    result
}
fn addr(a: Address) -> U256 {
    U256::from_be_slice(a.as_slice())
}

impl Venue {
    // Official deployment registries and fork checks in infra/hyperevm-mainnet.
    pub fn router(self) -> Option<Address> {
        Some(match self {
            ProjectX => address!("1EbDFC75FfE3ba3de61E7138a3E8706aC841Af9B"),
            Nest => address!("aA26B8e5Cadd04430c32787eCC3AA325e99681e9"),
            HyperSwap => address!("6D99e7f6747AF2cDbB5164b6DD50e40D4fDe1e77"),
            Ramses => address!("76D91074B46fF76E04FE59a90526a40009943fd2"),
            HybraV3 => address!("7DB3D09fF3B398A771d0e2cdE8ac612941C9E801"),
            Ultrasolid => address!("A09C58F1EDdDEB568A1ed034a6901Ff2564Cf6E6"),
            Kitten => address!("4e73E421480a7E0C24fB3c11019254edE194f736"),
            HybraV4 => address!("bEc2Bf10B7172C8E5621569bD285E9adB1806426"),
            Woofi => address!("4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7"),
            CurveBeHype => CURVE_BEHYPE,
        })
    }

    pub fn quoter(self) -> Address {
        match self {
            Nest => address!("3963FDf7dEf43Fc93FE9f5Dd8eA1Da27A88910E7"),
            ProjectX => address!("239F11a7A3E08f2B8110D4CA9F6B95d4c8865258"),
            HyperSwap => address!("03a918028f22d9e1473b7959c927ad7425a45c7c"),
            Ramses => address!("403Bf94fe505cA0F0b1563C350B57dCeC8303ECd"),
            HybraV3 => address!("9AAa88ddd409C015F3ab3F557D3B138ec3cd66C0"),
            Ultrasolid => address!("b1F334c91d9fDF2AEced703463B68Ff6947821A0"),
            Kitten => address!("c58874216AFe47779ADED27B8AAd77E8Bd6eBEBb"),
            HybraV4 => address!("8CD6acfF822eE9E3240501b3CeDa64364791e4E2"),
            Woofi => address!("4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7"),
            CurveBeHype => CURVE_BEHYPE,
        }
    }

    pub fn direct(self, sell: Address, buy: Address) -> Option<Pool> {
        pools(sell, buy).iter().copied().find(|p| p.0 == self)
    }

    pub fn output(self, data: &[u8], input: U256) -> Option<U256> {
        let size = match self {
            Kitten | Nest => 192,
            Woofi | CurveBeHype => 32,
            _ => 128,
        };
        if data.len() != size {
            return None;
        }
        // Algebra reports the consumed input separately. This route requires a
        // full fill.
        if matches!(self, Kitten | Nest) && U256::from_be_slice(&data[32..64]) != input {
            return None;
        }
        let amount = U256::from_be_slice(&data[..32]);
        (!amount.is_zero()).then_some(amount)
    }

    /// ABI word after the function selector, shared by both settlement checks.
    pub fn deadline_word(self) -> Option<usize> {
        match self {
            Nest => Some(3),
            ProjectX | Ultrasolid | Kitten | Ramses | HybraV3 | HybraV4 => Some(4),
            HyperSwap | Woofi | CurveBeHype => None,
        }
    }
}
// The factory fixes coin 0 to WHYPE and coin 1 to beHYPE.
fn curve_index(token: Address) -> U256 {
    U256::from(u8::from(token == chain::hyperevm::BEHYPE))
}

impl Pool {
    pub fn quote(self, sell: Address, buy: Address, input: U256) -> Vec<u8> {
        let (s, b) = (addr(sell), addr(buy));
        match self.0 {
            Kitten | Nest => words(0xe94764c4, &[s, b, U256::ZERO, input, U256::ZERO]),
            Woofi => words(0xe94803f4, &[s, b, input]),
            CurveBeHype => words(0x5e0d443f, &[curve_index(sell), curve_index(buy), input]),
            Ramses | HybraV4 => words(0x9e7defe6, &[s, b, input, U256::from(self.1), U256::ZERO]),
            _ => words(0xc6a5026a, &[s, b, input, U256::from(self.1), U256::ZERO]),
        }
    }

    pub fn calldata(
        self,
        sell: Address,
        buy: Address,
        input: U256,
        min: U256,
        deadline: u64,
    ) -> Option<Vec<u8>> {
        if !pools(sell, buy).contains(&self) || input.is_zero() || min.is_zero() {
            return None;
        }
        let (s, b, r, z) = (addr(sell), addr(buy), addr(SETTLEMENT), U256::ZERO);
        Some(match self.0 {
            Nest => words(0xbc651188, &[s, b, r, U256::from(deadline), input, min, z]),
            HyperSwap => words(0x04e45aaf, &[s, b, U256::from(self.1), r, input, min, z]),
            Woofi => words(0x7dc20382, &[s, b, input, min, r, z]),
            CurveBeHype => words(
                0xddc1f59d,
                &[curve_index(sell), curve_index(buy), input, min, r],
            ),
            _ => {
                let selector = match self.0 {
                    Kitten => 0x1679c792,
                    ProjectX | HybraV3 | Ultrasolid => 0x414bf389,
                    _ => 0xa026383e,
                };
                words(
                    selector,
                    &[
                        s,
                        b,
                        U256::from(self.1),
                        r,
                        U256::from(deadline),
                        input,
                        min,
                        z,
                    ],
                )
            }
        })
    }
}

sol! {
    struct Read { address target; bytes callData; }
    struct ResultItem { bool success; bytes returnData; }
    function tryAggregate(bool requireSuccess, Read[] calls) external returns (ResultItem[] results);
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    First,
    Second,
}

impl Group {
    // Limit a solver to two reads at one block. The first solver also
    // compares routes through HYPE, the second tests stablecoin paths.
    pub fn hubs(self, sell: Address, buy: Address) -> impl Iterator<Item = Address> {
        let hubs: &[Address] = match self {
            Self::First => &[WRAPPED],
            Self::Second => &[USDC, USDT0],
        };
        hubs.iter()
            .copied()
            .filter(move |&hub| !pools(sell, hub).is_empty() && !pools(hub, buy).is_empty())
    }

    fn routes(self) -> impl Iterator<Item = Venue> {
        self.venues()
            .iter()
            .copied()
            .chain(matches!(self, Self::Second).then_some(CurveBeHype))
    }

    /// The original HYPE and USDT0 monitoring probe expects one result per
    /// venue.
    pub fn venues(self) -> &'static [Venue] {
        match self {
            Self::First => FIRST,
            Self::Second => SECOND,
        }
    }

    pub fn reads(self, sell: Address, buy: Address, input: U256) -> Vec<u8> {
        tryAggregateCall {
            requireSuccess: false,
            calls: self
                .venues()
                .iter()
                .filter_map(|v| {
                    Some(Read {
                        target: v.quoter(),
                        callData: v.direct(sell, buy)?.quote(sell, buy, input).into(),
                    })
                })
                .collect(),
        }
        .abi_encode()
    }

    pub fn outputs(self, bytes: &[u8], input: U256) -> Option<Vec<(Venue, Option<U256>)>> {
        if bytes.len() > 4096 {
            return None;
        }
        let results = tryAggregateCall::abi_decode_returns_validate(bytes).ok()?;
        if results.len() != self.venues().len() {
            return None;
        }
        Some(
            self.venues()
                .iter()
                .copied()
                .zip(results)
                .map(|(v, r)| {
                    (
                        v,
                        if r.success {
                            v.output(&r.returnData, input)
                        } else {
                            None
                        },
                    )
                })
                .collect(),
        )
    }

    pub fn best(self, bytes: &[u8], input: U256) -> Option<(Venue, U256)> {
        self.outputs(bytes, input)?
            .into_iter()
            .filter_map(|(v, value)| {
                v.router()?;
                Some((v, value?))
            })
            .max_by_key(|(_, amount)| *amount)
    }
}

/// First public gas authorization. Each signer has one root-owned append-only
/// journal shared by every release. Never infer a new budget from a balance.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum GasBudget {
    Settlement,
    Refund,
}

impl GasBudget {
    fn limits(self) -> (&'static str, Address, u64, u128) {
        match self {
            Self::Settlement => (
                "driver",
                address!("904a90cdF5088f912DFe17333213c50CD7F0a803"),
                3,
                2_500_000_000_000_000,
            ),
            Self::Refund => (
                "refunder",
                address!("5Ff730AcBA9cCe2B077cA9edA55136d35E6493ef"),
                0,
                3_750_000_000_000_000,
            ),
        }
    }

    pub async fn reserve(
        self,
        signer: Address,
        nonce: u64,
        gas: u64,
        price: u128,
        cancel: bool,
    ) -> anyhow::Result<()> {
        let (role, expected, _, _) = self.limits();
        anyhow::ensure!(signer == expected, "wrong HyperEVM gas account");
        let cost = u128::from(gas)
            .checked_mul(price)
            .ok_or_else(|| anyhow::anyhow!("invalid gas cost"))?;
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (role, cost, nonce, cancel);
            anyhow::bail!("protected HyperEVM signing requires the operator Mini");
        }
        // Both callers must await durable reservation before signing. Keep
        // the journal lock and sync_all off the runtime's worker threads.
        #[cfg(target_os = "macos")]
        tokio::task::spawn_blocking(move || {
            use std::os::{macos::fs::MetadataExt as _, unix::fs::MetadataExt as _};
            const UF_APPEND: u32 = 4;
            let path = format!("/Library/OphisHyperEVM-999/fees-v1-{role}");
            let file = std::fs::OpenOptions::new()
                .read(true)
                .append(true)
                .open(&path)?;
            let m = file.metadata()?;
            anyhow::ensure!(
                m.is_file()
                    && m.uid() == 0
                    && m.nlink() == 1
                    && m.mode() & 0o7777 == 0o444
                    && m.st_flags() & UF_APPEND != 0
                    && !std::fs::symlink_metadata(path)?.is_symlink(),
                "unprotected gas journal"
            );
            self.record(file, nonce, cost, cancel)
        })
        .await?
    }

    #[cfg(any(target_os = "macos", test))]
    fn record(
        self,
        mut file: std::fs::File,
        nonce: u64,
        cost: u128,
        cancel: bool,
    ) -> anyhow::Result<()> {
        use {
            anyhow::{Context, ensure},
            std::io::{Read, Write},
        };
        let (role, _, first, per_tx) = self.limits();
        ensure!((1..=per_tx).contains(&cost), "gas cost outside limits");
        file.try_lock()?;
        ensure!(file.metadata()?.len() <= 1_048_576, "gas journal full");
        let mut data = String::new();
        file.read_to_string(&mut data)?;
        let header = format!("ophis-999-v1 {role} {first} {per_tx}\n");
        let rows = data.strip_prefix(&header).context("wrong gas journal")?;
        ensure!(data.ends_with('\n'), "partial gas record");
        let (mut next, mut previous, mut left) = (first, 0, 2 * per_tx);
        for row in rows.split_terminator('\n') {
            let (n, amount) = row.split_once(' ').context("bad gas record")?;
            let n = n.parse::<u64>()?;
            let amount = amount.parse::<u128>()?;
            ensure!(
                row == format!("{n} {amount}") && (1..=per_tx).contains(&amount),
                "invalid gas record"
            );
            if n == next {
                next = next.checked_add(1).context("invalid nonce")?;
                previous = 0;
            } else {
                ensure!(
                    n >= first && Some(n) == next.checked_sub(1) && amount > previous,
                    "invalid gas history"
                );
            }
            left = left
                .checked_sub(amount - previous)
                .context("invalid gas total")?;
            previous = amount;
        }
        // Only one envelope per nonce can mine. Reserve the largest ceiling
        // before signing, including retries after a crash or a failed send.
        let replacement = nonce >= first && Some(nonce) == next.checked_sub(1);
        ensure!(nonce == next || replacement, "unexpected HyperEVM nonce");
        ensure!(
            !cancel || (self == Self::Settlement && replacement),
            "no settlement to cancel"
        );
        let extra = if replacement {
            cost.saturating_sub(previous)
        } else {
            cost
        };
        ensure!(extra <= left, "HyperEVM gas authorization exhausted");
        if extra != 0 {
            file.write_all(format!("{nonce} {cost}\n").as_bytes())?;
        }
        file.sync_all()?;
        Ok(())
    }
}

#[cfg(test)]
mod gas_tests {
    use {
        super::GasBudget,
        std::{
            fs::{File, OpenOptions},
            io::Write,
        },
    };

    #[test]
    fn hyperevm_journal_caps_survive_reopen_and_replacements() {
        for budget in [GasBudget::Settlement, GasBudget::Refund] {
            let (role, _, first, cap) = budget.limits();
            let path = std::env::temp_dir().join(format!("ophis-fees-{}", rand::random::<u128>()));
            let mut file = File::create_new(&path).unwrap();
            writeln!(file, "ophis-999-v1 {role} {first} {cap}").unwrap();
            let open = || {
                OpenOptions::new()
                    .read(true)
                    .append(true)
                    .open(&path)
                    .unwrap()
            };
            let reserve = |n, amount, cancel| budget.record(open(), n, amount, cancel);
            file.lock().unwrap();
            assert!(reserve(first, 1, false).is_err());
            drop(file);
            assert!(reserve(first + 1, 1, false).is_err());
            assert!(reserve(first, 1, true).is_err());
            assert!(reserve(first, cap + 1, false).is_err());
            assert!(reserve(first, 0, false).is_err());
            reserve(first, cap / 4, false).unwrap();
            reserve(first, cap / 2, false).unwrap();
            reserve(first, cap / 4, false).unwrap();
            assert_eq!(
                reserve(first, 1, true).is_ok(),
                budget == GasBudget::Settlement
            );
            reserve(first + 1, cap, false).unwrap();
            assert!(reserve(first, 1, false).is_err());
            assert!(reserve(first + 2, cap / 2 + 1, false).is_err());
            reserve(first + 2, cap / 2, false).unwrap();
            assert!(reserve(first + 3, 1, false).is_err());
            assert!(reserve(first + 2, cap, false).is_err());
            reserve(first + 2, 1, false).unwrap();
            let mut f = open();
            f.write_all(b"4 5").unwrap();
            assert!(reserve(first + 2, 1, false).is_err());
            writeln!(f).unwrap();
            assert!(reserve(first + 2, 1, false).is_err());
            std::fs::remove_file(path).unwrap();
        }
    }
}

#[cfg(test)]
mod tests {
    use {super::*, alloy::primitives::Bytes};
    #[test]
    fn market_routes_are_bounded_and_round_trip() {
        let amount = U256::from(10);
        let mut pairs = std::collections::HashSet::new();
        for &(sell, buy, entries) in markets::MARKETS {
            assert!(pair(sell, buy) && pairs.insert((sell.min(buy), sell.max(buy))));
            assert!(!entries.is_empty());
            for (i, &pool) in entries.iter().enumerate() {
                assert!(!entries[..i].contains(&pool));
                let router = pool.0.router().unwrap();
                for (a, b) in [(sell, buy), (buy, sell)] {
                    let mut data = pool.calldata(a, b, amount, U256::ONE, 90).unwrap();
                    let check = |data: &[u8]| swap_minimum(router, data, a, b, amount, 1);
                    assert_eq!(check(&data), Some(U256::ONE));
                    let receiver = data
                        .windows(20)
                        .position(|w| w == SETTLEMENT.as_slice())
                        .unwrap();
                    data[receiver] ^= 1;
                    assert!(check(&data).is_none());
                }
            }
        }
        let assets = chain::hyperevm::ASSETS;
        let mut seen = std::collections::HashSet::new();
        for &(sell, size) in assets {
            assert!(size > 0 && seen.insert(sell));
            for &(buy, _) in assets {
                if sell == buy {
                    continue;
                }
                let mut covered = false;
                for g in [Group::First, Group::Second] {
                    let mut first = Batch::default();
                    let mut last = Batch::default();
                    first.add(sell, buy, [amount], Some(g));
                    for hub in g.hubs(sell, buy) {
                        first.add(sell, hub, [amount], None);
                        last.add(hub, buy, [amount], None);
                    }
                    covered |= !first.0.is_empty();
                    for batch in [first, last] {
                        if !batch.0.is_empty() {
                            assert!(batch.reads().is_some(), "{sell} to {buy}");
                        }
                    }
                }
                assert!(covered, "{sell} to {buy}");
            }
        }
    }

    #[test]
    fn curve_binds_indices_to_the_single_approved_pool() {
        use chain::hyperevm::BEHYPE;
        let x = U256::from(100);
        let y = U256::from(90);
        for (sell, buy, i, j) in [(WRAPPED, BEHYPE, 0, 1), (BEHYPE, WRAPPED, 1, 0)] {
            let mut batch = Batch::default();
            batch.add(sell, buy, [x], Some(Group::Second));
            let pool = batch
                .0
                .iter()
                .find(|leg| leg.pool.0 == CurveBeHype)
                .unwrap()
                .pool;
            let (i, j) = (U256::from(i), U256::from(j));
            assert_eq!(pool.quote(sell, buy, x), words(0x5e0d443f, &[i, j, x]));
            let data = words(0xddc1f59d, &[i, j, x, y, addr(SETTLEMENT)]);
            let check = |a, b| swap_minimum(CURVE_BEHYPE, &data, a, b, x, 0);
            assert_eq!(check(sell, buy), Some(y));
            assert!(check(buy, sell).is_none());
            assert!(check(WRAPPED, USDT0).is_none());
        }
    }

    #[test]
    fn thin_pools_cannot_starve_other_routes() {
        use chain::hyperevm::{BEHYPE, KHYPE, LHYPE, NEST, TREAD, USDE, USDH};
        let quotes = |sell, buy, input: u128| {
            let mut batch = Batch::default();
            batch.add(sell, buy, [U256::from(input)], None);
            batch
        };
        for (sell, buy) in [(WRAPPED, BEHYPE), (BEHYPE, WRAPPED)] {
            assert_eq!(quotes(sell, buy, 100_000_000_000_000_000).0.len(), 4);
            let large = quotes(sell, buy, 10_000_000_000_000_000_000);
            assert_eq!(large.0.len(), 2);
            assert_eq!(large.0[0].pool, Pool(ProjectX, 3000));
            assert_eq!(large.0[1].pool, Pool(CurveBeHype, 0));
        }
        // Both Nest directions exceeded the gas budget at block 55391560.
        for (sell, buy) in [(WRAPPED, USDH), (USDH, WRAPPED)] {
            assert!(pools(sell, buy).contains(&Pool(ProjectX, 3000)));
            assert!(!pools(sell, buy).contains(&Pool(Nest, 0)));
        }
        assert_eq!(quotes(USDH, USDT0, 10_000_000).0.len(), 1);
        assert!(!quotes(USDT0, USDC, 700_000_000).is_empty());
        for (sell, buy, cap) in [
            (WRAPPED, LHYPE, 800_000_000_000_000_000),
            (LHYPE, WRAPPED, 1_000_000_000_000_000_000),
            (WRAPPED, TREAD, 1_000_000_000_000_000_000),
            (TREAD, WRAPPED, 40_000_000_000_000_000_000),
            (NEST, KHYPE, 20_000_000_000_000_000_000_000),
            (USDH, USDT0, 150_000_000),
            (USDC, USDE, 150_000_000),
            (USDE, USDC, 150_000_000_000_000_000_000),
        ] {
            assert_eq!(
                quotes(sell, buy, cap).0.len(),
                quotes(sell, buy, cap + 1).0.len() + 1
            );
        }
    }

    #[test]
    fn second_hop_takes_the_largest_input_each_pool_can_quote() {
        use chain::hyperevm::USDH;
        let mut batch = Batch::default();
        batch.add(
            USDT0,
            USDH,
            [6_999_999, 7_000_001, 6_000_000].map(U256::from),
            None,
        );
        assert_eq!(batch.0.len(), 3);
        for leg in batch.0 {
            let expected = if leg.pool.0 == ProjectX {
                7_000_001
            } else {
                6_999_999
            };
            assert_eq!(leg.input, U256::from(expected));
        }
    }

    #[test]
    fn batch_keeps_quotes_bound_to_original_leg() {
        let mut batch = Batch::default();
        for buy in [USDT0, USDC] {
            batch.add(WRAPPED, buy, [U256::from(3)], Some(Group::First));
        }
        let mut rows = vec![
            ResultItem {
                success: false,
                returnData: Bytes::new()
            };
            batch.0.len()
        ];
        let response = |rows: &Vec<_>| tryAggregateCall::abi_encode_returns(rows);
        let last = rows.last_mut().unwrap();
        last.success = true;
        last.returnData = U256::ONE.to_be_bytes::<32>().repeat(4).into();
        let results = batch.outputs(&response(&rows)).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].0.buy, USDC);
        rows.remove(0);
        assert!(batch.outputs(&response(&rows)).is_none());
        assert!(batch.outputs(&[0; 16_385]).is_none());
    }

    #[test]
    fn hyperevm_algebra_requires_the_whole_input() {
        let mut data = [0; 192];
        data[31] = 100;
        data[63] = 9;
        for venue in [Kitten, Nest] {
            assert_eq!(venue.output(&data, U256::from(9)), Some(U256::from(100)));
            assert_eq!(venue.output(&data, U256::from(10)), None);
        }
    }

    #[test]
    fn hyperevm_groups_choose_the_best_full_fill_and_reject_malformed_results() {
        let input = U256::from(10);
        for group in [Group::First, Group::Second] {
            let calls =
                tryAggregateCall::abi_decode_validate(&group.reads(WRAPPED, USDT0, U256::from(10)))
                    .unwrap();
            assert!(!calls.requireSuccess);
            assert_eq!(calls.calls.len(), group.venues().len());
            let mut rows: Vec<_> = group
                .venues()
                .iter()
                .map(|&v| {
                    let mut data = vec![
                        0;
                        match v {
                            Kitten | Nest => 192,
                            Woofi | CurveBeHype => 32,
                            _ => 128,
                        }
                    ];
                    data[31] = match v {
                        ProjectX | Nest => 255,
                        Ultrasolid => 254,
                        _ => 42,
                    };
                    if matches!(v, Kitten | Nest) {
                        data[63] = 10;
                    }
                    ResultItem {
                        success: true,
                        returnData: Bytes::from(data),
                    }
                })
                .collect();
            let encode = |items: &Vec<ResultItem>| tryAggregateCall::abi_encode_returns(items);
            let winner = match group {
                Group::First => ProjectX,
                Group::Second => Nest,
            };
            assert_eq!(
                group.best(&encode(&rows), input),
                Some((winner, U256::from(255)))
            );
            if winner == Nest {
                assert_eq!(
                    group.best(&encode(&rows), input + U256::ONE).unwrap().1,
                    U256::from(42)
                );
            } else {
                for (venue, row) in group.venues().iter().zip(&mut rows) {
                    row.success = *venue != ProjectX;
                }
                assert_eq!(
                    group.best(&encode(&rows), input),
                    Some((Ultrasolid, U256::from(254)))
                );
            }
            assert_eq!(
                group.outputs(&encode(&rows), input).unwrap().len(),
                rows.len()
            );
            assert!(group.best(&[0; 12], input).is_none());
            rows.iter_mut().for_each(|r| r.success = false);
            assert!(group.best(&encode(&rows), input).is_none());
            rows.pop();
            assert!(group.outputs(&encode(&rows), input).is_none());
        }
        assert!(!pair(WRAPPED, WRAPPED));
        assert!(!pair(USDT0, Address::ZERO));
        for &v in FIRST.iter().chain(SECOND) {
            assert_eq!(router_venue(v.router().unwrap()), Some(v));
            if v.router() != Some(v.quoter()) {
                assert!(router_venue(v.quoter()).is_none());
            }
        }
        assert!(Ramses.output(&[1; 32], input).is_none());
    }
}
