#[macro_use]
pub mod macros;

pub mod arc_routes;
pub mod arc_sushi;
pub mod arguments;
pub mod builder_attribution;
pub mod current_block;
pub mod db_order_conversions;
pub mod event_storing_helpers;
pub mod external_prices;
pub mod fee;
pub mod http_solver;
pub mod hyperevm;
pub mod interaction;
pub mod metric;
pub mod order_quoting;
pub mod order_validation;
pub mod partner_fee_registry;
pub mod remaining_amounts;
pub mod token_list;
pub mod url;
pub mod web3;

/// anyhow errors are not clonable natively. This is a workaround that creates a
/// new anyhow error based on formatting the error with its inner sources
/// without backtrace.
pub fn clone_anyhow_error(err: &anyhow::Error) -> anyhow::Error {
    anyhow::anyhow!("{:#}", err)
}
