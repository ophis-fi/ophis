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

#[derive(Clone, Copy)]
struct Path {
    first: Option<route::Leg>,
    last: route::Leg,
    amount: U256,
}
impl Path {
    fn gas(&self) -> U256 {
        U256::from(if self.first.is_some() {
            700_000
        } else {
            450_000
        })
    }

    fn better_than(&self, current: Self, order: &dex::Order) -> bool {
        let net = |p: Self| {
            let fee = order.solve_fee.fee_in_sell(eth::Gas(p.gas()));
            U512::from(p.amount) * U512::from(order.amount.get().saturating_sub(fee))
        };
        net(*self) > net(current)
    }

    fn calls(&self, min: U256, deadline: u64) -> Result<Vec<dex::Call>, Error> {
        let swap = |leg: route::Leg, min| -> Result<dex::Call, Error> {
            Ok(dex::Call {
                to: leg.pool.0.router().ok_or(Error::NotFound)?,
                calldata: leg.calldata(min, deadline).ok_or(Error::NotFound)?,
            })
        };
        let last = swap(self.last, min)?;
        let Some(first) = self.first else {
            return Ok(vec![last]);
        };
        // The intermediate approval is the first leg's guaranteed output.
        // A short first leg must revert before any settlement funds can be
        // spent.
        Ok(vec![
            swap(first, self.last.input)?,
            dex::Call {
                to: self.last.sell,
                calldata: route::approval(last.to, self.last.input),
            },
            last,
        ])
    }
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

    async fn read(
        &self,
        ctx: BlockContext,
        batch: &route::Batch,
    ) -> Result<Vec<(route::Leg, U256)>, Error> {
        let data = batch.reads().ok_or(Error::NotFound)?;
        let result = self
            .rpc
            .call_at(ctx, route::MULTICALL, data)
            .await
            .map_err(|e| Error::Other(Box::new(e)))?;
        batch.outputs(&result).ok_or(Error::NotFound)
    }

    async fn best(&self, ctx: BlockContext, order: &dex::Order) -> Result<Path, Error> {
        let (sell, buy, input) = (order.sell.0, order.buy.0, order.amount.get());
        // Direct quotes and the first legs share one pinned RPC call.
        let mut batch = route::Batch::default();
        batch.add(sell, buy, [input], Some(self.group));
        for hub in self.group.hubs(sell, buy) {
            batch.add(sell, hub, [input], None);
        }
        let quotes = self.read(ctx, &batch).await?;
        let mut best = quotes
            .iter()
            .copied()
            .filter(|(leg, _)| leg.buy == buy)
            .max_by_key(|(_, out)| *out)
            .map(|(last, amount)| Path {
                first: None,
                last,
                amount,
            });
        let mut follow = route::Batch::default();
        for hub in self.group.hubs(sell, buy) {
            let inputs = quotes
                .iter()
                .filter_map(|(leg, out)| (leg.buy == hub).then_some(*out));
            follow.add(hub, buy, inputs, None);
        }
        if !follow.is_empty() {
            // The relay also signals a reorg as an unavailable read. Keep a
            // direct bid only if the pinned batch itself still verifies.
            for (last, amount) in self.read(ctx, &follow).await? {
                let &(first, _) = quotes
                    .iter()
                    .rfind(|(leg, out)| leg.buy == last.sell && *out == last.input)
                    .ok_or(Error::NotFound)?;
                let candidate = Path {
                    first: Some(first),
                    last,
                    amount,
                };
                if best.is_none_or(|current| candidate.better_than(current, order)) {
                    best = Some(candidate);
                }
            }
        }
        best.ok_or(Error::NotFound)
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
        let ctx = BLOCK.try_with(|b| *b).map_err(|_| Error::NotFound)?;
        let clock = || {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| Error::BadRequest)
        };
        if !fresh(ctx, clock()?.as_millis() as u64) {
            return Err(Error::NotFound);
        }
        let path = self.best(ctx, order).await?;
        let quoted = path.amount;
        let now = clock()?;
        if !fresh(ctx, now.as_millis() as u64) {
            return Err(Error::NotFound);
        }
        // A conservative quote budget. The driver still simulates the final
        // settlement.
        let gas = path.gas();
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
        let calls = path.calls(min, now.as_secs() + 90)?;
        let router = calls.first().ok_or(Error::NotFound)?.to;
        Ok(dex::Swap {
            calls,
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
