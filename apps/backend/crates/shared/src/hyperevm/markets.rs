//! Direct pools with two-way exact-input quotes. The last field is the fee
//! or tick spacing expected by that venue. No external pool address is trusted.
use {
    super::{Pool, Venue::*},
    alloy::primitives::{Address, U256},
    chain::hyperevm::*,
};

#[rustfmt::skip]
pub(super) const MARKETS: &[(Address, Address, &[Pool])] = &[
    (WRAPPED, USDT0, &[Pool(HybraV3, 2500), Pool(HybraV4, 50), Pool(HyperSwap, 500), Pool(Kitten, 0), Pool(Nest, 0), Pool(ProjectX, 500), Pool(ProjectX, 3000), Pool(Ramses, 10), Pool(Ultrasolid, 500), Pool(Woofi, 0)]),
    (WRAPPED, USDC, &[Pool(HybraV4, 50), Pool(HyperSwap, 3000), Pool(Kitten, 0), Pool(Nest, 0), Pool(ProjectX, 500), Pool(ProjectX, 3000), Pool(Ramses, 5), Pool(Woofi, 0)]),
    (WRAPPED, UBTC, &[Pool(HybraV4, 50), Pool(HyperSwap, 3000), Pool(Kitten, 0), Pool(Nest, 0), Pool(ProjectX, 3000), Pool(Ramses, 100), Pool(Woofi, 0)]),
    (WRAPPED, UETH, &[Pool(HyperSwap, 3000), Pool(Kitten, 0), Pool(Nest, 0), Pool(ProjectX, 3000), Pool(Ramses, 5), Pool(Woofi, 0)]),
    (WRAPPED, USOL, &[Pool(HyperSwap, 3000), Pool(Nest, 0), Pool(ProjectX, 3000)]),
    (WRAPPED, KHYPE, &[Pool(HybraV3, 100), Pool(HybraV4, 1), Pool(HyperSwap, 100), Pool(Kitten, 0), Pool(Nest, 0), Pool(ProjectX, 100), Pool(ProjectX, 3000), Pool(Ramses, 1)]),
    (WRAPPED, UPUMP, &[Pool(HybraV4, 50), Pool(HyperSwap, 3000), Pool(Nest, 0), Pool(ProjectX, 3000), Pool(Ramses, 50)]),
    (WRAPPED, KNTQ, &[Pool(Nest, 0), Pool(ProjectX, 10000)]),
    (WRAPPED, PURR, &[Pool(HybraV4, 50), Pool(HyperSwap, 3000), Pool(Nest, 0), Pool(ProjectX, 3000), Pool(Ramses, 5)]),
    (WRAPPED, XAUT0, &[Pool(ProjectX, 3000)]),
    (WRAPPED, USDHL, &[Pool(HyperSwap, 3000), Pool(ProjectX, 3000)]),
    (WRAPPED, USDH, &[Pool(ProjectX, 3000)]),
    (WRAPPED, USDE, &[Pool(HyperSwap, 3000)]),
    (WRAPPED, USDM, &[Pool(HybraV3, 2500), Pool(HybraV4, 50)]),
    (WRAPPED, USDV, &[Pool(Nest, 0)]),
    (WRAPPED, BEHYPE, &[Pool(HybraV3, 100), Pool(HyperSwap, 100), Pool(ProjectX, 3000), Pool(CurveBeHype, 0)]),
    (WRAPPED, LHYPE, &[Pool(HyperSwap, 100), Pool(Kitten, 0), Pool(ProjectX, 100), Pool(ProjectX, 3000)]),
    (WRAPPED, DRV, &[Pool(Nest, 0)]),
    (WRAPPED, NEST, &[Pool(Nest, 0)]),
    (WRAPPED, KITTEN, &[Pool(Kitten, 0)]),
    (WRAPPED, SWAP, &[Pool(HyperSwap, 3000)]),
    (WRAPPED, QONE, &[Pool(HyperSwap, 3000), Pool(Nest, 0)]),
    (WRAPPED, TREAD, &[Pool(Kitten, 0), Pool(Nest, 0)]),
    (USDT0, USDC, &[Pool(HybraV3, 100), Pool(HybraV4, 1), Pool(HyperSwap, 100), Pool(Kitten, 0), Pool(Nest, 0), Pool(ProjectX, 100), Pool(Ramses, 1), Pool(Ultrasolid, 100), Pool(Woofi, 0)]),
    (USDT0, UBTC, &[Pool(HyperSwap, 3000), Pool(ProjectX, 500), Pool(Woofi, 0)]),
    (USDT0, UETH, &[Pool(HyperSwap, 3000), Pool(ProjectX, 3000), Pool(Woofi, 0)]),
    (USDT0, KHYPE, &[Pool(ProjectX, 3000), Pool(Ultrasolid, 3000)]),
    (USDT0, UPUMP, &[Pool(Kitten, 0), Pool(ProjectX, 3000)]),
    (USDT0, XAUT0, &[Pool(HyperSwap, 3000), Pool(ProjectX, 500), Pool(Ramses, 10)]),
    (USDT0, USDHL, &[Pool(HybraV4, 1), Pool(HyperSwap, 100), Pool(ProjectX, 100), Pool(Ultrasolid, 100)]),
    (USDT0, USDH, &[Pool(HybraV4, 1), Pool(ProjectX, 100), Pool(Ultrasolid, 100)]),
    (USDT0, USDE, &[Pool(HyperSwap, 100), Pool(ProjectX, 100)]),
    (USDC, UBTC, &[Pool(Nest, 0), Pool(ProjectX, 3000), Pool(Ramses, 10), Pool(Woofi, 0)]),
    (USDC, UETH, &[Pool(Nest, 0), Pool(ProjectX, 3000), Pool(Ramses, 5), Pool(Woofi, 0)]),
    (USDC, USOL, &[Pool(Ramses, 50)]),
    (USDC, UPUMP, &[Pool(Ramses, 5)]),
    (USDC, KNTQ, &[Pool(Nest, 0), Pool(ProjectX, 10000)]),
    (USDC, PURR, &[Pool(Ramses, 5)]),
    (USDC, XAUT0, &[Pool(ProjectX, 3000)]),
    (USDC, USDE, &[Pool(ProjectX, 100)]),
    (USDC, USDM, &[Pool(HybraV4, 1)]),
    (USDC, USDV, &[Pool(Nest, 0)]),
    (USDC, DRV, &[Pool(Nest, 0)]),
    (USDC, NEST, &[Pool(Nest, 0)]),
    (UBTC, UETH, &[Pool(HybraV3, 2500), Pool(HybraV4, 50), Pool(HyperSwap, 3000), Pool(Nest, 0), Pool(ProjectX, 3000), Pool(Ramses, 10), Pool(Woofi, 0)]),
    (UBTC, USOL, &[Pool(ProjectX, 3000)]),
    (UBTC, KHYPE, &[Pool(HybraV4, 50), Pool(ProjectX, 3000)]),
    (UBTC, XAUT0, &[Pool(ProjectX, 3000)]),
    (UETH, USOL, &[Pool(ProjectX, 3000)]),
    (UETH, KHYPE, &[Pool(HybraV4, 50), Pool(ProjectX, 3000)]),
    (USOL, KHYPE, &[Pool(ProjectX, 3000)]),
    (KHYPE, UPUMP, &[Pool(ProjectX, 3000)]),
    (KHYPE, KNTQ, &[Pool(Nest, 0)]),
    (KHYPE, LHYPE, &[Pool(HyperSwap, 100), Pool(ProjectX, 500)]),
    (KHYPE, NEST, &[Pool(Nest, 0)]),
    (KNTQ, PURR, &[Pool(ProjectX, 3000)]),
    (KNTQ, NEST, &[Pool(Nest, 0)]),
];

