use {
    super::{NativePriceEstimateResult, NativePriceEstimating},
    crate::{PriceEstimationError, buffered::NativePriceBatchFetching},
    alloy::primitives::Address,
    anyhow::{Context, Result, anyhow},
    chain::Chain,
    futures::{FutureExt, future::BoxFuture},
    rate_limit::RateLimiter,
    reqwest::{Client, StatusCode},
    rust_decimal::{Decimal, MathematicalOps, prelude::ToPrimitive},
    serde::Deserialize,
    std::{
        collections::{HashMap, HashSet},
        sync::Arc,
        time::{Duration, Instant},
    },
    token_info::{TokenInfo, TokenInfoFetching},
    tracing::instrument,
    url::Url,
};

#[derive(Debug, Deserialize)]
struct Response(HashMap<Address, Price>);

#[derive(Debug, Deserialize)]
struct Price {
    eth: Option<f64>,
}

type Token = Address;

pub struct CoinGecko {
    client: Client,
    base_url: Url,
    api_key: Option<String>,
    chain: String,
    denominator: Denominator,
    infos: Arc<dyn TokenInfoFetching>,
    rate_limiter: RateLimiter,
}

/// The token in which prices are denominated in.
struct Denominator {
    address: Address,
    /// Number of decimals of the token. This is necessary
    /// to know in order to normalize prices for tokens
    /// with a different number of decimals.
    decimals: u8,
}

impl CoinGecko {
    // Bound provider-directed pauses so an invalid header cannot disable pricing indefinitely.
    const MAX_RETRY_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

    fn request_limiter() -> Result<RateLimiter> {
        Ok(RateLimiter::from_strategy(
            configs::rate_limit::Strategy::try_new(
                2.0,
                Duration::from_secs(60),
                Duration::from_secs(300),
            )?,
            "coingecko_http".into(),
        ))
    }

    /// Authorization header for CoinGecko
    // Ophis divergence (2026-05-14): use the Demo-tier header. CoW upstream
    // uses `x-cg-pro-api-key` because they have Pro tier. Our deployment uses
    // CoinGecko's free Demo tier (signup at coingecko.com/api/pricing) which
    // accepts the `CG-...` key only via the Demo header. Tracked in
    // apps/backend/.ophis-divergences.md (TODO: create if missing).
    const AUTHORIZATION: &'static str = "x-cg-demo-api-key";

    pub async fn new(
        client: Client,
        base_url: Url,
        api_key: Option<String>,
        chain: &Chain,
        native_token: Address,
        token_infos: Arc<dyn TokenInfoFetching>,
    ) -> Result<Self> {
        let denominator_decimals = token_infos
            .get_token_info(native_token)
            .await?
            .decimals
            .context("could not determine decimals of native token")?;

        let denominator = Denominator {
            address: native_token,
            decimals: denominator_decimals,
        };

        let chain = match chain {
            Chain::Mainnet => "ethereum".to_string(),
            Chain::Gnosis => "xdai".to_string(),
            Chain::ArbitrumOne => "arbitrum-one".to_string(),
            Chain::Base => "base".to_string(),
            Chain::Avalanche => "avalanche".to_string(),
            Chain::Polygon => "polygon-pos".to_string(),
            Chain::Optimism => "optimistic-ethereum".to_string(),
            Chain::Bnb => "binance-smart-chain".to_string(),
            Chain::Linea => "linea".to_string(),
            Chain::Plasma => "plasma".to_string(),
            Chain::Ink => "ink".to_string(),
            // Verified 2026-06-22 via CoinGecko /asset_platforms: chain_identifier
            // 130 -> id "unichain". Load-bearing: the v3-TWAP primary estimator is
            // blind to Unichain's v4-native liquidity, so CoinGecko is the fallback.
            Chain::Unichain => "unichain".to_string(),
            // Verified 2026-07-26 via CoinGecko /asset_platforms: chain_identifier
            // 4663 -> id "robinhood" (native_coin_id "ethereum"). Load-bearing for
            // the same reason as Unichain above: Robinhood's marquee stock/stable
            // liquidity is Uniswap v4, which the v3-TWAP primary estimator cannot
            // see, so CoinGecko is the fallback. This was an OPEN GATE in the stack
            // config ("a brand-new chain usually is NOT listed") — it is listed now.
            Chain::Robinhood => "robinhood".to_string(),
            Chain::Arc
            | Chain::HyperEvmMainnet
            | Chain::Sepolia
            | Chain::Goerli
            | Chain::Hardhat
            | Chain::OptimismSepolia
            | Chain::KatanaTestnet
            | Chain::KatanaMainnet
            | Chain::MantleTestnet
            | Chain::MantleMainnet => {
                anyhow::bail!("unsupported network {}", chain.name())
            }
        };
        Ok(Self {
            client,
            base_url,
            api_key,
            chain,
            denominator,
            infos: token_infos,
            rate_limiter: Self::request_limiter()?,
        })
    }

