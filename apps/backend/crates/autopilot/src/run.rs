use {
    crate::{
        arguments::CliArguments,
        boundary,
        database::{
            Postgres,
            ethflow_events::event_retriever::EthFlowRefundRetriever,
            onchain_order_events::{
                OnchainOrderParser,
                ethflow_events::{
                    EthFlowOnchainOrderParser,
                    determine_ethflow_indexing_start,
                    determine_ethflow_refund_indexing_start,
                },
                event_retriever::CoWSwapOnchainOrdersContract,
            },
        },
        domain,
        event_updater::EventUpdater,
        infra,
        maintenance::Maintenance,
        run_loop::{self, RunLoop},
        shadow,
        shutdown_controller::ShutdownController,
        solvable_orders::SolvableOrdersCache,
    },
    account_balances::{self, BalanceSimulator},
    alloy::{eips::BlockNumberOrTag, primitives::Address, providers::Provider},
    bad_tokens::list_based::DenyListedTokens,
    chain::Chain,
    clap::Parser,
    configs::autopilot::{Configuration, solver::Account},
    contracts::{BalancerV2Vault, GPv2Settlement, WETH9},
    ethrpc::{Web3, block_stream::block_number_to_block_number_hash},
    event_indexing::block_retriever::BlockRetriever,
    http_client::HttpClientFactory,
    model::DomainSeparator,
    observe::metrics::LivenessChecking,
    price_estimation::{
        config::price_estimation::BalanceOverridesConfigExt,
        factory::{self, PriceEstimatorFactory},
        native::NativePriceEstimating,
        trade_verifier::code_fetching::CachedCodeFetcher,
    },
    shared::{
        order_quoting::{self, OrderQuoter},
        partner_fee_registry::PartnerFeeRegistry,
        token_list::{AutoUpdatingTokenList, TokenListConfiguration},
    },
    std::{
        sync::{Arc, RwLock, atomic::AtomicBool},
        time::{Duration, Instant},
    },
    token_info::{CachedTokenInfoFetcher, TokenInfoFetcher},
    tracing::{Instrument, info_span, instrument},
    url::Url,
};

pub struct Liveness {
    max_auction_age: Duration,
    last_auction_time: RwLock<Instant>,
}

#[async_trait::async_trait]
impl LivenessChecking for Liveness {
    async fn is_alive(&self) -> bool {
        let last_auction_time = poison_recovery::read_or_recover(&self.last_auction_time, "autopilot::liveness::last_auction_time");
        let auction_age = last_auction_time.elapsed();
        auction_age <= self.max_auction_age
    }
}

impl Liveness {
    pub fn new(max_auction_age: Duration) -> Liveness {
        Liveness {
            max_auction_age,
            last_auction_time: RwLock::new(Instant::now()),
        }
    }

    pub fn auction(&self) {
        *poison_recovery::write_or_recover(&self.last_auction_time, "autopilot::liveness::last_auction_time") = Instant::now();
    }
}

/// Creates Web3 transport based on the given config.
#[instrument(skip_all)]
async fn ethrpc(url: &Url, ethrpc_args: &shared::web3::Arguments) -> infra::blockchain::Rpc {
    retry_helper::with_backoff(
        "ethrpc.connect",
        retry_helper::BackoffConfig::default(),
        || async { infra::blockchain::Rpc::new(url, ethrpc_args).await },
    )
    .await
    .expect("connect ethereum RPC after retries")
}

/// Creates unbuffered Web3 transport.
async fn unbuffered_ethrpc(url: &Url) -> infra::blockchain::Rpc {
    ethrpc(
        url,
        &shared::web3::Arguments {
            ethrpc_max_batch_size: 0,
            ethrpc_max_concurrent_requests: 0,
            ethrpc_batch_delay: Default::default(),
        },
    )
    .await
}

#[instrument(skip_all)]
async fn ethereum(
    web3: Web3,
    unbuffered_web3: Web3,
    chain: &Chain,
    url: Url,
    contracts: infra::blockchain::contracts::Addresses,
    current_block_args: &shared::current_block::Arguments,
) -> infra::Ethereum {
    infra::Ethereum::new(
        web3,
        unbuffered_web3,
        chain,
        url,
        contracts,
        current_block_args,
    )
    .await
}

