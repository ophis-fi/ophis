use {super::Response, tracing::Instrument};

mod dto;

use {crate::domain::solver::Solver, std::sync::Arc};

pub async fn solve(
    state: axum::extract::State<Arc<Solver>>,
    headers: axum::http::HeaderMap,
    axum::extract::Json(auction): axum::extract::Json<dto::Auction>,
) -> (
    axum::http::StatusCode,
    axum::response::Json<Response<dto::SolverResponse>>,
) {
    let handle_request = async {
        let auction = match dto::auction::into_domain(auction) {
            Ok(value) => value,
            Err(err) => {
                tracing::warn!(?err, "invalid auction");
                return (
                    axum::http::StatusCode::BAD_REQUEST,
                    axum::response::Json(Response::Err(err)),
                );
            }
        };

        let auction_id = auction.id;
        let solve = state
            .solve(auction)
            .instrument(tracing::info_span!("auction", id = %auction_id));
        let solutions = match headers
            .get("X-Ophis-Block")
            .and_then(|h| serde_json::from_slice(h.as_bytes()).ok())
        {
            Some(block) => crate::infra::dex::hyperevm::BLOCK.scope(block, solve).await,
            None => solve.await,
        };

        tracing::trace!(?auction_id, ?solutions);

        let solutions = dto::solution::from_domain(&solutions);
        (
            axum::http::StatusCode::OK,
            axum::response::Json(Response::Ok(solutions)),
        )
    };

    handle_request
        .instrument(tracing::info_span!("/solve"))
        .await
}
