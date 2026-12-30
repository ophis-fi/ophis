//! Automated refunder for expired EthFlow orders.
//!
//! Monitors EthFlow orders and returns ETH to users whose orders expired
//! without filling. Runs every 30 seconds: queries database, validates on-chain
//! status, submits batch refunds.
//!
//! Shares PostgreSQL with orderbook (read-only). Refunds tracked via on-chain
//! events.

pub mod arguments;
pub mod infra;
pub mod refund_service;
pub mod submitter;
pub mod traits;

// Re-export commonly used types for external consumers (e.g., e2e tests)
pub use traits::RefundStatus;
use {
    crate::arguments::Arguments,
    alloy::{primitives::Address, providers::Provider, signers::local::PrivateKeySigner},
    clap::Parser,
    observe::metrics::LivenessChecking,
    refund_service::RefundService,
    sqlx::postgres::PgPoolOptions,
    std::{
        io::{IsTerminal, Read},
        sync::{Arc, RwLock},
        time::{Duration, Instant},
    },
};

const LOOP_INTERVAL: Duration = Duration::from_secs(30);
const HYPEREVM_FLOW: alloy::primitives::Address =
    alloy::primitives::address!("d031ce1c577cad1530bd8283caa6a6a106a5b61b");
const HYPEREVM_MAX_PRICE: u64 = 1_500_000_000;
const DELAY_FROM_LAST_LOOP_BEFORE_UNHEALTHY: Duration = LOOP_INTERVAL.saturating_mul(4);

pub async fn start(args: impl Iterator<Item = String>) {
    let args = Arguments::parse_from(args);
    let obs_config = observe::Config::new(
        args.logging.log_filter.as_str(),
        args.logging.log_stderr_threshold,
        args.logging.use_json_logs,
        None,
    );
    observe::tracing::init::initialize(&obs_config);
    observe::panic_hook::install();
    tracing::info!(revision = env!("VERGEN_GIT_SHA"), "starting refunder");
    #[cfg(unix)]
    observe::heap_dump_handler::spawn_heap_dump_handler();
    tracing::info!("running refunder with validated arguments:\n{}", args);
    observe::metrics::setup_registry(Some("refunder".into()), None);
    run(args).await;
}

fn refund_signer(
    chain_id: u64,
    expected: Option<Address>,
    legacy: Option<&str>,
    mut input: impl Read,
) -> anyhow::Result<PrivateKeySigner> {
    match (chain_id, expected, legacy) {
        (999, Some(address), None) => {
            let mut bytes = [0u8; 32];
            let read = input.read_exact(&mut bytes);
            let signer = read.map(|_| PrivateKeySigner::from_slice(&bytes));
            bytes.fill(0);
            let signer = signer?.map_err(|_| anyhow::anyhow!("invalid refund signer"))?;
            anyhow::ensure!(input.read(&mut [0])? == 0, "extra signer data");
            anyhow::ensure!(signer.address() == address, "unexpected refund signer");
            Ok(signer)
        }
        (999, _, _) => anyhow::bail!("chain 999 requires --refunder-stdin-address"),
        (_, None, Some(key)) => key
            .parse()
            .map_err(|_| anyhow::anyhow!("invalid refund signer")),
        _ => anyhow::bail!("invalid signer configuration"),
    }
}