pub async fn start(args: impl Iterator<Item = String>) {
    let args = CliArguments::parse_from(args);

    let config = Configuration::from_path(&args.config)
        .await
        .expect("failed to load configuration file")
        .validate()
        .expect("failed to validate configuration file");

    let tracing_config = config
        .shared
        .tracing
        .collector_endpoint
        .as_ref()
        .map(|endpoint| {
            observe::TracingConfig::new(
                endpoint.clone(),
                "autopilot".into(),
                config.shared.tracing.exporter_timeout,
                config.shared.tracing.level,
            )
        });
    let obs_config = observe::Config::new(
        config.shared.logging.filter.as_str(),
        config.shared.logging.stderr_threshold,
        config.shared.logging.use_json,
        tracing_config,
    );
    observe::tracing::init::initialize(&obs_config);
    observe::panic_hook::install();
    #[cfg(unix)]
    observe::heap_dump_handler::spawn_heap_dump_handler();

    let commit_hash = option_env!("VERGEN_GIT_SHA").unwrap_or("COMMIT_INFO_NOT_FOUND");

    tracing::info!(%commit_hash, "running autopilot with validated arguments:\n{}", args);
    tracing::info!("file configuration:\n{:#?}", config);

    observe::metrics::setup_registry(Some("gp_v2_autopilot".into()), None);

    if config.shadow.is_some() {
        shadow_mode(config).await;
    } else {
        run(config, ShutdownController::default()).await;
    }
}

