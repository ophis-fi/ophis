//! Shared auction block and final signing check for HyperEVM. The settlement
//! selector alone says nothing about the interactions embedded in the call.
use {
    crate::domain::{
        competition::solution::custom_allowlist::{MAX_CUSTOM_ALLOWANCE, RequiredAmounts},
        mempools::{HYPEREVM_FEE_LIMIT, HYPEREVM_GAS_LIMIT, HYPEREVM_SUBMIT_LIMIT},
    },
    alloy::{
        consensus::SignableTransaction,
        primitives::{Address, Signature, U256, address},
        sol,
        sol_types::SolCall,
    },
    anyhow::{Context, Result, ensure},
    contracts::GPv2Settlement::GPv2Settlement::settleCall,
    shared::hyperevm::{self as route, SETTLEMENT, WRAPPED},
    std::time::{SystemTime, UNIX_EPOCH},
};

const FLOW: Address = address!("d031Ce1C577caD1530BD8283CaA6a6a106A5b61B");
const NATIVE: Address = address!("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee");

// Both solver routes run through one driver. Retain the first observation
// through the solve deadline so a late competitor cannot use a newer block.
pub(super) fn pin(
    key: String,
    head: ethrpc::block_stream::BlockInfo,
) -> Option<ethrpc::block_context::BlockContext> {
    use {
        ethrpc::block_context::BlockContext,
        std::{
            collections::HashMap,
            sync::{LazyLock, Mutex},
            time::{Duration, Instant},
        },
    };
    type Pins = HashMap<String, (Instant, BlockContext)>;
    static PINS: LazyLock<Mutex<Pins>> = LazyLock::new(Default::default);
    if key.len() > 150 || key.len() <= 2 || head.number == 0 || head.hash.is_zero() {
        return None;
    }
    let mut pins = PINS.lock().ok()?;
    pins.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(30));
    if pins.len() >= 1024 && !pins.contains_key(&key) {
        return None;
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
    let (at, block) = pins.entry(key).or_insert((
        head.observed_at,
        BlockContext {
            chain_id: 999,
            number: head.number,
            hash: head.hash,
            observed_at_unix_millis: now
                .checked_sub(head.observed_at.elapsed())?
                .as_millis()
                .try_into()
                .ok()?,
        },
    ));
    if at.elapsed() >= Duration::from_secs(5)
        || head.number < block.number
        || (head.number == block.number && head.hash != block.hash)
    {
        return None;
    }
    Some(*block)
}

#[test]
fn both_venues_share_a_block_even_when_the_head_advances() {
    use ethrpc::block_stream::BlockInfo;
    let mut head = BlockInfo {
        number: 10,
        hash: [1; 32].into(),
        ..Default::default()
    };
    let first = pin("a:test".into(), head).unwrap();
    head.hash = [2; 32].into();
    assert!(pin("a:test".into(), head).is_none());
    head.number += 1;
    assert_eq!(pin("a:test".into(), head), Some(first));
    assert_eq!(pin("q:test".into(), head).unwrap().number, 11);
    head.observed_at -= std::time::Duration::from_secs(6);
    assert!(pin("q:old".into(), head).is_none());
}

sol! {
    function withdraw(uint256 amount);
    function wrapAll();
}

pub(super) async fn check(own: Address, tx: &dyn SignableTransaction<Signature>) -> Result<()> {
    let reserve = shared::hyperevm::GasBudget::Settlement.reserve(
        own,
        tx.nonce(),
        tx.gas_limit(),
        tx.max_fee_per_gas(),
        tx.to() == Some(own),
    );
    reserve_checked(|| envelope(own, tx), reserve).await
}

async fn reserve_checked(
    check: impl Fn() -> Result<()>,
    reserve: impl Future<Output = Result<()>>,
) -> Result<()> {
    check()?;
    reserve.await?;
    // Either deadline can pass during fsync. Keep the reservation, refuse the
    // signature.
    check()
}