    async fn bulk_fetch_denominated_in_eth(
        &self,
        tokens: &HashSet<Token>,
        timeout: Duration,
    ) -> Result<HashMap<Token, f64>, PriceEstimationError> {
        let mut url = crate::utils::join_url(&self.base_url, &self.chain);
        metrics::batch_size(tokens.len());
        // Sort to make the token order deterministic for better caching on CoinGecko
        // egress proxy which needs the URL to be the same for cache to be hit
        let mut sorted_tokens: Vec<_> = tokens.iter().map(|token| format!("{token:#x}")).collect();
        sorted_tokens.sort();
        url.query_pairs_mut()
            .append_pair("contract_addresses", &sorted_tokens.join(","))
            .append_pair("vs_currencies", "eth")
            .append_pair("precision", "full");

        let mut builder = self.client.get(url.clone()).timeout(timeout);
        if let Some(ref api_key) = self.api_key {
            builder = builder.header(Self::AUTHORIZATION, api_key)
        }
        let response = self
            .rate_limiter
            .execute(
                async {
                    observe::coingecko_request(&url);
                    builder.send().await
                },
                rate_limit::back_off::on_http_429,
            )
            .await
            .map_err(|_| PriceEstimationError::RateLimited)?
            .context("failed to sent CoinGecko price request")?;
        if response.status() == StatusCode::TOO_MANY_REQUESTS {
            if let Some(deadline) = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| {
                    value
                        .parse::<u64>()
                        .ok()
                        .map(Duration::from_secs)
                        .or_else(|| {
                            chrono::DateTime::parse_from_rfc2822(value)
                                .ok()?
                                .signed_duration_since(chrono::Utc::now())
                                .to_std()
                                .ok()
                        })
                })
                .and_then(|delay| Instant::now().checked_add(delay.min(Self::MAX_RETRY_AFTER)))
            {
                let mut strategy = poison_recovery::lock_or_recover(
                    &self.rate_limiter.strategy,
                    "coingecko::rate_limiter",
                );
                strategy.drop_requests_until = strategy.drop_requests_until.max(deadline);
            }
        }
        if !response.status().is_success() {
            return match response.status() {
                StatusCode::TOO_MANY_REQUESTS => Err(PriceEstimationError::RateLimited),
                status => Err(PriceEstimationError::EstimatorInternal(anyhow!(format!(
                    "CoinGecko returned non-success status code: {status}"
                )))),
            };
        }
        let response = response.text().await;
        observe::coingecko_response(&url, response.as_deref());
        let response = response.context("failed to fetch response body")?;

        let parsed_response = serde_json::from_str::<Response>(&response)
            .with_context(|| format!("failed to parse response: {response:?}"))?
            .0
            .into_iter()
            .filter_map(|(token, price)| Some((token, price.eth?)))
            .collect();

