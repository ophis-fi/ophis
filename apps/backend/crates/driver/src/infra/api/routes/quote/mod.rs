use {
    crate::infra::{
        api::{Error, State, extract::LoggingQuery},
        observe,
    },
    tracing::Instrument,
};

mod dto;

pub use dto::OrderError;

pub(in crate::infra::api) fn quote(router: axum::Router<State>) -> axum::Router<State> {
    router.route("/quote", axum::routing::get(route))
}

async fn route(
    state: axum::extract::State<State>,
    headers: axum::http::HeaderMap,
    LoggingQuery(order): LoggingQuery<dto::Order>,
) -> Result<axum::Json<dto::Quote>, (axum::http::StatusCode, axum::Json<Error>)> {
    let handle_request = async {
        let order = order.into_domain();
        observe::quoting(&order);
        let quote = order
            .quote(
                state.eth(),
                state.solver(),
                state.liquidity(),
                state.tokens(),
                &state.competition().risk_detector,
            )
            .await;
        observe::quoted(state.solver().name(), &order, &quote);
        Ok(axum::response::Json(dto::Quote::new(quote?)))
    };

    let task = handle_request
        .instrument(tracing::info_span!("/quote", solver = %state.solver().name()));
    match headers
        .get("X-Ophis-Quote")
        .and_then(|h| h.to_str().ok())
        .filter(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .and_then(|s| u128::from_str_radix(s, 16).ok())
    {
        Some(batch) => crate::infra::solver::QUOTE_BATCH.scope(batch, task).await,
        None => task.await,
    }
}