fn envelope(own: Address, tx: &dyn SignableTransaction<Signature>) -> Result<()> {
    ensure!(
        tx.chain_id() == Some(999)
            && tx.nonce() >= 3
            && tx.ty() == 2
            && tx.value().is_zero()
            && (21_000..=HYPEREVM_GAS_LIMIT).contains(&tx.gas_limit())
            && (1..=HYPEREVM_FEE_LIMIT).contains(&tx.max_fee_per_gas())
            && tx
                .max_priority_fee_per_gas()
                .is_some_and(|tip| tip <= tx.max_fee_per_gas())
            && tx.access_list().is_none_or(|list| list.is_empty()),
        "HyperEVM envelope rejected"
    );
    if tx.to() == Some(own) && tx.input().is_empty() {
        ensure!(tx.gas_limit() == 21_000, "unexpected cancellation gas");
        return Ok(());
    }
    ensure!(tx.to() == Some(SETTLEMENT), "wrong HyperEVM settlement");
    ensure!(
        tx.max_fee_per_gas() <= HYPEREVM_SUBMIT_LIMIT,
        "insufficient headroom for HyperEVM cancellation"
    );
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    validate(tx.input(), now)
}

fn validate(input: &[u8], now: u64) -> Result<()> {
    // The driver appends one big-endian auction ID. Re-encoding excludes
    // ambiguous offsets, extra bytes and noncanonical ABI words.
    ensure!(
        (12..=4096).contains(&input.len()),
        "unexpected settlement length"
    );
    let (body, id) = input.split_at(input.len() - 8);
    ensure!(i64::from_be_bytes(id.try_into()?) > 0, "missing auction");
    let call = settleCall::abi_decode_validate(body)?;
    ensure!(call.abi_encode() == body, "noncanonical settlement");
    let [order] = call.trades.as_slice() else {
        anyhow::bail!("one trade required")
    };
    let [a, b, sell, buy] = call.tokens.as_slice() else {
        anyhow::bail!("unexpected tokens")
    };
    let [p, q, paid, sold] = call.clearingPrices.as_slice() else {
        anyhow::bail!("unexpected prices")
    };
    ensure!(
        ((*a, *b) == (*sell, *buy) || (*a, *b) == (*buy, *sell))
            && !p.is_zero()
            && !q.is_zero()
            && order.sellTokenIndex == U256::from(2)
            && order.buyTokenIndex == U256::from(3)
            && !sold.is_zero()
            && *sold <= MAX_CUSTOM_ALLOWANCE
            && *sold == order.sellAmount
            && order.executedAmount == *sold
            && order.feeAmount.is_zero()
            && !order.buyAmount.is_zero()
            && *paid >= order.buyAmount
            && paid.checked_mul(*sold).is_some()
            && u64::from(order.validTo) > now,
        "unexpected HyperEVM order or clearing amount"
    );
    let [pre, middle, post] = &call.interactions;
    ensure!(
        post.is_empty()
            && call
                .interactions
                .iter()
                .flatten()
                .all(|i| i.value.is_zero()),
        "unexpected post-interaction or native value"
    );
    let flags = u8::try_from(order.flags)?;
    let (output, swaps) = if *sell == WRAPPED {
        let [wrap] = pre.as_slice() else {
            anyhow::bail!("native order requires wrapAll")
        };
        ensure!(
            flags == 64
                && order.signature.as_ref() == FLOW.as_slice().repeat(2)
                && wrap.target == FLOW
                && wrap.callData.as_ref() == wrapAllCall::SELECTOR,
            "unexpected native deposit"
        );
        (*buy, middle.as_slice())
    } else {
        ensure!(
            pre.is_empty()
                && *buy != WRAPPED
                && matches!((flags, order.signature.len()), (0 | 32, 65) | (96, 20)),
            "unexpected ERC20 order"
        );
        if *buy == NATIVE {
            let (unwrap, swaps) = middle.split_last().context("missing unwrap")?;
            ensure!(
                unwrap.target == WRAPPED
                    && unwrap.callData.as_ref() == (withdrawCall { amount: *paid }).abi_encode(),
                "unexpected unwrap"
            );
            (WRAPPED, swaps)
        } else {
            (*buy, middle.as_slice())
        }
    };
    let [approval, first, ..] = swaps else {
        anyhow::bail!("missing token approval or swap")
    };
    ensure!(
        approval.target == *sell
            && approval.callData.as_ref() == route::approval(first.target, *sold),
        "unexpected token approval"
    );
    let route: Vec<_> = swaps[1..]
        .iter()
        .map(|call| (call.target, call.callData.as_ref()))
        .collect();
    ensure!(
        route_minimum(*sell, output, *sold, &route, now)? >= *paid,
        "uncovered payout"
    );
    Ok(())
}

