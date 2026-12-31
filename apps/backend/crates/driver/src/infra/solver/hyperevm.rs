//! Shared auction block and final signing check for HyperEVM. The settlement
//! selector alone says nothing about the interactions embedded in the call.
use {
    crate::domain::{
        competition::solution::custom_allowlist::MAX_CUSTOM_ALLOWANCE,
        mempools::{HYPEREVM_FEE_LIMIT, HYPEREVM_SUBMIT_LIMIT},
    },
    alloy::{
        consensus::SignableTransaction,
        primitives::{Address, Signature, U256, address},
        sol,
        sol_types::SolCall,
    },
    anyhow::{Context, Result, ensure},
    contracts::GPv2Settlement::GPv2Settlement::settleCall,
    shared::hyperevm::{SETTLEMENT, USDT0, Venue, WRAPPED, router_venue},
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
    function approve(address spender, uint256 amount);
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
    // Either deadline can pass during fsync. Keep the reservation, refuse the signature.
    check()
}

fn envelope(own: Address, tx: &dyn SignableTransaction<Signature>) -> Result<()> {
    ensure!(
        tx.chain_id() == Some(999)
            && tx.nonce() >= 3
            && tx.ty() == 2
            && tx.value().is_zero()
            && (21_000..=1_000_000).contains(&tx.gas_limit())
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
    let (output, swaps) = if (*sell, *buy) == (WRAPPED, USDT0) {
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
        (USDT0, middle.as_slice())
    } else {
        ensure!(
            (*sell, *buy) == (USDT0, NATIVE) && pre.is_empty(),
            "unexpected native payout"
        );
        ensure!(
            matches!((flags, order.signature.len()), (0 | 32, 65) | (96, 20)),
            "unexpected order flags"
        );
        let (unwrap, swaps) = middle.split_last().context("missing unwrap")?;
        ensure!(
            unwrap.target == WRAPPED
                && unwrap.callData.as_ref() == (withdrawCall { amount: *paid }).abi_encode(),
            "unexpected unwrap"
        );
        (WRAPPED, swaps)
    };
    let [approval, swap] = swaps else {
        anyhow::bail!("one approval and swap required")
    };
    ensure!(
        approval.target == *sell
            && approval.callData.as_ref()
                == (approveCall {
                    spender: swap.target,
                    amount: *sold
                })
                .abi_encode(),
        "unexpected token approval"
    );
    let venue = router_venue(swap.target).context("unsupported router")?;
    let data = &swap.callData;
    // Offsets are relative to the four-byte selector. The shared encoder
    // checks every word, including the settlement recipient and fee tier.
    let word = |i: usize| {
        data.get(4 + i * 32..4 + (i + 1) * 32)
            .map(U256::from_be_slice)
            .context("short router call")
    };
    let (min, deadline) = match venue {
        Venue::Woofi => (word(3)?, 0),
        Venue::HyperSwap => (word(5)?, 0),
        _ => {
            let deadline_index = venue.deadline_word().context("missing router deadline")?;
            let time = u64::try_from(word(deadline_index)?)?;
            ensure!(
                time > now && time <= now.saturating_add(120),
                "invalid swap expiry"
            );
            (word(deadline_index + 2)?, time)
        }
    };
    ensure!(
        min >= *paid
            && venue
                .calldata(*sell, output, *sold, min, deadline)
                .as_deref()
                == Some(data.as_ref()),
        "uncovered payout or noncanonical router call"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use {
        super::*,
        alloy::consensus::TxEip1559,
        contracts::GPv2Settlement::{GPv2Interaction::Data as Call, GPv2Trade::Data as Trade},
        shared::hyperevm::{FIRST, SECOND},
    };

    const NOW: u64 = 1_800_000_000;

    fn order(venue: Venue, sale: bool) -> settleCall {
        let spender = venue.router().unwrap();
        let sold = U256::from(100);
        let paid = U256::from(75);
        let (sell, buy, out) = if sale {
            (WRAPPED, USDT0, USDT0)
        } else {
            (USDT0, NATIVE, WRAPPED)
        };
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
                venue.calldata(sell, out, sold, paid, NOW + 60).unwrap(),
            ),
        ];
        if sale {
            pre.push(call(FLOW, wrapAllCall::SELECTOR.to_vec()));
        } else {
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
        for &venue in FIRST.iter().chain(SECOND).filter(|v| v.router().is_some()) {
            for sale in [false, true] {
                let call = order(venue, sale);
                validate(&encode(&call), NOW).unwrap();
                if venue.deadline_word().is_some() {
                    assert!(validate(&encode(&call), NOW + 60).is_err());
                }
            }
        }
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
