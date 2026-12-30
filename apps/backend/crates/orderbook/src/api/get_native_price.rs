use {
    crate::api::{AppState, PriceEstimationErrorWrapper},
    alloy::primitives::Address,
    axum::{
        extract::{Path, State},
        response::{IntoResponse, Json, Response},
    },
    model::{order::BUY_ETH_ADDRESS, quote::NativeTokenPrice},
    price_estimation::PriceEstimationError,
    shared::hyperevm::{USDT0, WRAPPED},
    std::sync::Arc,
};

pub async fn get_native_price_handler(
    State(state): State<Arc<AppState>>,
    Path(token): Path<Address>,
) -> Response {
    // Keep arbitrary token probes from consuming the two HyperEVM drivers' RPC budget.
    if state.contracts.chain_id == 999 && ![BUY_ETH_ADDRESS, WRAPPED, USDT0].contains(&token) {
        return PriceEstimationErrorWrapper(PriceEstimationError::UnsupportedToken {
            token,
            reason: "outside the supported HyperEVM pair".into(),
        })
        .into_response();
    }
    state
        .native_price_estimator
        .estimate_native_price(token, state.quote_timeout)
        .await
        .map(|price| Json(NativeTokenPrice { price }))
        .map_err(PriceEstimationErrorWrapper)
        .into_response()
}