/// Assumes tracing and metrics registry have already been set up.
pub async fn run(config: Configuration, shutdown_controller: ShutdownController) {
    assert!(config.shadow.is_none(), "cannot run in shadow mode");
    let db_write = Postgres::new(
        config.database.write_url.as_str(),
        crate::database::Config {
            insert_batch_size: config.database.insert_batch_size,
            max_pool_size: config.database.max_connections,
            statement_timeout: config.database.statement_timeout,
        },
    )
    .await
    .unwrap();

    // If the DB is in read-only mode, running ANALYZE is not possible and will
    // trigger and error https://www.postgresql.org/docs/current/hot-standby.html
    crate::database::run_database_metrics_work(db_write.clone());

    let http_factory = HttpClientFactory::from(config.http_client);
    let ethrpc_args = shared::web3::Arguments::from(&config.shared.ethrpc);
    let web3 = shared::web3::web3(&ethrpc_args, &config.shared.node_url, "base");
    let simulation_web3 = config
        .shared
        .simulation_node_url
        .as_ref()
        .map(|node_url| shared::web3::web3(&ethrpc_args, node_url, "simulation"));

    let chain_id = retry_helper::with_backoff(
        "web3.get_chain_id",
        retry_helper::BackoffConfig::default(),
        || async {
            web3.provider
                .get_chain_id()
                .instrument(info_span!("chain_id"))
                .await
        },
    )
    .await
    .expect("Could not get chainId after retries");
    if let Some(expected_chain_id) = config.shared.chain_id {
        assert_eq!(
            chain_id, expected_chain_id,
            "connected to node with incorrect chain ID",
        );
    }

    let unbuffered_ethrpc = unbuffered_ethrpc(&config.shared.node_url).await;
    let ethrpc = ethrpc(&config.shared.node_url, &ethrpc_args).await;
    let chain = ethrpc.chain();
    let web3 = ethrpc.web3().clone();
    let url = ethrpc.url().clone();
    let contracts = infra::blockchain::contracts::Addresses {
        settlement: config.shared.contracts.settlement,
        signatures: config.shared.contracts.signatures,
        weth: config.shared.contracts.native_token,
        balances: config.shared.contracts.balances,
        trampoline: config.shared.contracts.hooks,
    };
    let current_block_args = shared::current_block::Arguments::from(&config.shared.current_block);
    let eth = ethereum(
        web3.clone(),
        unbuffered_ethrpc.web3().clone(),
        &chain,
        url,
        contracts.clone(),
        &current_block_args,
    )
    .await;

    // Bootstrap RPC call: retry with backoff so transient ErrConsensusLowParticipants
    // events from the eRPC proxy don't crash-loop the container. See the
    // `retry-helper` crate for rationale (audit-required strict consensus +
    // naturally-bursty startup load on free-tier HL upstreams).
    let vault_relayer = retry_helper::with_backoff(
        "settlement.vaultRelayer",
        retry_helper::BackoffConfig::default(),
        || async { eth.contracts().settlement().vaultRelayer().call().await },
    )
    .await
    .expect("Couldn't get vault relayer address after retries");

    let vault_address = config.shared.contracts.balancer_v2_vault.or_else(|| {
        let chain_id = chain.id();
        let addr = BalancerV2Vault::deployment_address(&chain_id);
        if addr.is_none() {
            tracing::warn!(
                chain_id,
                "balancer contracts are not deployed on this network"
            );
        }
        addr
    });

    let chain = Chain::try_from(chain_id).expect("incorrect chain ID");

    let balance_overrider = config.price_estimation.balance_overrides.init(web3.clone());

    let balance_fetcher = account_balances::cached(
        &web3,
        BalanceSimulator::new(
            eth.contracts().settlement().clone(),
            eth.contracts().balances().clone(),
            vault_relayer,
            vault_address,
            balance_overrider,
        ),
        eth.current_block().clone(),
    );

    let gas_estimators: Vec<gas_price_estimation::GasEstimatorType> = config
        .shared
        .gas_estimators
        .iter()
        .map(shared::arguments::gas_estimator_type_from_config)
        .collect();
    let gas_price_estimator = Arc::new(
        gas_price_estimation::create_priority_estimator(
            http_factory.create(),
            &web3,
            &gas_estimators,
        )
        .await
        .expect("failed to create gas price estimator"),
    );

    let deny_listed_tokens = DenyListedTokens::new(config.unsupported_tokens.clone());

    let token_info_fetcher = Arc::new(CachedTokenInfoFetcher::new(Arc::new(TokenInfoFetcher {
        web3: web3.clone(),
    })));
    let block_retriever = Arc::new(BlockRetriever {
        provider: web3.provider.clone(),
        block_stream: eth.current_block().clone(),
    });

    let code_fetcher = Arc::new(CachedCodeFetcher::new(Arc::new(web3.clone())));

    // Same retry pattern as `vault_relayer` (run.rs:236) — bootstrap eth_call
    // through eRPC's strict-consensus proxy needs app-layer retry to ride out
    // transient low-participants windows.
    let solver_authenticator = retry_helper::with_backoff(
        "settlement.authenticator",
        retry_helper::BackoffConfig::default(),
        || async { eth.contracts().settlement().authenticator().call().await },
    )
    .await
    .expect("failed to query solver authenticator address after retries");

    // Bootstrap factory construction: idempotency analyzed 2026-05-18 — the
    // only async RPC call inside is `SwapSimulator::new`'s `domainSeparator()`
    // eth_call. All other allocations are Arc'd / Copy. A failed attempt drops
    // its partial state on the error path, ready to retry cleanly. Network +
    // Components derive Clone, so we can hand fresh copies to each retry.
    let price_estimator_factory_inputs = (
        factory::Network {
            web3: web3.clone(),
            simulation_web3,
            chain,
            settlement: *eth.contracts().settlement().address(),
            native_token: *eth.contracts().weth().address(),
            authenticator: solver_authenticator,
            block_stream: eth.current_block().clone(),
        },
        factory::Components {
            http_factory: http_client::HttpClientFactory::new(&configs::http_client::HttpClient {
                timeout: http_factory.timeout,
            }),
            deny_listed_tokens: deny_listed_tokens.clone(),
            tokens: token_info_fetcher.clone(),
            code_fetcher: code_fetcher.clone(),
        },
    );
    let mut price_estimator_factory = retry_helper::with_backoff(
        "PriceEstimatorFactory::new",
        retry_helper::BackoffConfig::default(),
        || async {
            let (network, components) = price_estimator_factory_inputs.clone();
            PriceEstimatorFactory::new(
                &config.price_estimation,
                &config.native_price_estimation.shared,
                network,
                components,
            )
            .instrument(info_span!("price_estimator_factory"))
            .await
        },
    )
    .await
    .expect("failed to initialize price estimator factory after retries");

    let weth = eth.contracts().weth().clone();
    let prices = db_write.fetch_latest_prices().await.unwrap();
    let shared_cache = price_estimation::native_price_cache::Cache::new(
        config.native_price_estimation.shared.cache.max_age,
        prices,
    );
    let api_sources = config
        .native_price_estimation
        .api_estimators
        .as_ref()
        .unwrap_or(&config.native_price_estimation.estimators);
    let api_caching_estimator = price_estimator_factory
        .caching_native_price_estimator(
            api_sources.as_slice(),
            config.native_price_estimation.shared.results_required,
            &weth,
            shared_cache.clone(),
            config.native_price_estimation.eip4626,
        )
        .instrument(info_span!("api_native_price_estimator"))
        .await;
    let api_native_price_estimator: Arc<dyn NativePriceEstimating> =
        Arc::new(api_caching_estimator.clone());

    let competition_native_price_updater = {
        // Share in-flight work with API requests when both use the same
        // sources. An explicit API source override keeps its own estimator.
        let caching = if config.native_price_estimation.api_estimators.is_none() {
            api_caching_estimator
        } else {
            price_estimator_factory
                .caching_native_price_estimator(
                    config.native_price_estimation.estimators.as_slice(),
                    config.native_price_estimation.shared.results_required,
                    &weth,
                    shared_cache.clone(),
                    config.native_price_estimation.eip4626,
                )
                .instrument(info_span!("competition_native_price_updater"))
                .await
        };
        price_estimation::native_price_cache::NativePriceUpdater::new(
            caching,
            config.native_price_estimation.cache_refresh_interval,
            config.native_price_estimation.prefetch_time,
        )
    };

    let price_estimator = price_estimator_factory
        .price_estimator(
            &config
                .order_quoting
                .price_estimation_drivers
                .iter()
                .map(
                    |price_estimator_driver| configs::native_price_estimators::ExternalSolver {
                        name: price_estimator_driver.name.clone(),
                        url: price_estimator_driver.url.clone(),
                    },
                )
                .collect::<Vec<_>>(),
            api_native_price_estimator.clone(),
            gas_price_estimator.clone(),
        )
        .unwrap();

    let skip_event_sync_start = if config.ethflow.skip_event_sync {
        Some(
            retry_helper::with_backoff(
                "block_number_to_block_number_hash.latest",
                retry_helper::BackoffConfig::default(),
                || async {
                    block_number_to_block_number_hash(&web3.provider, BlockNumberOrTag::Latest)
                        .await
                },
            )
            .await
            .expect("Failed to fetch latest block after retries"),
        )
    } else {
        None
    };

    let persistence =
        infra::persistence::Persistence::new(config.s3.map(Into::into), Arc::new(db_write.clone()))
            .instrument(info_span!("persistence_init"))
            .await;
    let settlement_contract_start_index = match config
        .settlement_deployment_block
        .or_else(|| GPv2Settlement::deployment_block(&chain_id))
    {
        Some(block) => {
            tracing::debug!(block, "found settlement contract deployment");
            block
        }
        _ => {
            // If the deployment information can't be found, start from 0 (default
            // behaviour). For real contracts, the deployment information is specified
            // for all the networks, but it isn't specified for the e2e tests which deploy
            // the contracts from scratch
            tracing::warn!("Settlement contract deployment information not found");
            0
        }
    };
    // Both deployments require independent agreement for block-by-hash reads.
    // The event handler also recomputes the hash and falls back to getLogs.
    let use_verified_block_bloom = matches!(chain_id, 10 | 999);
    let local_archive = if chain_id == 999 {
        std::env::var("OPHIS_HYPEREVM_ARCHIVE_THROUGH")
            .ok().map(|n| n.parse::<u64>().expect("invalid archive height")).unwrap_or_default()
    } else {
        0
    };
    let settlement_event_indexer = EventUpdater::new(
        boundary::events::settlement::GPv2SettlementContract::new(
            web3.provider.clone(),
            *eth.contracts().settlement().address(),
            use_verified_block_bloom,
        ),
        boundary::events::settlement::Indexer::new(
            db_write.clone(),
            settlement_contract_start_index,
        ),
        block_retriever.clone(),
        skip_event_sync_start,
    ).with_local_archive(local_archive);
    // Arc's BFT finality permits bounded log ranges instead of per-block reads.
    // https://docs.arc.io/integrate/infrastructure/indexing-events
    let settlement_event_indexer = if chain_id == 5042 {
        settlement_event_indexer.with_deterministic_finality()
    } else {
        settlement_event_indexer
    };

    let archive_node_web3 = config
        .cow_amm
        .archive_node_url
        .as_ref()
        .map_or(web3.clone(), |url| boundary::web3_client(url, &ethrpc_args));

    let mut cow_amm_registry = cow_amm::Registry::new(Arc::new(BlockRetriever {
        provider: archive_node_web3.provider,
        block_stream: eth.current_block().clone(),
    }));
    for cow_amm_config in &config.cow_amm.contracts {
        cow_amm_registry
            .add_listener(
                cow_amm_config.index_start,
                cow_amm_config.factory,
                cow_amm_config.helper,
                db_write.pool.clone(),
            )
            .await;
    }

    let quoter = Arc::new(OrderQuoter::new(
        price_estimator,
        api_native_price_estimator.clone(),
        gas_price_estimator,
        Arc::new(db_write.clone()),
        order_quoting::Validity {
            eip1271_onchain_quote: chrono::Duration::from_std(
                config.order_quoting.eip1271_onchain_quote_validity,
            )
            .unwrap(),
            presign_onchain_quote: chrono::Duration::from_std(
                config.order_quoting.presign_onchain_quote_validity,
            )
            .unwrap(),
            standard_quote: chrono::Duration::from_std(
                config.order_quoting.standard_offchain_quote_validity,
            )
            .unwrap(),
        },
        balance_fetcher.clone(),
        config.price_estimation.quote_verification,
        config.price_estimation.quote_timeout,
    ));

    // Honor provisioned recipients at settlement independently of public registration.
    // Both services must use the same enablement flags; neither flag set retains
    // the Ophis-only policy. Suspended recipients disappear on refresh.
    let recipient_policy: Arc<dyn app_data::RecipientPolicy> = if config.partner_fee_registry.registry_active() {
        let partner_fee_registry = Arc::new(PartnerFeeRegistry::empty());
        let pool = db_write.pool.clone();
        let loader = move || {
            let pool = pool.clone();
            async move {
                let mut ex = pool.acquire().await?;
                let rows = ::database::partner_fee_recipients::active_recipients(&mut ex).await?;
                anyhow::Ok(
                    rows.into_iter()
                        .map(|(recipient, cap)| (Address::from(recipient.0), cap.max(0) as u64))
                        .collect::<Vec<_>>(),
                )
            }
        };
        if let Err(err) = partner_fee_registry.refresh(&loader).await {
            tracing::warn!(?err, "initial partner-fee registry load failed; starting empty");
        }
        partner_fee_registry
            .clone()
            .spawn(config.partner_fee_registry.refresh_interval, loader);
        partner_fee_registry
    } else {
        Arc::new(app_data::AllowlistRecipientPolicy)
    };

    let solvable_orders_cache = SolvableOrdersCache::new(
        config.min_order_validity_period,
        persistence.clone(),
        infra::banned::Users::new(
            config.banned_users.addresses,
            config.banned_users.addresses_file,
            config.banned_users.snapshot_max_age,
        )
        .await
        .expect("valid and fresh sanctions screening snapshot"),
        balance_fetcher.clone(),
        deny_listed_tokens.clone(),
        competition_native_price_updater.clone(),
        *eth.contracts().weth().address(),
        chain.native_token_unit_scale(),
        domain::ProtocolFees::new(
            chain_id,
            &config.fee_policies,
            config
                .shared
                .volume_fee_bucket_overrides
                .iter()
                .map(Into::into)
                .collect(),
            config.shared.enable_sell_equals_buy_volume_fee,
            recipient_policy,
        ),
        cow_amm_registry.clone(),
        config.native_price_timeout,
        *eth.contracts().settlement().address(),
        config.disable_order_balance_filter,
    );

    let liveness = Arc::new(Liveness::new(config.max_auction_age));
    let startup = Arc::new(Some(AtomicBool::new(false)));

    let (api_shutdown_sender, api_shutdown_receiver) = tokio::sync::oneshot::channel();
    let api_task = tokio::spawn(infra::api::serve(
        config.api_address,
        api_native_price_estimator,
        config.price_estimation.quote_timeout,
        api_shutdown_receiver,
    ));

    observe::metrics::serve_metrics(
        liveness.clone(),
        config.metrics_address,
        Default::default(),
        startup.clone(),
    );

    let order_events_cleaner_config = crate::periodic_db_cleanup::OrderEventsCleanerConfig::new(
        config.order_events_cleanup.cleanup_interval,
        config.order_events_cleanup.cleanup_threshold,
    );
    let order_events_cleaner = crate::periodic_db_cleanup::OrderEventsCleaner::new(
        order_events_cleaner_config,
        db_write.clone(),
    );

    tokio::task::spawn(
        order_events_cleaner
            .run_forever()
            .instrument(tracing::info_span!("order_events_cleaner")),
    );

    let market_makable_token_list_configuration = TokenListConfiguration {
        url: config.trusted_tokens.url.clone(),
        update_interval: config.trusted_tokens.update_interval,
        chain_id,
        client: http_factory.create(),
        hardcoded: config.trusted_tokens.tokens.clone(),
    };
    // updated in background task
    let trusted_tokens =
        AutoUpdatingTokenList::from_configuration(market_makable_token_list_configuration).await;
    let settlement_observer =
        crate::domain::settlement::Observer::new(eth.clone(), persistence.clone());

    let mut maintenance = Maintenance::new(
        settlement_event_indexer,
        db_write.clone(),
        settlement_observer,
    );
    maintenance.add_cow_amm_indexer(&cow_amm_registry);

    if !config.ethflow.contracts.is_empty() {
        let ethflow_refund_start_block = determine_ethflow_refund_indexing_start(
            &skip_event_sync_start,
            config.ethflow.indexing_start,
            &web3,
            chain_id,
            config.settlement_deployment_block,
            db_write.clone(),
        )
        .await;

        let refund_event_handler = EventUpdater::new_skip_blocks_before(
            // This cares only about ethflow refund events because all the other ethflow
            // events are already indexed by the OnchainOrderParser.
            EthFlowRefundRetriever::new(
                web3.clone(),
                config.ethflow.contracts.clone(),
                use_verified_block_bloom,
            ),
            db_write.clone(),
            block_retriever.clone(),
            ethflow_refund_start_block,
        )
        .instrument(info_span!("refund_event_handler_init"))
        .await
        .unwrap()
        .with_local_archive(local_archive);

        let custom_ethflow_order_parser = EthFlowOnchainOrderParser {};
        let onchain_order_event_parser = OnchainOrderParser::new(
            db_write.clone(),
            web3.clone(),
            quoter.clone(),
            Box::new(custom_ethflow_order_parser),
            DomainSeparator::new(chain_id, *eth.contracts().settlement().address()),
            *eth.contracts().settlement().address(),
            eth.contracts().trampoline().clone(),
        );

        let ethflow_start_block = determine_ethflow_indexing_start(
            &skip_event_sync_start,
            config.ethflow.indexing_start,
            &web3,
            chain_id,
            &db_write,
        )
        .await;

        let onchain_order_indexer = EventUpdater::new_skip_blocks_before(
            // The events from the ethflow contract are read with the more generic contract
            // interface called CoWSwapOnchainOrders.
            CoWSwapOnchainOrdersContract::new(
                web3.clone(),
                config.ethflow.contracts,
                use_verified_block_bloom,
            ),
            onchain_order_event_parser,
            block_retriever,
            ethflow_start_block,
        )
        .instrument(info_span!("onchain_order_indexer_init"))
        .await
        .expect("Should be able to initialize event updater. Database read issues?")
        .with_local_archive(local_archive);

        maintenance.add_ethflow_indexing(onchain_order_indexer, refund_event_handler);
    }

    let run_loop_config = run_loop::Config::from(config.run_loop);

    let drivers_futures = config
        .drivers
        .into_iter()
        .map(|driver| async move {
            infra::Driver::try_new(driver.url, driver.name.clone(), driver.submission_account)
                .await
                .map(Arc::new)
                .expect("failed to load solver configuration")
        })
        .collect::<Vec<_>>();

    let drivers: Vec<_> = futures::future::join_all(drivers_futures)
        .instrument(info_span!("drivers_init"))
        .await
        .into_iter()
        .collect();

    let awaiter = maintenance
        .spawn_maintenance_task(eth.current_block().clone(), config.max_maintenance_timeout);

    let run = RunLoop::new(
        run_loop_config,
        eth,
        persistence.clone(),
        drivers,
        solvable_orders_cache,
        trusted_tokens,
        run_loop::Probes {
            liveness: liveness.clone(),
            startup,
        },
        awaiter,
    );
    run.run_forever(shutdown_controller).await;

    api_shutdown_sender.send(()).ok();
    api_task.await.ok();
}

