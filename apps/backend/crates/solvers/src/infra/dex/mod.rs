use {
    crate::domain::{auction, dex},
    ethrpc::block_stream::CurrentBlockWatcher,
    reqwest::RequestBuilder,
};

pub mod arc;
pub mod bitget;
pub mod curve;
pub mod direct_v3;
pub mod dodo;
pub mod ekubo;
pub mod elfomo;
pub mod enso;
pub mod fx;
pub mod hyperevm;
pub mod kyberswap;
pub mod lifi;
pub mod metric;
pub mod okx;
pub mod openocean;
pub mod pons;
pub mod simulator;
pub mod uniswap_v4;
pub mod up33;
pub mod velora;
pub mod woofi;

pub use self::simulator::Simulator;

/// A supported external DEX/DEX aggregator API.
pub enum Dex {
    Arc(Box<arc::Arc>),
    HyperEvm(Box<hyperevm::HyperEvm>),
    Bitget(bitget::Bitget),
    Curve(Box<curve::Curve>),
    Okx(Box<okx::Okx>),
    KyberSwap(Box<kyberswap::KyberSwap>),
    Velora(Box<velora::Velora>),
    OpenOcean(Box<openocean::OpenOcean>),
    Dodo(Box<dodo::Dodo>),
    Lifi(Box<lifi::Lifi>),
    Enso(Box<enso::Enso>),
    UniswapV4(Box<uniswap_v4::UniswapV4>),
    Fx(Box<fx::Fx>),
    Pons(Box<pons::Pons>),
    Woofi(Box<woofi::Woofi>),
    Elfomo(Box<elfomo::Elfomo>),
    Ekubo(Box<ekubo::Ekubo>),
    Up33(Box<up33::Up33>),
    DirectV3(Box<direct_v3::DirectV3>),
    Metric(Box<metric::Metric>),
}

impl Dex {
    /// Computes a swap (including calldata, estimated input and output amounts
    /// and the required allowance) for the specified order.
    ///
    /// These computed swaps can be used to generate single order solutions.
    pub async fn swap(
        &self,
        order: &dex::Order,
        slippage: &dex::Slippage,
        tokens: &auction::Tokens,
        // Quote-aware lanes report the pool/API estimate for price discovery;
        // executable solves report the order-bounded calldata floor.
        is_quote: bool,
    ) -> Result<dex::Swap, Error> {
        let swap = match self {
            Dex::HyperEvm(h) => h.swap(order, slippage, is_quote).await?,
            Dex::Arc(arc) => arc.swap(order, slippage, is_quote).await?,
            Dex::Bitget(bitget) => bitget.swap(order, slippage, tokens).await?,
            Dex::Curve(curve) => curve.swap(order, slippage, is_quote).await?,
            Dex::Okx(okx) => okx.swap(order, slippage).await?,
            Dex::KyberSwap(kyberswap) => kyberswap.swap(order, slippage, is_quote).await?,
            Dex::Velora(velora) => velora.swap(order, slippage, tokens, is_quote).await?,
            Dex::OpenOcean(openocean) => openocean.swap(order, slippage, tokens).await?,
            Dex::Dodo(dodo) => dodo.swap(order, slippage).await?,
            Dex::Lifi(lifi) => lifi.swap(order, slippage).await?,
            Dex::Enso(enso) => enso.swap(order, slippage).await?,
            Dex::UniswapV4(uniswap) => uniswap.swap(order, slippage, is_quote).await?,
            Dex::Fx(fx) => fx.swap(order, slippage).await?,
            Dex::Pons(pons) => pons.swap(order, slippage).await?,
            Dex::Woofi(woofi) => woofi.swap(order, slippage, is_quote).await?,
            Dex::Elfomo(elfomo) => elfomo.swap(order, slippage, is_quote).await?,
            Dex::Ekubo(ekubo) => ekubo.swap(order, slippage, is_quote).await?,
            Dex::Up33(up33) => up33.swap(order, slippage, is_quote).await?,
            Dex::DirectV3(v3) => v3.swap(order, slippage, is_quote).await?,
            Dex::Metric(metric) => metric.swap(order, slippage, is_quote).await?,
        };
        Ok(swap)
    }
}

/// A categorized error that occurred building a swap with an external DEX/DEX
/// aggregator.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("order type is not supported")]
    OrderNotSupported,
    #[error("no valid swap interaction could be found")]
    NotFound,
    #[error("invalid request")]
    BadRequest,
    #[error("rate limited")]
    RateLimited,
    #[error("unavailable for legal reasons, banned tokens or similar")]
    UnavailableForLegalReasons,
    #[error(transparent)]
    Other(Box<dyn std::error::Error + Send + Sync>),
}

/// A wrapper around [`reqwest::Client`] to pre-set commonly used headers
/// and other properties on each request.
pub(crate) struct Client {
    /// Client to send requests.
    client: reqwest::Client,

    /// Block stream to read the current block.
    block_stream: Option<CurrentBlockWatcher>,
}

impl Client {
    pub fn new(client: reqwest::Client, block_stream: Option<CurrentBlockWatcher>) -> Self {
        Self {
            client,
            block_stream,
        }
    }

    /// Prepares a request builder which already has additional headers set.
    pub fn request(&self, method: reqwest::Method, url: reqwest::Url) -> RequestBuilder {
        let request = self.client.request(method, url);
        if let Some(stream) = &self.block_stream {
            // Set this header to easily support caching in an egress proxy.
            request.header("X-CURRENT-BLOCK-HASH", stream.borrow().hash.to_string())
        } else {
            request
        }
    }
}

