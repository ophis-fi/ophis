use {
    super::post_order::{AppDataValidationErrorWrapper, PartialValidationErrorWrapper},
    crate::{
        api::{ApiMetrics, AppState, error, rich_error},
        quoter::OrderQuoteError,
    },
    axum::{
        Json,
        extract::State,
        response::{IntoResponse, Response},
    },
    model::quote::{OrderQuoteRequest, PriceQuality},
    price_estimation::PriceEstimationError,
    reqwest::StatusCode,
    shared::order_quoting::CalculateQuoteError,
    std::{sync::Arc, time::Duration},
    tokio::time::{Instant, timeout_at},
};

pub async fn post_quote_handler(
    State(state): State<Arc<AppState>>,
    Json(request): Json<OrderQuoteRequest>,
) -> Response {
    if state.contracts.chain_id == 999
        && let Some(pause) = hyperevm_fee_pause(state.current_block_stream.borrow().base_fee)
    {
        return pause;
    }
    let calculate = || state.quotes.calculate_quote(&request);
    let result = if state.contracts.chain_id == 999 && request.price_quality != PriceQuality::Fast {
        let budget = request
            .timeout
            .unwrap_or(state.quote_timeout)
            .min(state.quote_timeout);
        refresh_unverified(
            budget,
            || state.current_block_stream.borrow().number,
            calculate,
        )
        .await
    } else {
        calculate().await
    };
    result
        .map(Json)
        .inspect_err(|err| tracing::warn!(%err, ?request, "post_quote error"))
        .into_response()
}

// Admission requires the refund cap to cover a 12.5% increase and the tip
// in pilot.py. Skip both solver requests when the verified header rules it out.
fn hyperevm_fee_pause(base_fee: u64) -> Option<Response> {
    const REFUND_CAP: u64 = 1_500_000_000;
    const REFUND_TIP: u64 = 1_000_000;
    let max_base = (REFUND_CAP - REFUND_TIP) * 8 / 9;
    (!(1..=max_base).contains(&base_fee)).then(|| {
        super::retryable_upstream_reply(
            "InternalServiceError",
            "HyperEVM gas is unavailable or above the refund limit. Retry later.",
        )
    })
}

// A pool can move between quote and simulation. Reprice once on a newer
// verified block within the original timeout. This never retries an order.
async fn refresh_unverified<T, F: Future<Output = Result<T, OrderQuoteError>>>(
    budget: Duration,
    height: impl Fn() -> u64,
    calculate: impl Fn() -> F,
) -> Result<T, OrderQuoteError> {
    let start = Instant::now();
    let block = height();
    let first = calculate().await;
    if matches!(
        first,
        Err(OrderQuoteError::CalculateQuote(
            CalculateQuoteError::QuoteNotVerified
        ))
    ) && height() > block
        && start.elapsed() < budget
    {
        tracing::info!(block, "refreshing an unverified HyperEVM quote");
        return timeout_at(start + budget, calculate())
            .await
            .unwrap_or(first);
    }
    first
}

impl IntoResponse for OrderQuoteError {
    fn into_response(self) -> Response {
        match self {
            OrderQuoteError::AppData(err) => AppDataValidationErrorWrapper(err).into_response(),
            OrderQuoteError::Order(err) => PartialValidationErrorWrapper(err).into_response(),
            OrderQuoteError::CalculateQuote(err) => CalculateQuoteErrorWrapper(err).into_response(),
        }
    }
}