async fn shadow_mode(config: Configuration) -> ! {
    let http_factory = HttpClientFactory::from(config.http_client);

    let orderbook = infra::shadow::Orderbook::new(
        http_factory.create(),
        config.shadow.expect("missing shadow mode configuration"),
    );

    let drivers_futures = config
        .drivers
        .into_iter()
        .map(|driver| async move {
            infra::Driver::try_new(
                driver.url,
                driver.name.clone(),
                // HACK: the auction logic expects all drivers
                // to use a different submission address. But
                // in the shadow environment all drivers use
                // the same address to avoid creating new keys
                // before a solver is actually ready.
                // Luckily the shadow autopilot doesn't use
                // this address for anything important so we
                // can simply generate random addresses here.
                Account::Address(Address::random()),
            )
            .await
            .map(Arc::new)
            .expect("failed to load solver configuration")
        })
        .collect::<Vec<_>>();

    let drivers = futures::future::join_all(drivers_futures)
        .await
        .into_iter()
        .collect();

    let ethrpc_args = shared::web3::Arguments::from(&config.shared.ethrpc);
    let web3 = shared::web3::web3(&ethrpc_args, &config.shared.node_url, "base");
    let weth = WETH9::Instance::deployed(&web3.provider)
        .await
        .expect("couldn't find deployed WETH contract");

    let trusted_tokens = {
        let chain_id = web3
            .provider
            .get_chain_id()
            .await
            .expect("Could not get chainId");
        if let Some(expected_chain_id) = config.shared.chain_id {
            assert_eq!(
                chain_id, expected_chain_id,
                "connected to node with incorrect chain ID",
            );
        }

        AutoUpdatingTokenList::from_configuration(TokenListConfiguration {
            url: config.trusted_tokens.url,
            update_interval: config.trusted_tokens.update_interval,
            chain_id,
            client: http_factory.create(),
            hardcoded: config.trusted_tokens.tokens,
        })
        .await
    };

    let liveness = Arc::new(Liveness::new(config.max_auction_age));
    observe::metrics::serve_metrics(
        liveness.clone(),
        config.metrics_address,
        Default::default(),
        Default::default(),
    );

    let current_block_args = shared::current_block::Arguments::from(&config.shared.current_block);
    let current_block = current_block_args
        .stream(config.shared.node_url, web3.provider.clone())
        .await
        .expect("couldn't initialize current block stream");

    let shadow = shadow::RunLoop::new(
        orderbook,
        drivers,
        trusted_tokens,
        config.run_loop.solve_deadline,
        config.run_loop.compress_solve_request,
        liveness.clone(),
        current_block,
        config.run_loop.max_winners_per_auction,
        (*weth.address()).into(),
    );
    shadow.run_forever().await;
}