// Crossing empty ticks on these pools used up to 26M gas per quote and
// starved the rest of the batch. Re-probe both directions before increasing
// an individual pool's ceiling (sell-token atoms). Other pools stay eligible.
pub(super) fn quote_fits(pool: Pool, sell: Address, buy: Address, input: U256) -> bool {
    let pair = |a, b| (sell == a && buy == b) || (sell == b && buy == a);
    let cap: u128 = match pool {
        // Larger inputs returned partial fills after costly tick scans at block 55391560.
        Pool(Kitten, 0) if sell == WRAPPED && buy == LHYPE => 800_000_000_000_000_000,
        Pool(Kitten, 0) if sell == LHYPE && buy == WRAPPED => 1_000_000_000_000_000_000,
        Pool(Kitten, 0) if sell == WRAPPED && buy == TREAD => 1_000_000_000_000_000_000,
        Pool(Kitten, 0) if sell == TREAD && buy == WRAPPED => 40_000_000_000_000_000_000,
        Pool(Nest, 0) if sell == NEST && buy == KHYPE => 20_000_000_000_000_000_000_000,
        Pool(HybraV3 | HyperSwap, 100) if pair(WRAPPED, BEHYPE) => 100_000_000_000_000_000,
        Pool(HybraV4, 1) | Pool(Ultrasolid, 100) if pair(USDT0, USDH) => 7_000_000,
        Pool(HybraV3 | Ultrasolid, 100) if pair(USDT0, USDC) => 60_000_000,
        Pool(HybraV4, 1) | Pool(Ultrasolid, 100) if pair(USDT0, USDHL) => 60_000_000,
        // Project X stayed below 250k quote gas at 200 tokens on block 55404743.
        Pool(ProjectX, 100) if sell == USDH && buy == USDT0 => 150_000_000,
        Pool(ProjectX, 100) if sell == USDC && buy == USDE => 150_000_000,
        Pool(ProjectX, 100) if sell == USDE && buy == USDC => 150_000_000_000_000_000_000,
        Pool(ProjectX, 500) if sell == XAUT0 && buy == USDT0 => 18_000,
        Pool(ProjectX, 500) if pair(KHYPE, LHYPE) => 900_000_000_000_000_000,
        _ => return true,
    };
    input <= U256::from(cap)
}