        Ok(parsed_response)
    }

    /// Fetches the prices of the given tokens denominated in the given token.
    async fn bulk_fetch_denominated_in_token(
        &self,
        mut tokens: HashSet<Token>,
        timeout: Duration,
    ) -> Result<HashMap<Address, NativePriceEstimateResult>, PriceEstimationError> {
        tokens.insert(self.denominator.address);

        let tokens_vec: Vec<_> = tokens.iter().cloned().collect();

        let (prices_in_eth, infos) = tokio::try_join!(
            self.bulk_fetch_denominated_in_eth(&tokens, timeout),
            self.infos.get_token_infos(&tokens_vec).map(Result::Ok),
        )?;

        // fetch price of token we want to denominate all other prices in
        let denominator_price: Decimal = prices_in_eth
            .get(&self.denominator.address)
            .cloned()
            .ok_or(PriceEstimationError::NoLiquidity)?
            .try_into()
            .map_err(|e| anyhow::anyhow!("failed to convert price to decimal: {:?}", e))?;

        let prices_in_denominator = tokens
            .into_iter()
            .map(|token| {
                let result = Self::denominate_price(
                    &token,
                    denominator_price,
                    &prices_in_eth,
                    &infos,
                    &self.denominator,
                );
                (token, result)
            })
            .collect();

        Ok(prices_in_denominator)
    }

    /// CoinGecko provides all prices denominated in ETH.
    /// This function converts such a token price to a price denominated
    /// in a token provided by the caller.
    fn denominate_price(
        token: &Token,
        denominator_price_eth: Decimal,
        prices: &HashMap<Token, f64>,
        infos: &HashMap<Token, TokenInfo>,
        denominator: &Denominator,
    ) -> NativePriceEstimateResult {
        let token_decimals = infos
            .get(token)
            .and_then(|i| i.decimals)
            .with_context(|| format!("missing decimals: {token:?}"))?;

        let token_price_eth: Decimal = prices
            .get(token)
            .cloned()
            .ok_or(PriceEstimationError::NoLiquidity)?
            .try_into()
            .map_err(|e| anyhow::anyhow!("failed to convert price to decimal: {:?}", e))?;

        // When the quoted token and the denominator have different number of decimals
        // the computed price effectively needs to be shifted by the difference.
        let adjustment = Decimal::new(10, 0)
            .checked_powi(i64::from(denominator.decimals) - i64::from(token_decimals))
            .context("price adjustment overflows Decimal")?;

        let price_denominated_in_token = token_price_eth
            .checked_div(denominator_price_eth)
            .context("division by zero")?
            .checked_mul(adjustment)
            .context("overflow of decimal")?
            .to_f64()
            .context("failed to convert price back to f64")?;

        Ok(price_denominated_in_token)
    }
}

impl NativePriceBatchFetching for CoinGecko {
    #[instrument(skip_all)]
    fn fetch_native_prices(
        &'_ self,
        tokens: HashSet<Token>,
        timeout: Duration,
    ) -> BoxFuture<'_, Result<HashMap<Address, NativePriceEstimateResult>, PriceEstimationError>>
    {
        self.bulk_fetch_denominated_in_token(tokens, timeout)
            .boxed()
    }

    fn max_batch_size(&self) -> usize {
        /// maximum number of price the coingecko API returns in a single batch
        const MAX_BATCH_SIZE: usize = 20;

        // The estimator denominates prices in a provided token. This token
        // gets added to every batch call so we have to reserve 1 spot for it.
        MAX_BATCH_SIZE - 1
    }
}

impl NativePriceEstimating for CoinGecko {
    #[instrument(skip_all)]
    fn estimate_native_price(
        &self,
        token: Address,
        timeout: Duration,
    ) -> BoxFuture<'_, NativePriceEstimateResult> {
        async move {
            let prices = self
                .fetch_native_prices(HashSet::from([token]), timeout)
                .await?;
            prices
                .get(&token)
                .ok_or(PriceEstimationError::NoLiquidity)?
                .clone()
        }
        .boxed()
    }
}

impl From<anyhow::Error> for PriceEstimationError {
    fn from(err: anyhow::Error) -> PriceEstimationError {
        PriceEstimationError::EstimatorInternal(err)
    }
}

mod observe {
    use url::Url;

    /// Observe a request to be sent to CoinGecko
    pub(super) fn coingecko_request(endpoint: &Url) {
        tracing::trace!(%endpoint, "sending request to CoinGecko");
    }

    /// Observe that a response was received from CoinGecko
    pub(super) fn coingecko_response(endpoint: &Url, res: Result<&str, &reqwest::Error>) {
        match res {
            Ok(res) => {
                tracing::trace!(%endpoint, ?res, "received response from CoinGecko")
            }
            Err(err) => {
                tracing::warn!(%endpoint, ?err, "failed to receive response from CoinGecko")
            }
        }
    }
}

mod metrics {
    use {observe::metrics, prometheus::Histogram};

    #[derive(prometheus_metric_storage::MetricStorage)]
    struct Metrics {
        /// Tracks the CoinGecko batch size
        #[metric(buckets(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20))]
        coin_gecko_batch_size: Histogram,
    }