pub struct CalculateQuoteErrorWrapper(CalculateQuoteError);
impl IntoResponse for CalculateQuoteErrorWrapper {
    fn into_response(self) -> Response {
        match self.0 {
            CalculateQuoteError::Price { source, .. } => {
                // Counted here rather than in the shared wrapper: order
                // validation and the native price endpoint answer through that
                // wrapper too, and this metric is about quote requests.
                if matches!(source, PriceEstimationError::NoLiquidity) {
                    ApiMetrics::instance(observe::metrics::get_storage_registry())
                        .unwrap()
                        .no_route_responses_total
                        .inc();
                }
                super::PriceEstimationErrorWrapper(source).into_response()
            }
            CalculateQuoteError::SellAmountDoesNotCoverFee { fee_amount } => (
                StatusCode::BAD_REQUEST,
                rich_error(
                    "SellAmountDoesNotCoverFee",
                    "The sell amount for the sell order is lower than the fee.",
                    serde_json::json!({ "fee_amount": fee_amount }),
                ),
            )
                .into_response(),
            CalculateQuoteError::QuoteNotVerified => (
                StatusCode::BAD_REQUEST,
                error(
                    "QuoteNotVerified",
                    "No quote for this trade could be verified to be accurate. Orders for this \
                     trade will likely not be executed.",
                ),
            )
                .into_response(),
            CalculateQuoteError::Other(err) => {
                tracing::error!(?err, "CalculateQuoteErrorWrapper");
                crate::api::internal_error_reply()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        crate::api::response_body,
        alloy::primitives::Address,
        anyhow::anyhow,
        app_data::AppDataHash,
        bigdecimal::BigDecimal,
        chrono::{TimeZone, Utc},
        model::{
            order::{BuyTokenDestination, SellTokenSource},
            quote::{
                OrderQuote, OrderQuoteResponse, OrderQuoteSide, QuoteSigningScheme, SellAmount,
                Validity,
            },
        },
        number::nonzero::NonZeroU256,
        reqwest::StatusCode,
        serde_json::json,
        shared::order_quoting::{CalculateQuoteError, EstimatorKind},
        std::{str::FromStr, time::Duration},
    };

    #[tokio::test]
    async fn hyperevm_refund_fee_boundary_returns_a_retryable_response() {
        assert!(hyperevm_fee_pause(1_332_444_444).is_none());
        for fee in [0, 1_332_444_445, u64::MAX] {
            let response = hyperevm_fee_pause(fee).unwrap();
            assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
            assert_eq!(response.headers()["retry-after"], "1");
            let body = response_body(response).await;
            let error: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(error["errorType"], "InternalServiceError");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn hyperevm_retry_shares_the_original_deadline() {
        let height = std::cell::Cell::new(1);
        let start = Instant::now();
        let budget = Duration::from_secs(5);
        let result = refresh_unverified(
            budget,
            || height.get(),
            || async {
                if height.get() == 1 {
                    tokio::time::sleep(Duration::from_secs(4)).await;
                    height.set(2);
                    return Err(CalculateQuoteError::QuoteNotVerified.into());
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
                Ok(())
            },
        )
        .await;
        assert!(matches!(
            result,
            Err(OrderQuoteError::CalculateQuote(
                CalculateQuoteError::QuoteNotVerified
            ))
        ));
        assert_eq!(start.elapsed(), budget);
    }

    #[tokio::test]
    async fn hyperevm_refresh_is_bounded_and_never_relaxes_verification() {
        use std::cell::Cell;
        for (next, budget, succeeds, expected) in [
            (7, 5, true, 1),
            (8, 0, true, 1),
            (8, 5, false, 2),
            (8, 5, true, 2),
        ] {
            let calls = Cell::new(0);
            let quote = refresh_unverified(
                Duration::from_secs(budget),
                || if calls.get() == 0 { 7 } else { next },
                || async {
                    calls.set(calls.get() + 1);
                    if calls.get() == 2 && succeeds {
                        Ok(1)
                    } else {
                        Err(CalculateQuoteError::QuoteNotVerified.into())
                    }
                },
            )
            .await;
            assert_eq!(calls.get(), expected);
            assert_eq!(quote.is_ok(), expected == 2 && succeeds);
        }
        let height = Cell::new(1);
        let _ = refresh_unverified(
            Duration::from_secs(5),
            || height.get(),
            || async {
                height.set(height.get() + 1);
                Err::<(), _>(CalculateQuoteError::Other(anyhow!("unavailable")).into())
            },
        )
        .await;
        assert_eq!(height.get(), 2);
    }

    #[test]
    fn deserializes_sell_after_fees_quote_request() {
        assert_eq!(
            serde_json::from_value::<OrderQuoteRequest>(json!({
                "from": "0x0101010101010101010101010101010101010101",
                "sellToken": "0x0202020202020202020202020202020202020202",
                "buyToken": "0x0303030303030303030303030303030303030303",
                "kind": "sell",
                "sellAmountAfterFee": "1337",
                "validTo": 0x12345678,
                "appData": "0x9090909090909090909090909090909090909090909090909090909090909090",
                "partiallyFillable": false,
                "buyTokenBalance": "internal",
                "signingScheme": "presign",
                "priceQuality": "optimal"
            }))
            .unwrap(),
            OrderQuoteRequest {
                from: Address::repeat_byte(0x01),
                sell_token: Address::repeat_byte(0x02),
                buy_token: Address::repeat_byte(0x03),
                receiver: None,
                side: OrderQuoteSide::Sell {
                    sell_amount: SellAmount::AfterFee {
                        value: NonZeroU256::try_from(1337).unwrap()
                    },
                },
                validity: Validity::To(0x12345678),
                app_data: AppDataHash([0x90; 32]).into(),
                sell_token_balance: SellTokenSource::Erc20,
                buy_token_balance: BuyTokenDestination::Internal,
                signing_scheme: QuoteSigningScheme::PreSign {
                    onchain_order: false
                },
                price_quality: PriceQuality::Optimal,
                timeout: Default::default(),
                path_viz: false,
                path_viz_image: false,
                path_viz_image_config: None,
            }
        );
    }

    #[test]
    fn deserializes_sell_before_fees_quote_request() {
        assert_eq!(
            serde_json::from_value::<OrderQuoteRequest>(json!({
                "from": "0x0101010101010101010101010101010101010101",
                "sellToken": "0x0202020202020202020202020202020202020202",
                "buyToken": "0x0303030303030303030303030303030303030303",
                "kind": "sell",
                "sellAmountBeforeFee": "1337",
                "validFor": 1000,
                "appData": "0x9090909090909090909090909090909090909090909090909090909090909090",
                "partiallyFillable": false,
                "sellTokenBalance": "external",
                "priceQuality": "fast"
            }))
            .unwrap(),
            OrderQuoteRequest {
                from: Address::repeat_byte(0x01),
                sell_token: Address::repeat_byte(0x02),
                buy_token: Address::repeat_byte(0x03),
                receiver: None,
                side: OrderQuoteSide::Sell {
                    sell_amount: SellAmount::BeforeFee {
                        value: NonZeroU256::try_from(1337).unwrap()
                    },
                },
                validity: Validity::For(1000),
                app_data: AppDataHash([0x90; 32]).into(),
                sell_token_balance: SellTokenSource::External,
                price_quality: PriceQuality::Fast,
                ..Default::default()
            }
        );
    }

    #[test]
    fn deserializes_buy_quote_request() {
        assert_eq!(
            serde_json::from_value::<OrderQuoteRequest>(json!({
                "from": "0x0101010101010101010101010101010101010101",
                "sellToken": "0x0202020202020202020202020202020202020202",
                "buyToken": "0x0303030303030303030303030303030303030303",
                "receiver": "0x0404040404040404040404040404040404040404",
                "kind": "buy",
                "buyAmountAfterFee": "1337",
                "validTo": 0x12345678,
                "appData": "0x9090909090909090909090909090909090909090909090909090909090909090",
                "partiallyFillable": false,
            }))
            .unwrap(),
            OrderQuoteRequest {
                from: Address::repeat_byte(0x01),
                sell_token: Address::repeat_byte(0x02),
                buy_token: Address::repeat_byte(0x03),
                receiver: Some(Address::repeat_byte(0x04)),
                side: OrderQuoteSide::Buy {
                    buy_amount_after_fee: NonZeroU256::try_from(1337).unwrap(),
                },
                validity: Validity::To(0x12345678),
                app_data: AppDataHash([0x90; 32]).into(),
                ..Default::default()
            }
        );
    }

    #[test]
    fn deserialize_minimum_parameters() {
        assert_eq!(
            serde_json::from_value::<OrderQuoteRequest>(json!({
                "from": "0x0101010101010101010101010101010101010101",
                "sellToken": "0x0202020202020202020202020202020202020202",
                "buyToken": "0x0303030303030303030303030303030303030303",
                "kind": "sell",
                "sellAmountAfterFee": "1337",
            }))
            .unwrap(),
            OrderQuoteRequest {
                from: Address::repeat_byte(0x01),
                sell_token: Address::repeat_byte(0x02),
                buy_token: Address::repeat_byte(0x03),
                side: OrderQuoteSide::Sell {
                    sell_amount: SellAmount::AfterFee {
                        value: NonZeroU256::try_from(1337).unwrap()
                    },
                },
                ..Default::default()
            }
        );
    }

    #[test]
    fn deserialize_small_timeout() {
        assert_eq!(
            serde_json::from_value::<OrderQuoteRequest>(json!({
                "from": "0x0101010101010101010101010101010101010101",
                "sellToken": "0x0202020202020202020202020202020202020202",
                "buyToken": "0x0303030303030303030303030303030303030303",
                "kind": "sell",
                "sellAmountAfterFee": "1337",
                "timeout": 1000,
            }))
            .unwrap(),
            OrderQuoteRequest {
                from: Address::repeat_byte(0x01),
                sell_token: Address::repeat_byte(0x02),
                buy_token: Address::repeat_byte(0x03),
                side: OrderQuoteSide::Sell {
                    sell_amount: SellAmount::AfterFee {
                        value: NonZeroU256::try_from(1337).unwrap()
                    },
                },
                timeout: Some(Duration::from_millis(1000)),
                ..Default::default()
            }
        );
    }

    #[tokio::test]
    async fn post_quote_response_ok() {
        let quote = OrderQuote {
            sell_token: Default::default(),
            buy_token: Default::default(),
            receiver: None,
            sell_amount: Default::default(),
            buy_amount: Default::default(),
            valid_to: 0,
            app_data: Default::default(),
            fee_amount: Default::default(),
            gas_amount: BigDecimal::from_str("100000").unwrap(),
            gas_price: BigDecimal::from_str("10000000000").unwrap(),
            sell_token_price: BigDecimal::from_str("0.0004").unwrap(),
            kind: Default::default(),
            partially_fillable: false,
            sell_token_balance: Default::default(),
            buy_token_balance: Default::default(),
            signing_scheme: Default::default(),
        };
        let order_quote_response = OrderQuoteResponse {
            quote,
            from: Address::ZERO,
            expiration: Utc.timestamp_millis_opt(0).unwrap(),
            id: Some(0),
            verified: false,
            protocol_fee_bps: Some("2".to_string()),
            path_viz: None,
            path_viz_image: None,
        };
        let response = (StatusCode::OK, Json(order_quote_response.clone())).into_response();
        assert_eq!(response.status(), StatusCode::OK);
        let body = response_body(response).await;
        let body: serde_json::Value = serde_json::from_slice(body.as_slice()).unwrap();
        let expected = serde_json::to_value(order_quote_response).unwrap();
        assert_eq!(body, expected);
    }

    #[tokio::test]
    async fn post_quote_response_err() {
        let response =
            OrderQuoteError::CalculateQuote(CalculateQuoteError::Other(anyhow!("Uh oh - error")))
                .into_response();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = response_body(response).await;
        let body: serde_json::Value = serde_json::from_slice(body.as_slice()).unwrap();
        let expected_error =
            json!({"errorType": "InternalServerError", "description": "", "code": 5000});
        assert_eq!(body, expected_error);
        // There are many other FeeAndQuoteErrors, but writing a test for each
        // would follow the same pattern as this.
    }

    /// The counter is documented as "quote requests", but the wrapper it used
    /// to live in also serves /native_price and order validation. Written
    /// against the pre-fix code the first assertion fails.
    #[test]
    fn no_route_metric_counts_quotes_only() {
        let metrics = ApiMetrics::instance(observe::metrics::get_storage_registry()).unwrap();
        let before = metrics.no_route_responses_total.get();

        let _ = crate::api::PriceEstimationErrorWrapper(PriceEstimationError::NoLiquidity)
            .into_response();
        assert_eq!(
            metrics.no_route_responses_total.get(),
            before,
            "the shared wrapper must not move a quote-scoped counter",
        );

        let _ = CalculateQuoteErrorWrapper(CalculateQuoteError::Price {
            estimator_kind: EstimatorKind::Regular,
            source: PriceEstimationError::NoLiquidity,
        })
        .into_response();
        assert_eq!(metrics.no_route_responses_total.get(), before + 1);
    }
}