impl Error {
    /// for instrumentization purposes
    pub fn format_variant(&self) -> &'static str {
        match self {
            Self::OrderNotSupported => "OrderNotSupported",
            Self::NotFound => "NotFound",
            Self::BadRequest => "BadRequest",
            Self::RateLimited => "RateLimited",
            Self::UnavailableForLegalReasons => "UnavailableForLegalReasons",
            Self::Other(_) => "Other",
        }
    }
}

impl From<arc::Error> for Error {
    fn from(error: arc::Error) -> Self {
        match error {
            arc::Error::OrderNotSupported => Self::OrderNotSupported,
            arc::Error::NotFound => Self::NotFound,
            other => Self::Other(Box::new(other)),
        }
    }
}

impl From<okx::Error> for Error {
    fn from(err: okx::Error) -> Self {
        match err {
            okx::Error::OrderNotSupported => Self::OrderNotSupported,
            okx::Error::NotFound => Self::NotFound,
            okx::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<bitget::Error> for Error {
    fn from(err: bitget::Error) -> Self {
        match err {
            bitget::Error::OrderNotSupported => Self::OrderNotSupported,
            bitget::Error::NotFound => Self::NotFound,
            bitget::Error::MissingDecimals | bitget::Error::BadRequest => Self::BadRequest,
            bitget::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<curve::Error> for Error {
    fn from(err: curve::Error) -> Self {
        match err {
            curve::Error::OrderNotSupported => Self::OrderNotSupported,
            curve::Error::NotFound => Self::NotFound,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<elfomo::Error> for Error {
    fn from(err: elfomo::Error) -> Self {
        match err {
            elfomo::Error::OrderNotSupported => Self::OrderNotSupported,
            elfomo::Error::NotFound => Self::NotFound,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<woofi::Error> for Error {
    fn from(err: woofi::Error) -> Self {
        match err {
            woofi::Error::OrderNotSupported => Self::OrderNotSupported,
            woofi::Error::NotFound => Self::NotFound,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<ekubo::Error> for Error {
    fn from(err: ekubo::Error) -> Self {
        match err {
            ekubo::Error::OrderNotSupported => Self::OrderNotSupported,
            ekubo::Error::NotFound => Self::NotFound,
            ekubo::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<up33::Error> for Error {
    fn from(err: up33::Error) -> Self {
        match err {
            up33::Error::OrderNotSupported => Self::OrderNotSupported,
            up33::Error::NotFound => Self::NotFound,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<kyberswap::Error> for Error {
    fn from(err: kyberswap::Error) -> Self {
        match err {
            kyberswap::Error::OrderNotSupported => Self::OrderNotSupported,
            kyberswap::Error::NotFound | kyberswap::Error::BuildFailed => Self::NotFound,
            kyberswap::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<velora::Error> for Error {
    fn from(err: velora::Error) -> Self {
        match err {
            velora::Error::OrderNotSupported => Self::OrderNotSupported,
            // RateChanged is a transient — the solver caller will retry on the
            // next auction iteration when /prices returns a fresh route.
            velora::Error::NotFound | velora::Error::RateChanged => Self::NotFound,
            velora::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<openocean::Error> for Error {
    fn from(err: openocean::Error) -> Self {
        match err {
            openocean::Error::OrderNotSupported => Self::OrderNotSupported,
            openocean::Error::NotFound => Self::NotFound,
            // Missing token decimals is a permanent per-order reject (OpenOcean
            // takes amounts in decimal units), not a transient — mirror bitget.
            openocean::Error::MissingDecimals => Self::BadRequest,
            openocean::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<dodo::Error> for Error {
    fn from(err: dodo::Error) -> Self {
        match err {
            dodo::Error::OrderNotSupported => Self::OrderNotSupported,
            dodo::Error::NotFound => Self::NotFound,
            dodo::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<lifi::Error> for Error {
    fn from(err: lifi::Error) -> Self {
        match err {
            lifi::Error::OrderNotSupported => Self::OrderNotSupported,
            lifi::Error::NotFound => Self::NotFound,
            lifi::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<enso::Error> for Error {
    fn from(err: enso::Error) -> Self {
        match err {
            enso::Error::OrderNotSupported => Self::OrderNotSupported,
            enso::Error::NotFound => Self::NotFound,
            enso::Error::RateLimited => Self::RateLimited,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<uniswap_v4::Error> for Error {
    fn from(err: uniswap_v4::Error) -> Self {
        match err {
            uniswap_v4::Error::OrderNotSupported => Self::OrderNotSupported,
            uniswap_v4::Error::NotFound => Self::NotFound,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<pons::Error> for Error {
    fn from(err: pons::Error) -> Self {
        match err {
            pons::Error::OrderNotSupported => Self::OrderNotSupported,
            pons::Error::NotFound => Self::NotFound,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<fx::Error> for Error {
    fn from(err: fx::Error) -> Self {
        match err {
            fx::Error::OrderNotSupported => Self::OrderNotSupported,
            fx::Error::NotFound => Self::NotFound,
            _ => Self::Other(Box::new(err)),
        }
    }
}

impl From<direct_v3::Error> for Error {
    fn from(err: direct_v3::Error) -> Self {
        match err {
            direct_v3::Error::OrderNotSupported => Self::OrderNotSupported,
            direct_v3::Error::NotFound => Self::NotFound,
            other => Self::Other(other.into()),
        }
    }
}

impl From<metric::Error> for Error {
    fn from(err: metric::Error) -> Self {
        match err {
            metric::Error::OrderNotSupported => Self::OrderNotSupported,
            metric::Error::NotFound => Self::NotFound,
            other => Self::Other(other.into()),
        }
    }
}