    impl Metrics {
        fn get() -> &'static Self {
            Metrics::instance(metrics::get_storage_registry()).unwrap()
        }
    }

    pub(super) fn batch_size(size: usize) {
        Metrics::get().coin_gecko_batch_size.observe(size as _);
    }
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        crate::HEALTHY_PRICE_ESTIMATION_TIME,
        alloy::primitives::address,
        std::env,
        token_info::{MockTokenInfoFetching, TokenInfo},
    };

    impl CoinGecko {
        fn new_for_test(
            client: Client,
            base_url: Url,
            api_key: Option<String>,
            chain: &Chain,
            token_infos: Arc<dyn TokenInfoFetching>,
        ) -> Result<Self> {
            let (chain, denominator) = match chain {
                Chain::Mainnet => (
                    "ethereum".to_string(),
                    Denominator {
                        address: address!("c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"),
                        decimals: 18,
                    },
                ),
                Chain::Gnosis => (
                    "xdai".to_string(),
                    Denominator {
                        address: address!("e91d153e0b41518a2ce8dd3d7944fa863463a97d"),
                        decimals: 18,
                    },
                ),
                Chain::ArbitrumOne => (
                    "arbitrum-one".to_string(),
                    Denominator {
                        address: address!("82af49447d8a07e3bd95bd0d56f35241523fbab1"),
                        decimals: 18,
                    },
                ),
                n => anyhow::bail!("unsupported network {}", n.name()),
            };
            Ok(Self {
                client,
                base_url,
                api_key,
                chain,
                denominator,
                infos: token_infos,
                rate_limiter: Self::request_limiter()?,
            })
        }
    }

    // It is ok to call this API without an API for local testing purposes as it is
    // difficulty to hit the rate limit manually
    const BASE_API_URL: &str = "https://api.coingecko.com/api/v3/simple/token_price";

    // Also cover the separately authenticated Pro endpoint when explicitly enabled.
    const BASE_API_PRO_URL: &str = "https://pro-api.coingecko.com/api/v3/simple/token_price";

    fn default_token_info_fetcher() -> Arc<dyn TokenInfoFetching> {
        let mut mock = MockTokenInfoFetching::new();
        mock.expect_get_token_infos().returning(|tokens| {
            tokens
                .iter()
                .map(|t| {
                    let info = TokenInfo {
                        // all tests that don't specifically
                        // test price normalization
                        // use tokens with 18 decimals
                        decimals: Some(18),
                        symbol: None,
                    };
                    (*t, info)
                })
                .collect()
        });

        Arc::new(mock)
    }

    #[tokio::test]
    async fn rate_limits_all_tokens_and_honors_retry_after() {
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };

        for retry_after in [
            "120".to_string(),
            (chrono::Utc::now() + chrono::Duration::seconds(120))
                .format("%a, %d %b %Y %H:%M:%S GMT")
                .to_string(),
            "invalid".into(),
            "999999999".into(),
            u64::MAX.to_string(),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
            let header = retry_after.clone();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut buffer = [0; 1024];
                while !request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                    let read = socket.read(&mut buffer).await.unwrap();
                    assert!(read > 0 && request.len() + read <= 8192);
                    request.extend_from_slice(&buffer[..read]);
                }
                socket.write_all(format!("HTTP/1.1 429 Too Many Requests\r\nRetry-After: {header}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
            });
            let instance = CoinGecko::new_for_test(
                Client::builder().no_proxy().build().unwrap(),
                url,
                None,
                &Chain::Mainnet,
                default_token_info_fetcher(),
            )
            .unwrap();
            let result = instance
                .bulk_fetch_denominated_in_eth(
                    &HashSet::from([Address::repeat_byte(1)]),
                    Duration::from_secs(2),
                )
                .await;
            assert!(matches!(result, Err(PriceEstimationError::RateLimited)));
            server.await.unwrap();
            let minimum = if retry_after.parse::<u64>().is_ok_and(|value| value > 86400) {
                86390
            } else if retry_after == "120" || retry_after.contains(',') {
                110
            } else {
                50
            };
            assert!(
                instance
                    .rate_limiter
                    .strategy
                    .lock()
                    .unwrap()
                    .drop_requests_until
                    .saturating_duration_since(Instant::now())
                    >= Duration::from_secs(minimum)
            );
            assert!(
                instance
                    .rate_limiter
                    .strategy
                    .lock()
                    .unwrap()
                    .drop_requests_until
                    .saturating_duration_since(Instant::now())
                    <= CoinGecko::MAX_RETRY_AFTER
            );
            for token in [Address::repeat_byte(1), Address::repeat_byte(2)] {
                assert!(matches!(
                    instance
                        .bulk_fetch_denominated_in_eth(
                            &HashSet::from([token]),
                            Duration::from_secs(2)
                        )
                        .await,
                    Err(PriceEstimationError::RateLimited)
                ));
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn works() {
        let native_token = address!("C02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
        let instance = CoinGecko::new_for_test(
            Client::default(),
            Url::parse(BASE_API_URL).unwrap(),
            None,
            &Chain::Mainnet,
            default_token_info_fetcher(),
        )
        .unwrap();

        let estimated_price = instance
            .estimate_native_price(native_token, HEALTHY_PRICE_ESTIMATION_TIME)
            .await
            .unwrap();
        // Since the WETH precise price against ETH is not always exact to 1.0 (it can
        // vary slightly)
        assert!((0.95..=1.05).contains(&estimated_price));
    }

    #[tokio::test]
    #[ignore]
    async fn works_xdai() {
        // USDT
        let native_token = address!("4ECaBa5870353805a9F068101A40E0f32ed605C6");
        let instance = CoinGecko::new_for_test(
            Client::default(),
            Url::parse(BASE_API_PRO_URL).unwrap(),
            env::var("COIN_GECKO_API_KEY").ok(),
            &Chain::Gnosis,
            default_token_info_fetcher(),
        )
        .unwrap();

        let estimated_price = instance
            .estimate_native_price(native_token, HEALTHY_PRICE_ESTIMATION_TIME)
            .await
            .unwrap();
        // Since the USDT precise price against XDAI is not always exact to 1.0
        // (it can vary slightly)
        assert!((0.95..=1.05).contains(&estimated_price));
    }

    #[tokio::test]
    #[ignore]
    async fn works_multiple_tokens() {
        let usdt_token = address!("4ECaBa5870353805a9F068101A40E0f32ed605C6");
        let usdc_token = address!("2a22f9c3b484c3629090FeED35F17Ff8F88f76F0");
        let instance = CoinGecko::new_for_test(
            Client::default(),
            Url::parse(BASE_API_PRO_URL).unwrap(),
            env::var("COIN_GECKO_API_KEY").ok(),
            &Chain::Gnosis,
            default_token_info_fetcher(),
        )
        .unwrap();

        let estimated_price = instance
            .fetch_native_prices(
                HashSet::from([usdt_token, usdc_token]),
                HEALTHY_PRICE_ESTIMATION_TIME,
            )
            .await
            .unwrap();
        let usdt_price = estimated_price.get(&usdt_token).unwrap().clone();
        let usdc_price = estimated_price.get(&usdc_token).unwrap().clone();
        // Since the USDT/USDC precise price against XDAI is not always exact to
        // 1.0 (it can vary slightly)
        assert!((0.95..=1.05).contains(&usdt_price.unwrap()));
        assert!((0.95..=1.05).contains(&usdc_price.unwrap()));
    }

    #[tokio::test]
    #[ignore]
    async fn unknown_token_does_not_ruin_batch() {
        let usdc = address!("2a22f9c3b484c3629090FeED35F17Ff8F88f76F0");
        let unknown_token = address!("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
        let instance = CoinGecko::new_for_test(
            Client::default(),
            Url::parse(BASE_API_PRO_URL).unwrap(),
            env::var("COIN_GECKO_API_KEY").ok(),
            &Chain::Gnosis,
            default_token_info_fetcher(),
        )
        .unwrap();

        let estimated_price = instance
            .fetch_native_prices(
                HashSet::from([usdc, unknown_token]),
                HEALTHY_PRICE_ESTIMATION_TIME,
            )
            .await
            .unwrap();
        let usdc_price = estimated_price.get(&usdc).unwrap().clone();
        let nonsense_price = estimated_price.get(&unknown_token).unwrap().clone();
        // Since the USDC precise price against XDAI is not always exact to
        // 1.0 (it can vary slightly)
        assert!((0.95..=1.05).contains(&usdc_price.unwrap()));
        assert_eq!(nonsense_price, Err(PriceEstimationError::NoLiquidity));
    }

    #[tokio::test]
    #[ignore]
    async fn prices_adjusted_for_token_with_fewer_decimals() {
        let usdc = address!("2a22f9c3b484c3629090FeED35F17Ff8F88f76F0");
        let wxdai = address!("e91D153E0b41518A2Ce8Dd3D7944Fa863463a97d");
        let mut mock = MockTokenInfoFetching::new();
        mock.expect_get_token_infos().returning(move |tokens| {
            tokens
                .iter()
                .map(|t| {
                    let decimals = if *t == usdc { Some(6) } else { Some(18) };
                    let info = TokenInfo {
                        decimals,
                        symbol: None,
                    };
                    (*t, info)
                })
                .collect()
        });

        let instance = CoinGecko::new_for_test(
            Client::default(),
            Url::parse(BASE_API_PRO_URL).unwrap(),
            env::var("COIN_GECKO_API_KEY").ok(),
            &Chain::Gnosis,
            Arc::new(mock),
        )
        .unwrap();

        // usdc_price should be: ~1000000000000.0
        let usdc_price = instance
            .estimate_native_price(usdc, HEALTHY_PRICE_ESTIMATION_TIME)
            .await
            .unwrap();
        // wxdai_price should be: ~1.0
        let wxdai_price = instance
            .estimate_native_price(wxdai, HEALTHY_PRICE_ESTIMATION_TIME)
            .await
            .unwrap();
        dbg!(usdc_price, wxdai_price);

        // The `USDC` token only has 6 decimals whereas `wxDai` has 18. To make
        // the prices comparable we therefore have to shift `usdc_price` 12 decimals
        // to the right.
        let usdc_price_adjusted = usdc_price / 10f64.powi(12);

        // Since Dai and USDC both track the US dollar they should at least be
        // within 5% of each other after adjusting for their respective decimals.
        assert!((wxdai_price * 0.95..=wxdai_price * 1.05).contains(&usdc_price_adjusted));
        assert!((0.95..=1.05).contains(&wxdai_price))
    }

    #[tokio::test]
    #[ignore]
    async fn prices_adjusted_for_token_with_more_decimals() {
        let usdc = address!("2a22f9c3b484c3629090FeED35F17Ff8F88f76F0");
        let wxdai = address!("e91D153E0b41518A2Ce8Dd3D7944Fa863463a97d");
        let mut mock = MockTokenInfoFetching::new();
        mock.expect_get_token_infos().returning(move |tokens| {
            tokens
                .iter()
                .map(|t| {
                    // Let's pretend USDC has 21 decimals to check if the price adjustment
                    // also works when the requested token has more decimals.
                    let decimals = if *t == usdc { Some(21) } else { Some(18) };
                    let info = TokenInfo {
                        decimals,
                        symbol: None,
                    };
                    (*t, info)
                })
                .collect()
        });

        let instance = CoinGecko::new_for_test(
            Client::default(),
            Url::parse(BASE_API_PRO_URL).unwrap(),
            env::var("COIN_GECKO_API_KEY").ok(),
            &Chain::Gnosis,
            Arc::new(mock),
        )
        .unwrap();

        // usdc_price should be: ~0.001
        let usdc_price = instance
            .estimate_native_price(usdc, HEALTHY_PRICE_ESTIMATION_TIME)
            .await
            .unwrap();
        // wxdai_price should be: ~1.0
        let wxdai_price = instance
            .estimate_native_price(wxdai, HEALTHY_PRICE_ESTIMATION_TIME)
            .await
            .unwrap();
        dbg!(usdc_price, wxdai_price);

        // We pretended that `USDC` has 21 decimals now so we need to move it's price
        // 3 decimals to the left to make it comparable.
        let usdc_price_adjusted = usdc_price * 10f64.powi(3);

        // Since Dai and USDC both track the US dollar they should at least be
        // within 5% of each other after adjusting for their respective decimals.
        assert!((wxdai_price * 0.95..=wxdai_price * 1.05).contains(&usdc_price_adjusted));
        assert!((0.95..=1.05).contains(&wxdai_price))
    }
}
