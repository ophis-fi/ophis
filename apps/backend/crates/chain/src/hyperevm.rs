//! Reviewed HyperEVM assets. Pool addresses and fee tiers belong to the solver.
use alloy_primitives::{Address, address};

pub const WRAPPED: Address = address!("5555555555555555555555555555555555555555");
pub const USDT0: Address = address!("b8ce59fc3717ada4c02eadf9682a9e934f625ebb");
pub const USDC: Address = address!("b88339cb7199b77e23db6e890353e22632ba630f");
pub const UBTC: Address = address!("9fdbda0a5e284c32744d2f17ee5c74b284993463");
pub const UETH: Address = address!("be6727b535545c67d5caa73dea54865b92cf7907");
pub const USOL: Address = address!("068f321fa8fb9f0d135f290ef6a3e2813e1c8a29");
pub const KHYPE: Address = address!("fd739d4e423301ce9385c1fb8850539d657c296d");
pub const UPUMP: Address = address!("27ec642013bcb3d80ca3706599d3cda04f6f4452");
pub const KNTQ: Address = address!("000000000000780555bd0bca3791f89f9542c2d6");
pub const PURR: Address = address!("9b498c3c8a0b8cd8ba1d9851d40d186f1872b44e");
pub const XAUT0: Address = address!("f4d9235269a96aadafc9adae454a0618ebe37949");
pub const USDHL: Address = address!("b50a96253abdf803d85efcdce07ad8becbc52bd5");
pub const USDH: Address = address!("111111a1a0667d36bd57c0a9f569b98057111111");
pub const USDE: Address = address!("5d3a1ff2b6bab83b63cd9ad0787074081a52ef34");
pub const USDM: Address = address!("e2d2959f89b6389deb624bf076fe7d9e5401f377");
pub const USDV: Address = address!("8c6eb3c8d1fddc752684274fb4a3eb98dbe9cd26");
pub const BEHYPE: Address = address!("d8fc8f0b03eba61f64d08b0bef69d80916e5dda9");
pub const LHYPE: Address = address!("5748ae796ae46a4f1348a1693de4b50560485562");
pub const DRV: Address = address!("9628bba16db41ea7fe1fd84f9ce53bc27c63f59b");
pub const NEST: Address = address!("07c57e32a3c29d5659bda1d3efc2e7bf004e3035");
pub const KITTEN: Address = address!("618275f8efe54c2afa87bfb9f210a52f0ff89364");
pub const SWAP: Address = address!("03832767bdf9a8ef007449942125ad605acfadb8");
pub const QONE: Address = address!("4f9e014f620d83b08342c8bdff3043fb2220b727");
pub const TREAD: Address = address!("d5ee1c81fe161e985dce6b90713c965f9979cf80");

// Reference sales are sized in each token's smallest units. Only the live
// proceeds enter pricing. Recalibrate on changes in decimals or depth.
pub const ASSETS: &[(Address, u128)] = &[
    (WRAPPED, 100_000_000_000_000_000),
    (USDT0, 100_000_000),
    (USDC, 100_000_000),
    (UBTC, 10_000),
    (UETH, 4_000_000_000_000_000),
    (USOL, 100_000_000),
    (KHYPE, 100_000_000_000_000_000),
    (UPUMP, 2_000_000_000),
    (KNTQ, 40_000_000_000_000_000_000),
    (PURR, 100_000_000_000_000_000_000),
    (XAUT0, 2_000),
    (USDHL, 10_000_000),
    (USDH, 10_000_000),
    (USDE, 10_000_000_000_000_000_000),
    (USDM, 10_000_000),
    (USDV, 10_000_000),
    (BEHYPE, 100_000_000_000_000_000),
    (LHYPE, 100_000_000_000_000_000),
    (DRV, 20_000_000_000_000_000_000),
    (NEST, 1_000_000_000_000_000_000_000),
    (KITTEN, 1_000_000_000_000_000_000_000),
    (SWAP, 500_000_000_000_000_000_000),
    (QONE, 400_000_000_000_000_000_000),
    (TREAD, 5_000_000_000_000_000_000),
];

pub fn reference_amount(token: Address) -> Option<u128> {
    ASSETS
        .iter()
        .find(|(asset, _)| *asset == token)
        .map(|(_, amount)| *amount)
}
