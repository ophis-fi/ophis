use {
    super::file,
    crate::domain::{dex, eth},
    serde::Deserialize,
    shared::hyperevm::{self as route, Group},
    std::path::Path,
};

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
struct File {
    chain_id: eth::ChainId,
    group: Group,
}

pub async fn load(path: &Path) -> (super::Config, Group) {
    let (base, file) = file::load::<File>(path).await;
    assert_eq!(file.chain_id, eth::ChainId::HyperEvm);
    assert_eq!(base.contracts.settlement, route::SETTLEMENT);
    assert_eq!(base.contracts.authenticator, route::AUTH);
    assert_eq!(base.wrapped_native, route::WRAPPED);
    assert_eq!(base.wrapped_native_balance_slot, 3);
    assert!(!base.internalize_interactions);
    assert!(base.output_guard.strict_output_simulation);
    assert_eq!(
        base.output_guard.strict_market_output_simulation,
        dex::MarketOutputSimulation::All
    );
    assert!(
        base.output_guard
            .market_output_simulation_min_native_value
            .is_zero()
    );
    (base, file.group)
}
