//! Chain 999 direct swaps. Only a fixed HYPE/USDT0 pair and an exact-input
//! router call are eligible. WHYPE never replaces the user's native payout.
use alloy::{
    primitives::{Address, U256, address},
    sol,
    sol_types::SolCall,
};

pub const WRAPPED: Address = address!("5555555555555555555555555555555555555555");
pub const USDT0: Address = address!("B8CE59FC3717ada4C02eaDF9682A9e934F625ebb");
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
}
use Venue::*;
pub const FIRST: &[Venue] = &[ProjectX, HyperSwap, Ramses, HybraV3, Ultrasolid];
pub const SECOND: &[Venue] = &[Kitten, HybraV4, Woofi, Nest];

pub fn pair(sell: Address, buy: Address) -> bool {
    (sell == WRAPPED && buy == USDT0) || (sell == USDT0 && buy == WRAPPED)
}

pub fn router_venue(router: Address) -> Option<Venue> {
    FIRST
        .iter()
        .chain(SECOND)
        .copied()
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
        }
    }

    fn tier(self) -> U256 {
        U256::from(match self {
            HyperSwap | ProjectX | Ultrasolid => 500,
            HybraV3 => 2500,
            Ramses => 10,
            HybraV4 => 50,
            Kitten | Woofi | Nest => 0,
        })
    }

    pub fn quote(self, sell: Address, buy: Address, input: U256) -> Vec<u8> {
        let (s, b) = (addr(sell), addr(buy));
        match self {
            Kitten | Nest => words(0xe94764c4, &[s, b, U256::ZERO, input, U256::ZERO]),
            Woofi => words(0xe94803f4, &[s, b, input]),
            Ramses | HybraV4 => words(0x9e7defe6, &[s, b, input, self.tier(), U256::ZERO]),
            _ => words(0xc6a5026a, &[s, b, input, self.tier(), U256::ZERO]),
        }
    }

    pub fn output(self, data: &[u8], input: U256) -> Option<U256> {
        let size = match self {
            Kitten | Nest => 192,
            Woofi => 32,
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
            HyperSwap | Woofi => None,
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
        if !pair(sell, buy) || input.is_zero() || min.is_zero() {
            return None;
        }
        let (s, b, r, z) = (addr(sell), addr(buy), addr(SETTLEMENT), U256::ZERO);
        Some(match self {
            Nest => words(0xbc651188, &[s, b, r, U256::from(deadline), input, min, z]),
            HyperSwap => words(0x04e45aaf, &[s, b, self.tier(), r, input, min, z]),
            Woofi => words(0x7dc20382, &[s, b, input, min, r, z]),
            _ => {
                let selector = match self {
                    Kitten => 0x1679c792,
                    ProjectX | HybraV3 | Ultrasolid => 0x414bf389,
                    _ => 0xa026383e,
                };
                words(
                    selector,
                    &[s, b, self.tier(), r, U256::from(deadline), input, min, z],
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
                .map(|v| Read {
                    target: v.quoter(),
                    callData: v.quote(sell, buy, input).into(),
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
                            Woofi => 32,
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
