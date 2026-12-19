use {
    crate::api::AppState,
    anyhow::{Result, ensure},
    app_data::{OPHIS_PARTNER_FEE_RECIPIENT, ProtocolAppData},
    axum::{
        Json,
        extract::State,
        http::{StatusCode, header},
        response::IntoResponse,
    },
    model::{order::Order, time::now_in_epoch_seconds},
    serde_json::json,
    std::sync::Arc,
};

const INTERVAL: u32 = 300;
const WINDOW: u32 = 360;

fn next_batch(now: u32) -> Option<u32> {
    let batch = (now - now % INTERVAL).checked_add(INTERVAL)?;
    batch.checked_add(WINDOW)?;
    Some(batch)
}

pub async fn schedule(State(state): State<Arc<AppState>>) -> Result<impl IntoResponse, StatusCode> {
    let chain = state
        .orderbook
        .wait_and_save_chain
        .ok_or(StatusCode::NOT_FOUND)?;
    let batch = next_batch(now_in_epoch_seconds()).ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "chainId": chain,
            "intervalSeconds": INTERVAL,
            "nextBatch": batch,
            "nextBatchValidTo": batch + WINDOW,
        })),
    ))
}

pub fn validate(data: &ProtocolAppData, chain: Option<u64>) -> Result<()> {
    ensure!(chain.is_some(), "Wait & Save is disabled");
    // The base fee is omitted from the signed order. Never silently change
    // other fees.
    ensure!(
        !data
            .partner_fee
            .iter()
            .any(|fee| fee.recipient == OPHIS_PARTNER_FEE_RECIPIENT),
        "Wait & Save requires a quote without the Ophis base fee"
    );
    Ok(())
}

pub fn admit(order: &Order, now: u32) -> Result<u32> {
    ensure!(
        order.signature.scheme().is_ecdsa_scheme()
            && !order.data.partially_fillable
            && order.metadata.quote.is_some(),
        "Wait & Save requires a quoted, fill-or-kill EOA order"
    );
    let batch = next_batch(now).ok_or_else(|| anyhow::anyhow!("batch unavailable"))?;
    // The signed expiry binds this order to one batch, even across a slow
    // wallet prompt.
    ensure!(
        order.data.valid_to == batch + WINDOW,
        "Wait & Save batch changed, refresh the quote"
    );
    Ok(batch)
}

#[cfg(test)]
mod tests {
    use {super::*, model::signature::Signature};

    #[test]
    fn admission_is_bound_to_the_reviewed_batch() {
        let mut order = Order::default();
        order.metadata.quote = Some(Default::default());
        order.signature = Signature::Eip712(Default::default());
        order.data.valid_to = 960;
        assert_eq!(admit(&order, 300).unwrap(), 600);
        assert_eq!(admit(&order, 599).unwrap(), 600);
        assert!(admit(&order, 600).is_err());
        assert!(admit(&order, 299).is_err());
        assert!(admit(&order, u32::MAX).is_err());
        order.data.partially_fillable = true;
        assert!(admit(&order, 599).is_err());
        order.data.partially_fillable = false;
        order.signature = Signature::PreSign;
        assert!(admit(&order, 599).is_err());
    }

    #[test]
    fn waiting_orders_cannot_be_charged_the_base_fee() {
        let data = app_data::parse(br#"{"metadata":{"ophisWaitAndSave":true}}"#).unwrap();
        assert!(data.ophis_wait_and_save);
        assert!(validate(&data, None).is_err());
        assert!(validate(&data, Some(10)).is_ok());
        let charged = app_data::parse(br#"{"metadata":{"ophisWaitAndSave":true,"partnerFee":{"volumeBps":1,"recipient":"0x858f0F5eE954846D47155F5203c04aF1819eCeF8"}}}"#).unwrap();
        assert!(validate(&charged, Some(10)).is_err());
    }
}
