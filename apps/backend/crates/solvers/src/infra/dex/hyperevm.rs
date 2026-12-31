//! Both solver groups read a bounded Multicall3 at the canonical hash.
//! Individual routes are reconstructed locally. No Multicall is submitted.
use {
    super::Error,
    crate::{
        domain::{dex, eth, order},
        infra::metrics,
    },
    alloy::primitives::{U256, U512, ruint::UintTryFrom},
    ethrpc::block_context::{BlockContext, Error as RpcError, ReadOnlyRpc},
    shared::hyperevm::{self as route, Group},
    std::time::{SystemTime, UNIX_EPOCH},
};

tokio::task_local! {
    pub(crate) static BLOCK: BlockContext;
}

fn fresh(ctx: BlockContext, now: u64) -> bool {
    ctx.chain_id == 999
        && ctx.number != 0
        && !ctx.hash.is_zero()
        && ctx.observed_at_unix_millis <= now
        && now - ctx.observed_at_unix_millis < 5_000
}

#[test]
fn snapshot_is_chain_bound_and_expires() {
    let mut ctx = BlockContext {
        chain_id: 999,
        number: 1,
        hash: [7; 32].into(),
        observed_at_unix_millis: 10_000,
    };
    assert!(fresh(ctx, 10_000));
    assert!(!fresh(ctx, 9_999));
    assert!(!fresh(ctx, 15_000));
    ctx.chain_id = 1;
    assert!(!fresh(ctx, 10_000));
}

pub struct HyperEvm {
    rpc: ReadOnlyRpc,
    group: Group,
}
impl HyperEvm {
    pub fn new(url: reqwest::Url, group: Group) -> Result<Self, RpcError> {
        Ok(Self {
            rpc: ReadOnlyRpc::try_new(url, 999, "ophis-hyperevm/1.0")?,
            group,
        })
    }

    pub async fn swap(
        &self,
        order: &dex::Order,
        slippage: &dex::Slippage,
        is_quote: bool,
    ) -> Result<dex::Swap, Error> {
        let (sell, buy, input) = (order.sell.0, order.buy.0, order.amount.get());
        if order.side != order::Side::Sell || !route::pair(sell, buy) || input.is_zero() {
            return Err(Error::OrderNotSupported);
        }
        let rpc_err = |e: RpcError| Error::Other(Box::new(e));
        let ctx = BLOCK.try_with(|b| *b).map_err(|_| Error::NotFound)?;
        let clock = || {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| Error::BadRequest)
        };
        if !fresh(ctx, clock()?.as_millis() as u64) {
            return Err(Error::NotFound);
        }
        let result = self
            .rpc
            .call_at(ctx, route::MULTICALL, self.group.reads(sell, buy, input))
            .await
            .map_err(rpc_err)?;
        let (venue, quoted) = self.group.best(&result, input).ok_or(Error::NotFound)?;
        let router = venue.router().ok_or(Error::NotFound)?;
        let now = clock()?;
        if !fresh(ctx, now.as_millis() as u64) {
            return Err(Error::NotFound);
        }
        // A conservative quote budget. The driver still simulates the final
        // settlement.
        let gas = U256::from(450_000);
        let bps = metrics::clamp_slippage_bps(
            metrics::Dex::HyperEvm,
            slippage.as_bps().ok_or(Error::BadRequest)?,
            100,
        );
        let bps = if is_quote {
            0
        } else {
            order.bounded_solve_slippage_bps(
                quoted,
                bps,
                eth::Gas(gas + U256::from(dex::SIM_SETTLE_OVERHEAD_GAS)),
                0,
            )
        };
        let min = U256::uint_try_from(
            U512::from(quoted) * U512::from(10_000u16 - bps) / U512::from(10_000u16),
        )
        .map_err(|_| Error::NotFound)?;
        let calldata = venue
            .calldata(sell, buy, input, min, now.as_secs() + 90)
            .ok_or(Error::NotFound)?;
        Ok(dex::Swap {
            calls: vec![dex::Call {
                to: router,
                calldata,
            }],
            input: eth::Asset {
                token: order.sell,
                amount: input,
            },
            output: eth::Asset {
                token: order.buy,
                amount: min,
            },
            allowance: dex::Allowance {
                spender: router,
                amount: dex::Amount::new(input),
            },
            gas: eth::Gas(gas),
        })
    }
}