pub async fn run(args: arguments::Arguments) {
    // Observability setup
    let liveness = Arc::new(Liveness {
        last_successful_loop: RwLock::new(Instant::now()),
    });
    observe::metrics::serve_metrics(
        liveness.clone(),
        (args.metrics_bind_ip, args.metrics_port).into(),
        Default::default(),
        Default::default(),
    );

    // Database initialization
    let pg_pool = PgPoolOptions::new()
        .max_connections(args.database_pool.db_max_connections.get())
        .connect_lazy(args.db_url.as_str())
        .expect("failed to create database");

    // Blockchain/RPC setup
    let web3 = shared::web3::web3(&args.ethrpc, &args.node_url, "base");

    let chain_id = web3
        .provider
        .get_chain_id()
        .await
        .expect("Could not get chainId");
    if let Some(expected_chain_id) = args.chain_id {
        assert_eq!(
            chain_id, expected_chain_id,
            "connected to node with incorrect chain ID",
        );
    }

    if chain_id == 999 {
        assert!(
            (1..=HYPEREVM_MAX_PRICE).contains(&args.max_gas_price)
                && args.start_priority_fee_tip <= args.max_gas_price,
            "HyperEVM requires explicit refund fees capped at 1.5 gwei"
        );
        assert_eq!(
            args.ethflow_contracts,
            [HYPEREVM_FLOW],
            "unexpected HyperEVM refund contract"
        );
    }

    // Signer configuration
    let input = std::io::stdin();
    assert!(
        args.refunder_stdin_address.is_none() || !input.is_terminal(),
        "use a private pipe for the refund signer"
    );
    let signer = refund_signer(
        chain_id,
        args.refunder_stdin_address,
        args.refunder_pk.as_deref(),
        input.lock(),
    )
    .expect("failed to configure refund signer");

    // Service construction
    let min_validity_duration =
        i64::try_from(args.min_validity_duration.as_secs()).unwrap_or(i64::MAX);

    let mut refunder = RefundService::from_components(
        pg_pool,
        web3,
        chain_id,
        args.ethflow_contracts,
        min_validity_duration,
        args.min_price_deviation_bps,
        signer,
        args.max_gas_price,
        args.start_priority_fee_tip,
        Some(args.lookback_time),
    )
    .for_chain(chain_id);

    // Main loop
    loop {
        tracing::info!("Starting a new refunding loop");
        match refunder.try_to_refund_all_eligible_orders().await {
            Ok(_) => {
                track_refunding_loop_result("success");
                *poison_recovery::write_or_recover(
                    &liveness.last_successful_loop,
                    "refunder::liveness::last_successful_loop",
                ) = Instant::now()
            }
            Err(err) => {
                track_refunding_loop_result("error");
                tracing::warn!("Error while refunding ethflow orders: {:?}", err)
            }
        }
        tokio::time::sleep(LOOP_INTERVAL).await;
    }
}

struct Liveness {
    last_successful_loop: RwLock<Instant>,
}

#[async_trait::async_trait]
impl LivenessChecking for Liveness {
    async fn is_alive(&self) -> bool {
        Instant::now().duration_since(*poison_recovery::read_or_recover(
            &self.last_successful_loop,
            "refunder::liveness::last_successful_loop",
        )) < DELAY_FROM_LAST_LOOP_BEFORE_UNHEALTHY
    }
}

#[derive(prometheus_metric_storage::MetricStorage, Debug)]
#[metric(subsystem = "main")]
struct Metrics {
    /// Tracks the result of every refunding loops.
    #[metric(labels("result"))]
    refunding_loops: prometheus::IntCounterVec,
}

fn track_refunding_loop_result(result: &str) {
    Metrics::instance(observe::metrics::get_storage_registry())
        .expect("unexpected error getting metrics instance")
        .refunding_loops
        .with_label_values(&[result])
        .inc();
}

#[cfg(test)]
mod signer_tests {
    use super::*;

    #[test]
    fn hyperevm_requires_exact_input_and_pinned_address() {
        let signer = PrivateKeySigner::random();
        let addr = signer.address();
        let bytes = signer.to_bytes();
        let from_pipe = |data: &[u8]| refund_signer(999, Some(addr), None, data);
        assert_eq!(from_pipe(&bytes[..]).unwrap().address(), addr);
        assert!(from_pipe(&bytes[..31]).is_err());
        assert!(from_pipe(&[0; 32]).is_err());
        assert!(from_pipe(&[&bytes[..], &[0]].concat()).is_err());
        assert!(refund_signer(999, Some(Address::ZERO), None, &bytes[..]).is_err());
        assert!(refund_signer(10, Some(addr), None, &bytes[..]).is_err());
        let hex = const_hex::encode(bytes);
        assert!(refund_signer(999, None, Some(&hex), &[][..]).is_err());
        assert!(refund_signer(999, Some(addr), Some(&hex), &bytes[..]).is_err());
        let other = refund_signer(10, None, Some(&hex), &[][..]).unwrap();
        assert_eq!(other.address(), addr);
    }

    #[test]
    fn pipe_requires_chain_and_excludes_legacy_argument() {
        let addr = Address::ZERO.to_string();
        let pipe = ["refunder", "--refunder-stdin-address", &addr];
        assert!(Arguments::try_parse_from(pipe).is_err());
        let args = pipe.into_iter().chain(["--chain-id", "999"]);
        assert!(Arguments::try_parse_from(args.clone()).is_ok());
        assert!(Arguments::try_parse_from(args.chain(["--refunder-pk", "dummy"])).is_err());
    }
}