// Both the solver response and final settlement must describe the same
// bounded shape. The intermediate approval can spend only the amount
// guaranteed by the preceding swap, never a pre-existing balance.
fn route_minimum(
    sell: Address,
    buy: Address,
    input: U256,
    calls: &[(Address, &[u8])],
    now: u64,
) -> Result<U256> {
    ensure!(
        route::pair(sell, buy) && input <= MAX_CUSTOM_ALLOWANCE,
        "unsupported HyperEVM assets"
    );
    let (from, amount, (router, data)) = match calls {
        [single] => (sell, input, *single),
        [(router, data), (token, approval), last] => {
            ensure!(
                route::HUBS.contains(token) && *token != sell && *token != buy,
                "invalid intermediate asset"
            );
            let amount = route::swap_minimum(*router, data, sell, *token, input, now)
                .context("invalid first swap")?;
            ensure!(
                amount <= MAX_CUSTOM_ALLOWANCE && *approval == route::approval(last.0, amount),
                "invalid intermediate approval"
            );
            (*token, amount, *last)
        }
        _ => anyhow::bail!("unexpected HyperEVM route"),
    };
    route::swap_minimum(router, data, from, buy, amount, now).context("invalid final swap")
}

pub(super) fn validate_hops(
    calls: &[solvers_dto::solution::Interaction],
    required: Option<RequiredAmounts>,
    settlement: Address,
) -> Result<()> {
    use solvers_dto::solution::Interaction::Custom;
    let [Custom(first), Custom(approval), Custom(last)] = calls else {
        anyhow::bail!("expected two swaps with one approval")
    };
    let order = required.context("missing HyperEVM fulfillment")?;
    let ([input], [allowance], [output]) = (
        first.inputs.as_slice(),
        first.allowances.as_slice(),
        last.outputs.as_slice(),
    ) else {
        anyhow::bail!("invalid HyperEVM route accounting")
    };
    ensure!(
        settlement == SETTLEMENT
            && [first, approval, last]
                .iter()
                .all(|c| !c.internalize && c.value.is_zero())
            && first.outputs.is_empty()
            && approval.inputs.is_empty()
            && approval.outputs.is_empty()
            && approval.allowances.is_empty()
            && last.inputs.is_empty()
            && last.allowances.is_empty()
            && input.token == order.sell_token
            && input.amount == order.max_input
            && allowance.token == input.token
            && allowance.amount == input.amount
            && allowance.spender == first.target
            && output.token == order.buy_token
            && output.amount >= order.min_output,
        "invalid HyperEVM route accounting"
    );
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let route = [first, approval, last].map(|c| (c.target, c.calldata.as_slice()));
    ensure!(
        route_minimum(input.token, output.token, input.amount, &route, now)? == output.amount,
        "incorrect HyperEVM route output"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        crate::domain::competition::solution::custom_allowlist::hyperevm_pool_cases,
        alloy::consensus::TxEip1559,
        contracts::GPv2Settlement::{GPv2Interaction::Data as Call, GPv2Trade::Data as Trade},
        shared::hyperevm::{USDT0, Venue},
    };

    sol! {function approve(address spender,uint256 amount);}

    const NOW: u64 = 1_800_000_000;

    fn order(venue: Venue, sale: bool) -> settleCall {
        let (sell, out) = if sale {
            (WRAPPED, USDT0)
        } else {
            (USDT0, WRAPPED)
        };
        direct_order(venue.direct(sell, out).unwrap(), sell, out)
    }

    fn direct_order(pool: route::Pool, sell: Address, out: Address) -> settleCall {
        let spender = pool.0.router().unwrap();
        let sold = U256::from(100);
        let paid = U256::from(75);
        let sale = sell == WRAPPED;
        let buy = if out == WRAPPED { NATIVE } else { out };
        let call = |target, data: Vec<u8>| Call {
            target,
            value: U256::ZERO,
            callData: data.into(),
        };
        let mut pre = vec![];
        let mut main = vec![
            call(
                sell,
                approveCall {
                    spender,
                    amount: sold,
                }
                .abi_encode(),
            ),
            call(
                spender,
                pool.calldata(sell, out, sold, paid, NOW + 60).unwrap(),
            ),
        ];
        if sale {
            pre.push(call(FLOW, wrapAllCall::SELECTOR.to_vec()));
        } else if buy == NATIVE {
            main.push(call(WRAPPED, withdrawCall { amount: paid }.abi_encode()));
        }
        settleCall {
            tokens: vec![sell, buy, sell, buy],
            clearingPrices: vec![paid, sold, paid, sold],
            trades: vec![Trade {
                sellTokenIndex: U256::from(2),
                buyTokenIndex: U256::from(3),
                receiver: Address::repeat_byte(0x11),
                sellAmount: sold,
                buyAmount: paid,
                executedAmount: sold,
                flags: U256::from(if sale { 64 } else { 96 }),
                validTo: u32::MAX,
                signature: if sale {
                    FLOW.as_slice().repeat(2)
                } else {
                    vec![0x11; 20]
                }
                .into(),
                ..Default::default()
            }],
            interactions: [pre, main, vec![]],
        }
    }

    fn encode(call: &settleCall) -> Vec<u8> {
        let mut bytes = call.abi_encode();
        bytes.extend(1_i64.to_be_bytes());
        bytes
    }

    #[test]
    fn signed_payload_matches_all_direct_routes_in_both_directions() {
        for (a, b, pool) in hyperevm_pool_cases() {
            for (sell, buy) in [(a, b), (b, a)] {
                let call = direct_order(pool, sell, buy);
                validate(&encode(&call), NOW).unwrap();
                if pool.0.deadline_word().is_some() {
                    assert!(validate(&encode(&call), NOW + 60).is_err());
                }
            }
        }
    }

    fn routed(sell: Address, via: Address, buy: Address, now: u64) -> settleCall {
        let mut tx = order(Venue::ProjectX, sell == WRAPPED);
        tx.tokens = vec![sell, buy, sell, buy];
        let last = if buy == NATIVE { WRAPPED } else { buy };
        let mut calls = Vec::new();
        let mid = U256::from(90);
        for (a, b, x, y) in [
            (sell, via, U256::from(100), mid),
            (via, last, mid, U256::from(75)),
        ] {
            let pool = route::pools(a, b)[0];
            let target = pool.0.router().unwrap();
            calls.push(Call {
                target: a,
                value: U256::ZERO,
                callData: route::approval(target, x).into(),
            });
            calls.push(Call {
                target,
                value: U256::ZERO,
                callData: pool.calldata(a, b, x, y, now + 60).unwrap().into(),
            });
        }
        if buy == NATIVE {
            calls.push(tx.interactions[1].pop().unwrap());
        }
        tx.interactions[1] = calls;
        tx
    }

    #[test]
    fn native_and_token_routes_match_both_guards() {
        use {
            route::USDC,
            solvers_dto::solution::{Allowance, Asset, CustomInteraction, Interaction::Custom},
        };
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        for (sell, via, buy) in [
            (WRAPPED, USDC, USDT0),
            (USDT0, USDC, NATIVE),
            (USDT0, WRAPPED, USDC),
        ] {
            let tx = routed(sell, via, buy, now);
            validate(&encode(&tx), now).unwrap();
            let required = RequiredAmounts {
                sell_token: sell,
                buy_token: if buy == NATIVE { WRAPPED } else { buy },
                max_input: U256::from(100),
                min_output: U256::from(75),
                arc_v4_input: None,
            };
            let mut custom: Vec<_> = tx.interactions[1][1..4]
                .iter()
                .map(|call| CustomInteraction {
                    target: call.target,
                    value: call.value,
                    calldata: call.callData.to_vec(),
                    internalize: false,
                    allowances: vec![],
                    inputs: vec![],
                    outputs: vec![],
                })
                .collect();
            let spender = custom[0].target;
            custom[0].allowances.push(Allowance {
                token: sell,
                spender,
                amount: required.max_input,
            });
            custom[0].inputs.push(Asset {
                token: sell,
                amount: required.max_input,
            });
            custom[2].outputs.push(Asset {
                token: required.buy_token,
                amount: required.min_output,
            });
            let check = |calls: &[CustomInteraction]| {
                validate_hops(
                    &calls.iter().cloned().map(Custom).collect::<Vec<_>>(),
                    Some(required),
                    SETTLEMENT,
                )
            };
            check(&custom).unwrap();
            for mutate in [
                (|x: &mut [CustomInteraction]| x[0].allowances[0].amount = U256::MAX)
                    as fn(&mut [CustomInteraction]),
                |x| x[1].internalize = true,
                |x| x[1].target = USDT0,
                |x| x[1].calldata[35] ^= 1,
                |x| x[1].calldata[67] ^= 1,
                |x| x[2].outputs[0].amount += U256::ONE,
                |x| x[2].value = U256::ONE,
            ] {
                let mut changed = custom.clone();
                mutate(&mut changed);
                assert!(check(&changed).is_err());
            }
        }
    }

    #[test]
    fn typed_erc20_orders_fit_the_signer_envelope() {
        let tokens = || {
            chain::hyperevm::ASSETS
                .iter()
                .map(|&(token, _)| token)
                .filter(|&token| token != WRAPPED)
        };
        for sell in tokens() {
            for buy in tokens().filter(|&token| token != sell) {
                let mut tx = routed(sell, WRAPPED, buy, NOW);
                tx.trades[0].flags = U256::ZERO;
                tx.trades[0].signature = vec![0x11; 65].into();
                validate(&encode(&tx), NOW).unwrap();
            }
        }
    }

    #[test]
    fn signer_rejects_changes_to_either_leg_or_approval() {
        let reject = |edit: fn(&mut settleCall)| {
            let mut tx = routed(USDT0, WRAPPED, route::USDC, NOW);
            edit(&mut tx);
            assert!(validate(&encode(&tx), NOW).is_err());
        };
        reject(|t| t.interactions[1][1].target = Address::ZERO);
        reject(|t| t.interactions[1][2].target = USDT0);
        reject(|t| {
            t.interactions[1][2].callData =
                route::approval(t.interactions[1][3].target, U256::MAX).into()
        });
        reject(|t| t.interactions[1].swap(1, 3));
        reject(|t| {
            t.interactions[1][3].callData = route::pools(WRAPPED, route::USDC)[0]
                .calldata(
                    WRAPPED,
                    route::USDC,
                    U256::from(91),
                    U256::from(75),
                    NOW + 60,
                )
                .unwrap()
                .into()
        });
        reject(|t| {
            t.interactions[1][3].callData = route::pools(WRAPPED, route::USDC)[0]
                .calldata(
                    WRAPPED,
                    route::USDC,
                    U256::from(90),
                    U256::from(74),
                    NOW + 60,
                )
                .unwrap()
                .into()
        });
        reject(|t| t.trades[0].flags = U256::from(64));
        reject(|t| t.tokens[3] = WRAPPED);
        reject(|t| t.interactions[1].truncate(3));
    }

    #[test]
    fn rejects_changed_orders_and_embedded_calls() {
        let reject = |edit: fn(&mut settleCall)| {
            let mut call = order(Venue::HyperSwap, false);
            edit(&mut call);
            assert!(validate(&encode(&call), NOW).is_err());
        };
        reject(|c| c.trades.clear());
        reject(|c| c.trades[0].validTo = NOW as u32);
        reject(|c| c.trades[0].feeAmount = U256::ONE);
        reject(|c| c.trades[0].signature = Default::default());
        reject(|c| c.trades[0].buyTokenIndex = U256::ONE);
        reject(|c| c.tokens[3] = WRAPPED);
        reject(|c| {
            c.interactions[1].remove(0);
        });
        reject(|c| c.trades[0].flags |= U256::from(2));
        reject(|c| c.trades[0].buyAmount += U256::ONE);
        reject(|c| c.clearingPrices[2] += U256::ONE);
        reject(|c| {
            c.interactions[1][0].callData = approveCall {
                spender: Venue::HyperSwap.router().unwrap(),
                amount: U256::MAX,
            }
            .abi_encode()
            .into()
        });
        reject(|c| c.interactions[1][1].target = Address::ZERO);
        reject(|c| c.interactions[1][1].value = U256::ONE);
        reject(|c| {
            c.interactions[1][1].callData = Venue::HyperSwap
                .direct(USDT0, WRAPPED)
                .unwrap()
                .calldata(USDT0, WRAPPED, U256::from(100), U256::ONE, 0)
                .unwrap()
                .into()
        });
        reject(|c| {
            c.interactions[1][2].callData = withdrawCall { amount: U256::MAX }.abi_encode().into()
        });
        reject(|c| c.interactions[2] = c.interactions[1].clone());
        let mut sale = order(Venue::Woofi, true);
        let mut raw = encode(&sale);
        raw.push(0);
        assert!(validate(&raw, NOW).is_err());
        sale.interactions[0][0].target = Address::ZERO;
        assert!(validate(&encode(&sale), NOW).is_err());
    }

    #[tokio::test]
    async fn refuses_expiry_during_journal_write() {
        for venue in [Venue::HyperSwap, Venue::ProjectX] {
            let mut trade = order(venue, true);
            if venue == Venue::HyperSwap {
                trade.trades[0].validTo = (NOW + 60) as u32;
            }
            let data = encode(&trade);
            let clock = std::cell::Cell::new(NOW);
            let result = reserve_checked(|| validate(&data, clock.get()), async {
                clock.set(NOW + 60);
                Ok(())
            })
            .await;
            assert_eq!(clock.get(), NOW + 60);
            assert!(result.is_err());
        }
    }

    #[tokio::test]
    async fn signing_is_chain_and_fee_bound_including_cancellations() {
        let own = Address::repeat_byte(1);
        let mut tx = TxEip1559 {
            chain_id: 999,
            nonce: 3,
            gas_limit: 800_000,
            max_fee_per_gas: 2_212_389_380,
            to: SETTLEMENT.into(),
            input: encode(&order(Venue::HyperSwap, true)).into(),
            ..Default::default()
        };
        envelope(own, &tx).unwrap();
        assert!(check(own, &tx).await.is_err()); // Unknown signer.
        tx.nonce = 4;
        envelope(own, &tx).unwrap();
        tx.nonce = 2;
        assert!(envelope(own, &tx).is_err());
        tx.nonce = 3;
        tx.chain_id = 10;
        assert!(envelope(own, &tx).is_err());
        tx.chain_id = 999;
        tx.max_fee_per_gas += 1;
        assert!(envelope(own, &tx).is_err());
        tx.max_fee_per_gas -= 1;
        tx.max_priority_fee_per_gas = tx.max_fee_per_gas + 1;
        assert!(envelope(own, &tx).is_err());
        tx.max_priority_fee_per_gas = 1;
        tx.gas_limit = 1_000_001;
        assert!(envelope(own, &tx).is_err());
        tx.to = own.into();
        tx.input = Default::default();
        tx.gas_limit = 21_001;
        assert!(envelope(own, &tx).is_err());
        tx.gas_limit = 21_000;
        tx.max_fee_per_gas = 2_500_000_000;
        envelope(own, &tx).unwrap();
        tx.max_fee_per_gas += 1;
        assert!(envelope(own, &tx).is_err());
        tx.max_fee_per_gas -= 1;
        tx.nonce = 2;
        assert!(envelope(own, &tx).is_err());
        tx.nonce = 3;
        tx.value = U256::ONE;
        assert!(envelope(own, &tx).is_err());
    }
}
