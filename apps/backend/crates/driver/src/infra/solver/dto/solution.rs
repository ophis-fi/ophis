use {
    crate::{
        domain::{
            self,
            competition::{self},
            liquidity,
        },
        infra::Solver,
    },
    alloy::primitives::Bytes,
    app_data::AppDataHash,
    eth_domain_types as eth,
    itertools::Itertools,
    model::{
        DomainSeparator,
        order::{BuyTokenDestination, OrderData, OrderKind, SellTokenSource},
    },
    simulator::encoding::WrapperCall,
    std::{collections::HashMap, str::FromStr},
};

fn required_custom_amounts(
    solution: &solvers_dto::solution::Solution,
    orders: &[competition::Order],
    weth: eth::WrappedNativeToken,
    chain_id: u64,
) -> Result<Option<competition::solution::custom_allowlist::RequiredAmounts>, super::Error> {
    const FXUSD: alloy::primitives::Address =
        alloy::primitives::address!("085780639CC2cACd35E474e71f4d000e2405d8f6");
    let protected_interactions: Vec<_> = solution
        .interactions
        .iter()
        .filter_map(|interaction| {
            let solvers_dto::solution::Interaction::Custom(custom) = interaction else {
                return None;
            };
            competition::solution::custom_allowlist::is_protected_target(custom.target, chain_id)
                .then_some(custom.target)
        })
        .collect();
    if protected_interactions.is_empty() {
        return Ok(None);
    }
    let arc_v4 = protected_interactions.as_slice() == [shared::arc_routes::V4_ROUTER];
    let two_pool = chain_id == 999 && protected_interactions.len() == 2;
    if solution.trades.len() != 1
        || !solution.pre_interactions.is_empty()
        || solution.interactions.len()
            != if two_pool {
                3
            } else if arc_v4 {
                2
            } else {
                1
            }
        || !solution.post_interactions.is_empty()
        || (!two_pool && protected_interactions.len() != 1)
    {
        return Err(super::Error(
            "protected direct-liquidity solutions require exactly one fulfillment and one \
             interaction sequence"
                .to_owned(),
        ));
    }
    let solvers_dto::solution::Trade::Fulfillment(fulfillment) = &solution.trades[0] else {
        return Ok(None);
    };
    let Some(order) = orders.iter().find(|order| order.uid == fulfillment.order.0) else {
        return Ok(None);
    };
    let sell = alloy::primitives::Address::from(order.sell.token.as_erc20(weth));
    let buy = alloy::primitives::Address::from(order.buy.token.as_erc20(weth));
    let arc_v4_input = if arc_v4 {
        // Arc multi-interaction exception: exactly the sold ERC20's
        // transfer first, then the protected v4 router. Both calls undergo
        // canonical calldata and fulfillment-bound amount checks below.
        let [
            solvers_dto::solution::Interaction::Custom(funding),
            solvers_dto::solution::Interaction::Custom(swap),
        ] = solution.interactions.as_slice()
        else {
            return Err(super::Error(
                "invalid Arc v4 funding/swap bundle".to_owned(),
            ));
        };
        if funding.target != sell || swap.target != shared::arc_routes::V4_ROUTER {
            return Err(super::Error("invalid Arc v4 funding/swap order".to_owned()));
        }
        Some(
            funding
                .inputs
                .first()
                .filter(|_| funding.inputs.len() == 1)
                .ok_or_else(|| super::Error("expected one Arc v4 funding input".to_owned()))?
                .amount,
        )
    } else {
        None
    };
    // Metric is the only protected route that fills BUY orders. They run the
    // same exact-input router call as SELL orders; the exact-output calls,
    // which pull less than their approval by design, never decode.
    let buy_side = order.side == competition::order::Side::Buy;
    if (buy_side && protected_interactions[0] != shared::metric::ROUTER)
        || (protected_interactions[0] == FXUSD && sell != FXUSD)
    {
        return Err(super::Error(
            "protected direct-liquidity interaction does not match a SELL fulfillment".to_owned(),
        ));
    }
    let sell_price = solution
        .prices
        .get(&sell)
        .copied()
        .ok_or_else(|| super::Error("missing protected sell clearing price".to_owned()))?;
    let buy_price = solution
        .prices
        .get(&buy)
        .copied()
        .filter(|price| !price.is_zero())
        .ok_or_else(|| super::Error("missing or zero protected buy clearing price".to_owned()))?;
    let executed = eth::U256::from(fulfillment.executed_amount);
    if buy_side {
        // `executed` is the bought amount. The trader pays
        // `executed * buy_price / sell_price` plus the fee; the router may
        // spend no more than that first term (rounded down) and must return
        // at least `executed`.
        let max_input = executed
            .checked_mul(buy_price)
            .and_then(|paid| paid.checked_div(sell_price))
            .ok_or_else(|| super::Error("protected clearing amount overflow".to_owned()))?;
        return Ok(Some(
            competition::solution::custom_allowlist::RequiredAmounts {
                sell_token: sell,
                buy_token: buy,
                max_input,
                min_output: executed,
                arc_v4_input,
            },
        ));
    }
    let amount_in = executed
        .checked_add(fulfillment.fee.unwrap_or_default())
        .ok_or_else(|| super::Error("protected fulfillment input overflow".to_owned()))?;
    let numerator = executed
        .checked_mul(sell_price)
        .ok_or_else(|| super::Error("protected clearing amount overflow".to_owned()))?;
    let quotient = numerator / buy_price;
    let required = quotient
        .checked_add(eth::U256::from(
            (numerator % buy_price != eth::U256::ZERO) as u8,
        ))
        .ok_or_else(|| super::Error("protected clearing amount overflow".to_owned()))?;
    Ok(Some(
        competition::solution::custom_allowlist::RequiredAmounts {
            sell_token: sell,
            buy_token: buy,
            max_input: amount_in,
            min_output: required,
            arc_v4_input,
        },
    ))
}

/// Validate a solver-supplied raw `Call`-style interaction (used for
/// `pre_interactions` and `post_interactions`) against the driver-level
/// allowlist + value cap. Emits the `custom_interaction_rejected` metric
/// plus structured warn on rejection, and returns a deserialization-style
/// error so the caller propagates it via the standard `?` chain.
///
/// Phase 2 audit C2 layer-2 / PR-E Codex HIGH closure (2026-05-22):
/// without this check, a solver could route arbitrary calls through
/// pre/post slots and bypass the `Custom` allowlist entirely.
///
/// WIRING INVARIANT — DO NOT REMOVE WITHOUT REPLACEMENT:
/// Every solver-supplied `Call` mapping in this file must call this
/// function. The two known sites are tagged on their first line with
/// a curly-brace token (intentionally unusual so it cannot appear in
/// prose by accident). A unit test in `custom_allowlist::tests::
/// wiring_markers_present_*` asserts exactly 2 such tags exist; if you
/// remove or split a wiring site, update both the tag count and that
/// test in lockstep.
fn validate_raw_interaction(
    target: alloy::primitives::Address,
    value: alloy::primitives::U256,
    solver: &crate::infra::Solver,
    kind: &'static str,
) -> Result<(), super::Error> {
    let chain_id = solver.eth.chain().id();
    // Precedence: target check first (broader gate), then value cap.
    // Intentional — mirrors the ordering in `custom_allowlist::validate()`
    // for Custom interactions. On combined failure the metric labels the
    // broader violation (`target_not_allowed`), matching the principle of
    // surfacing the structural mistake rather than the numeric one.
    let validate = competition::solution::custom_allowlist::validate_target(target, chain_id)
        .and_then(|()| competition::solution::custom_allowlist::validate_value(value));
    if let Err(err) = validate {
        crate::infra::observe::metrics::get()
            .custom_interaction_rejected
            .with_label_values(&[
                solver.name().as_str(),
                &chain_id.to_string(),
                err.metric_reason(),
            ])
            .inc();
        tracing::warn!(
            solver = %solver.name(),
            chain_id,
            kind,
            reason = err.metric_reason(),
            error = %err,
            "rejecting solver raw interaction"
        );
        return Err(super::Error(format!(
            "Solver {kind} rejected by driver allowlist: {err}"
        )));
    }
    Ok(())
}

#[derive(derive_more::From)]
pub struct Solutions(Vec<solvers_dto::solution::Solution>);

impl Solutions {
    const MAX_BASE_POINT: u32 = 10000;

    pub fn into_domain(
        self,
        auction: &competition::Auction,
        liquidity: &[liquidity::Liquidity],
        weth: eth::WrappedNativeToken,
        solver: Solver,
        flashloan_hints: &HashMap<competition::order::Uid, domain::flashloan::Flashloan>,
    ) -> Result<Vec<competition::Solution>, super::Error> {
        let haircut_bps = solver.haircut_bps();

        self.0
            .into_iter()
            .map(|solution| {
                // A solver response is untrusted independently of order app-data.
                // Wrappers replace the transaction target and cannot be accepted
                // without an authenticated wrapper execution policy.
                if !solution.wrappers.is_empty() {
                    return Err(super::Error("wrappers are not supported".to_owned()));
                }
                let required_custom_amounts = required_custom_amounts(
                    &solution,
                    auction.orders(),
                    weth,
                    solver.eth.chain().id(),
                )?;
                // Validate the entire two-pool bundle before consuming the DTO.
                // The intermediate approval is never valid as a standalone call.
                let hyper_hops = solver.eth.chain().id() == 999 && solution.interactions.len() == 3;
                if hyper_hops {
                    super::super::hyperevm::validate_hops(
                        &solution.interactions,
                        required_custom_amounts,
                        *solver.eth.contracts().settlement().address(),
                    )
                    .map_err(|err| super::Error(err.to_string()))?;
                }
                competition::Solution::new(
                    competition::solution::Id::new(solution.id),
                    solution
                        .trades
                        .iter()
                        .map(|trade| match trade {
                            solvers_dto::solution::Trade::Fulfillment(fulfillment) => {
                                let order = auction
                                    .orders()
                                    .iter()
                                    .find(|order| order.uid == fulfillment.order.0)
                                    // TODO this error should reference the UID
                                    .ok_or(super::Error(
                                        "invalid order UID specified in fulfillment".to_owned(),
                                    ))?
                                    .clone();

                                // Calculate haircut fee for conservative bidding.
                                // This reduces reported surplus without affecting executed amounts.
                                let haircut_fee = if haircut_bps > 0 {
                                    eth::U256::from(fulfillment.executed_amount)
                                        .checked_mul(eth::U256::from(haircut_bps))
                                        .and_then(|v| {
                                            v.checked_div(eth::U256::from(Self::MAX_BASE_POINT))
                                        })
                                        .unwrap_or_default()
                                } else {
                                    Default::default()
                                };

                                competition::solution::trade::Fulfillment::new(
                                    order,
                                    fulfillment.executed_amount.into(),
                                    match fulfillment.fee {
                                        Some(fee) => competition::solution::trade::Fee::Dynamic(
                                            competition::order::SellAmount(fee),
                                        ),
                                        None => competition::solution::trade::Fee::Static,
                                    },
                                    haircut_fee,
                                )
                                    .map(competition::solution::Trade::Fulfillment)
                                    .map_err(|err| super::Error(format!("invalid fulfillment: {err}")))
                            }
                            solvers_dto::solution::Trade::Jit(jit) => {
                                let jit_order: JitOrder = jit.order.clone().into();
                                Ok(competition::solution::Trade::Jit(
                                    competition::solution::trade::Jit::new(
                                        competition::order::Jit {
                                            uid: jit_order.uid(
                                                solver.eth.contracts().settlement_domain_separator(),
                                            )?,
                                            sell: eth::Asset {
                                                amount: jit_order.0.sell_amount.into(),
                                                token: jit_order.0.sell_token.into(),
                                            },
                                            buy: eth::Asset {
                                                amount: jit_order.0.buy_amount.into(),
                                                token: jit_order.0.buy_token.into(),
                                            },
                                            receiver: jit_order.0.receiver,
                                            partially_fillable: jit_order.0.partially_fillable,
                                            valid_to: jit_order.0.valid_to.into(),
                                            app_data: jit_order.0.app_data.into(),
                                            side: match jit_order.0.kind {
                                                solvers_dto::solution::Kind::Sell => {
                                                    competition::order::Side::Sell
                                                }
                                                solvers_dto::solution::Kind::Buy => {
                                                    competition::order::Side::Buy
                                                }
                                            },
                                            sell_token_balance: match jit_order.0.sell_token_balance {
                                                solvers_dto::solution::SellTokenBalance::Erc20 => {
                                                    competition::order::SellTokenBalance::Erc20
                                                }
                                                solvers_dto::solution::SellTokenBalance::Internal => {
                                                    competition::order::SellTokenBalance::Internal
                                                }
                                                solvers_dto::solution::SellTokenBalance::External => {
                                                    competition::order::SellTokenBalance::External
                                                }
                                            },
                                            buy_token_balance: match jit_order.0.buy_token_balance {
                                                solvers_dto::solution::BuyTokenBalance::Erc20 => {
                                                    competition::order::BuyTokenBalance::Erc20
                                                }
                                                solvers_dto::solution::BuyTokenBalance::Internal => {
                                                    competition::order::BuyTokenBalance::Internal
                                                }
                                            },
                                            signature: jit_order.signature(
                                                solver.eth.contracts().settlement_domain_separator(),
                                            )?,
                                        },
                                        jit.executed_amount.into(),
                                        jit.fee.unwrap_or_default().into(),
                                    )
                                        .map_err(|err| super::Error(format!("invalid JIT trade: {err}")))?,
                                ))
                            }
                        })
                        .try_collect()?,
                    solution
                        .prices
                        .into_iter()
                        .map(|(address, price)| (address.into(), price))
                        .collect(),
                    solution
                        .pre_interactions
                        .into_iter()
                        .map(|interaction| {
                            // {PR-E-WIRING-CALL}
                            // Solver pre_interactions go straight into
                            // settlement calldata via encoding.rs and
                            // would otherwise bypass the Custom allowlist.
                            validate_raw_interaction(
                                interaction.target,
                                interaction.value,
                                &solver,
                                "pre_interaction",
                            )?;
                            Ok::<_, super::Error>(domain::Interaction {
                                target: interaction.target,
                                value: interaction.value.into(),
                                call_data: Bytes::from(interaction.calldata),
                            })
                        })
                        .collect::<Result<Vec<_>, _>>()?,
                    solution
                        .interactions
                        .into_iter()
                        .map(|interaction| match interaction {
                            solvers_dto::solution::Interaction::Custom(interaction) => {
                                let custom = competition::solution::interaction::Custom {
                                    target: interaction.target.into(),
                                    value: interaction.value.into(),
                                    call_data: interaction.calldata.into(),
                                    allowances: interaction
                                        .allowances
                                        .into_iter()
                                        .map(|allowance| {
                                            eth::Allowance {
                                                token: allowance.token.into(),
                                                spender: allowance.spender,
                                                amount: allowance.amount,
                                            }
                                            .into()
                                        })
                                        .collect(),
                                    inputs: interaction
                                        .inputs
                                        .into_iter()
                                        .map(|input| eth::Asset {
                                            amount: input.amount.into(),
                                            token: input.token.into(),
                                        })
                                        .collect(),
                                    outputs: interaction
                                        .outputs
                                        .into_iter()
                                        .map(|input| eth::Asset {
                                            amount: input.amount.into(),
                                            token: input.token.into(),
                                        })
                                        .collect(),
                                    internalize: interaction.internalize,
                                };

                                // C2 layer 2 — driver-level allowlist for
                                // `Custom` interactions. Rejects target /
                                // spender addresses not on the per-chain
                                // allowlist + caps allowance amounts.
                                // Defense-in-depth on top of per-solver
                                // ALLOWLISTs in solvers/src/infra/dex/*.
                                let chain_id = solver.eth.chain().id();
                                if !hyper_hops && let Err(err) =
                                    competition::solution::custom_allowlist::validate_with_settlement(
                                        &custom, chain_id, required_custom_amounts,
                                        Some(*solver.eth.contracts().settlement().address()),
                                    )
                                {
                                    crate::infra::observe::metrics::get()
                                        .custom_interaction_rejected
                                        .with_label_values(&[
                                            solver.name().as_str(),
                                            &chain_id.to_string(),
                                            err.metric_reason(),
                                        ])
                                        .inc();
                                    tracing::warn!(
                                        solver = %solver.name(),
                                        chain_id,
                                        reason = err.metric_reason(),
                                        error = %err,
                                        "rejecting Custom interaction from solver"
                                    );
                                    return Err(super::Error(format!(
                                        "Custom interaction rejected by driver allowlist: {err}"
                                    )));
                                }

                                Ok(competition::solution::Interaction::Custom(custom))
                            }
                            solvers_dto::solution::Interaction::Liquidity(interaction) => {
                                let liquidity_id = usize::from_str(&interaction.id).map_err(|_| super::Error("invalid liquidity ID format".to_owned()))?;
                                let liquidity = liquidity
                                    .iter()
                                    .find(|liquidity| liquidity.id == liquidity_id)
                                    .ok_or(super::Error(
                                        "invalid liquidity ID specified in interaction".to_owned(),
                                    ))?
                                    .to_owned();
                                Ok(competition::solution::Interaction::Liquidity(
                                    competition::solution::interaction::Liquidity {
                                        liquidity,
                                        input: eth::Asset {
                                            amount: interaction.input_amount.into(),
                                            token: interaction.input_token.into(),
                                        },
                                        output: eth::Asset {
                                            amount: interaction.output_amount.into(),
                                            token: interaction.output_token.into(),
                                        },
                                        internalize: interaction.internalize,
                                    },
                                ))
                            }
                        })
                        .try_collect()?,
                    solution
                        .post_interactions
                        .into_iter()
                        .map(|interaction| {
                            // {PR-E-WIRING-CALL}
                            validate_raw_interaction(
                                interaction.target,
                                interaction.value,
                                &solver,
                                "post_interaction",
                            )?;
                            Ok::<_, super::Error>(domain::Interaction {
                                target: interaction.target,
                                value: interaction.value.into(),
                                call_data: interaction.calldata.into(),
                            })
                        })
                        .collect::<Result<Vec<_>, _>>()?,
                    solver.clone(),
                    weth,
                    solution.gas.map(eth::Gas::from),
                    solution
                        .gas_fee_override
                        .map(|o| {
                            Ok(competition::solution::GasFeeOverride {
                                max_fee_per_gas: o.max_fee_per_gas.try_into().map_err(|_| {
                                    super::Error("max_fee_per_gas overflow".to_owned())
                                })?,
                                max_priority_fee_per_gas: o
                                    .max_priority_fee_per_gas
                                    .try_into()
                                    .map_err(|_| {
                                        super::Error(
                                            "max_priority_fee_per_gas overflow".to_owned(),
                                        )
                                    })?,
                            })
                        })
                        .transpose()?,
                    solver.config().fee_handler,
                    auction.surplus_capturing_jit_order_owners(),
                    solution.flashloans
                        // convert the flashloan info provided by the solver
                        .map(|f| f.iter().map(|(order, loan)| (order.into(), loan.clone())).collect())
                        // or copy over the relevant flashloan hints from the solve request
                        .unwrap_or_else(|| solution.trades.iter()
                            .filter_map(|t| {
                                let solvers_dto::solution::Trade::Fulfillment(trade) = &t else {
                                    // we don't have any flashloan data on JIT orders
                                    return None;
                                };
                                let uid = competition::order::Uid::from(&trade.order);
                                Some((
                                    uid,
                                    flashloan_hints.get(&uid)?.into(),
                                ))
                            }).collect()),
                    solution.wrappers.iter().cloned().map(|w| WrapperCall {
                        address: w.address,
                        data: w.data.into(),
                    }).collect(),
                )
                .map_err(|err| match err {
                    competition::solution::error::Solution::InvalidClearingPrices => {
                        super::Error("invalid clearing prices".to_owned())
                    }
                    competition::solution::error::Solution::ProtocolFee(err) => {
                        super::Error(format!("could not incorporate protocol fee: {err}"))
                    }
                    competition::solution::error::Solution::InvalidJitTrade(err) => {
                        super::Error(format!("invalid jit trade: {err}"))
                    }
                })
            })
            .collect()
    }
}

#[derive(derive_more::From)]
pub struct JitOrder(solvers_dto::solution::JitOrder);

impl JitOrder {
    fn raw_order_data(&self) -> OrderData {
        OrderData {
            sell_token: self.0.sell_token,
            buy_token: self.0.buy_token,
            receiver: Some(self.0.receiver),
            sell_amount: self.0.sell_amount,
            buy_amount: self.0.buy_amount,
            valid_to: self.0.valid_to,
            app_data: AppDataHash(self.0.app_data),
            fee_amount: alloy::primitives::U256::ZERO,
            kind: match self.0.kind {
                solvers_dto::solution::Kind::Sell => OrderKind::Sell,
                solvers_dto::solution::Kind::Buy => OrderKind::Buy,
            },
            partially_fillable: self.0.partially_fillable,
            sell_token_balance: match self.0.sell_token_balance {
                solvers_dto::solution::SellTokenBalance::Erc20 => SellTokenSource::Erc20,
                solvers_dto::solution::SellTokenBalance::Internal => SellTokenSource::Internal,
                solvers_dto::solution::SellTokenBalance::External => SellTokenSource::External,
            },
            buy_token_balance: match self.0.buy_token_balance {
                solvers_dto::solution::BuyTokenBalance::Erc20 => BuyTokenDestination::Erc20,
                solvers_dto::solution::BuyTokenBalance::Internal => BuyTokenDestination::Internal,
            },
        }
    }

    fn signature(
        &self,
        domain_separator: &eth::DomainSeparator,
    ) -> Result<competition::order::Signature, super::Error> {
        let mut signature = competition::order::Signature {
            scheme: match self.0.signing_scheme {
                solvers_dto::solution::SigningScheme::Eip712 => {
                    competition::order::signature::Scheme::Eip712
                }
                solvers_dto::solution::SigningScheme::EthSign => {
                    competition::order::signature::Scheme::EthSign
                }
                solvers_dto::solution::SigningScheme::PreSign => {
                    competition::order::signature::Scheme::PreSign
                }
                solvers_dto::solution::SigningScheme::Eip1271 => {
                    competition::order::signature::Scheme::Eip1271
                }
            },
            data: self.0.signature.clone().into(),
            signer: Default::default(),
        };

        let signer = signature
            .to_boundary_signature()
            .and_then(|sig| {
                sig.recover_owner(
                    self.0.signature.as_slice(),
                    &DomainSeparator(domain_separator.0),
                    &self.raw_order_data().hash_struct(),
                )
            })
            .map_err(|e| super::Error(e.to_string()))?;

        if matches!(
            self.0.signing_scheme,
            solvers_dto::solution::SigningScheme::Eip1271
        ) {
            // For EIP-1271 signatures the encoding logic prepends the signer to the raw
            // signature bytes. This leads to the owner being encoded twice in
            // the final settlement calldata unless we remove that from the raw
            // data.
            //
            // Audit Phase 2 finding M4: explicit length check before slicing.
            // Pre-PR `&self.0.signature[20..]` panicked on a malformed EIP-1271
            // signature shorter than 20 bytes (single-solver-induced auction
            // abort, sustained → DoS). Now returns a typed Err that the
            // caller maps to a solver-specific failure metric.
            let sig = self.0.signature.get(20..).ok_or_else(|| {
                super::Error(format!(
                    "EIP-1271 signature too short to strip prepended signer: got {} bytes, need \
                     >= 20",
                    self.0.signature.len()
                ))
            })?;
            signature.data = Bytes::copy_from_slice(sig);
        }

        signature.signer = signer;

        Ok(signature)
    }

    fn uid(&self, domain: &eth::DomainSeparator) -> Result<competition::order::Uid, super::Error> {
        let order_data = self.raw_order_data();
        let signature = self.signature(domain)?;
        Ok(order_data
            .uid(&DomainSeparator(domain.0), signature.signer)
            .0
            .into())
    }
}

#[cfg(test)]
mod protected_interaction_tests {
    use {
        super::*,
        alloy::primitives::{Address, U256, address},
    };

    const TEST_WETH: Address = address!("0Bd7D308f8E1639FAb988df18A8011f41EAcAD73");

    #[test]
    fn protected_native_buy_uses_wrapped_asset_and_clearing_price() {
        let sell = shared::metric::USDG;
        let native = Address::from(eth::ETH_TOKEN);
        let order = protected_order(sell, native);
        for target in [
            shared::metric::ROUTER,
            address!("f0f0F0F0FB0d738452EfD03A28e8be14C76d5f73"),
        ] {
            let mut solution: solvers_dto::solution::Solution = serde_json::from_value(serde_json::json!({
                "id":1,
                "prices": {format!("{sell:#x}"):"990", format!("{TEST_WETH:#x}"):"1000", format!("{native:#x}"):"1"},
                "trades":[{"kind":"fulfillment","order":format!("0x{}", "00".repeat(56)),"executedAmount":"1000"}],
                "interactions":[{"kind":"custom","internalize":false,"target":target,"value":"0","callData":"0x","allowances":[],"inputs":[],"outputs":[]}]
            })).unwrap();
            let amounts = required_custom_amounts(
                &solution,
                std::slice::from_ref(&order),
                TEST_WETH.into(),
                10,
            )
            .unwrap()
            .unwrap();
            assert_eq!((amounts.sell_token, amounts.buy_token), (sell, TEST_WETH));
            assert_eq!(
                (amounts.max_input, amounts.min_output),
                (U256::from(1000), U256::from(990))
            );
            solution.prices.remove(&TEST_WETH);
            assert!(
                required_custom_amounts(
                    &solution,
                    std::slice::from_ref(&order),
                    TEST_WETH.into(),
                    10
                )
                .is_err()
            );
        }
    }

    #[test]
    fn protected_direct_interactions_receive_fulfillment_context() {
        let sell = address!("4200000000000000000000000000000000000006");
        let buy = address!("0b2C639c533813f4Aa9D7837CAf62653d097Ff85");
        let targets = [
            shared::metric::ROUTER,
            address!("f0f0F0F0FB0d738452EfD03A28e8be14C76d5f73"),
            shared::arc_sushi::ROUTER,
            address!("4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7"),
            address!("833fA253e3A0cb2be15F14Cb0B0Ad0C17dD57b12"),
            address!("a062aE8A9c5e11aaA026fc2670B0D65cCc8B2858"),
            address!("3a63171DD9BebF4D07BC782FECC7eb0b890C2A45"),
            address!("13f4EA83D0bd40E75C8222255bc855a974568Dd4"),
            address!("C35FE0dBABd82f9E347CF6a7d9c795A18c902FbE"),
            address!("b0F223B932B6C2a5CB6e3a6B04AAB82b44eA7C29"),
            address!("FCBBe2Af83F94e7E2a9C35a535B3A04719aFD2Ae"),
            address!("0792a633F0c19c351081CF4B211F68F79bCc9676"),
            address!("e490d7aC34CDf92a3Bd16cd4cA3BB1F1a6671828"),
        ];
        let order = protected_order(sell, buy);
        for target in targets {
            let solution: solvers_dto::solution::Solution =
                serde_json::from_value(serde_json::json!({
                    "id": 1,
                    "prices": {
                        format!("{sell:#x}"): "990",
                        format!("{buy:#x}"): "1000"
                    },
                    "trades": [{
                        "kind": "fulfillment",
                        "order": format!("0x{}", "00".repeat(56)),
                        "executedAmount": "1000"
                    }],
                    "interactions": [{
                        "kind": "custom",
                        "internalize": false,
                        "target": format!("{target:#x}"),
                        "value": "0",
                        "callData": "0x",
                        "allowances": [],
                        "inputs": [],
                        "outputs": []
                    }]
                }))
                .unwrap();

            let context = required_custom_amounts(
                &solution,
                std::slice::from_ref(&order),
                TEST_WETH.into(),
                10,
            )
            .unwrap()
            .unwrap();
            assert_eq!(context.sell_token, sell);
            assert_eq!(context.buy_token, buy);
            assert_eq!(context.max_input, U256::from(1_000));
            assert_eq!(context.min_output, U256::from(990));
            assert!(context.arc_v4_input.is_none());
        }
    }

    #[test]
    fn only_metric_fills_protected_buy_orders() {
        let sell = address!("4200000000000000000000000000000000000006");
        let buy = address!("0b2C639c533813f4Aa9D7837CAf62653d097Ff85");
        let mut order = protected_order(sell, buy);
        order.side = competition::order::Side::Buy;
        // A solver prices a BUY as sell = output, buy = input.
        let amounts = |target: Address, input: &str| {
            let solution = serde_json::from_value(serde_json::json!({
                "id": 1,
                "prices": {format!("{sell:#x}"): "990", format!("{buy:#x}"): input},
                "trades": [{
                    "kind": "fulfillment",
                    "order": format!("0x{}", "00".repeat(56)),
                    "executedAmount": "990",
                    "fee": "7"
                }],
                "interactions": [{
                    "kind": "custom", "internalize": false, "target": target,
                    "value": "0", "callData": "0x", "allowances": [],
                    "inputs": [], "outputs": []
                }]
            }))
            .unwrap();
            required_custom_amounts(
                &solution,
                std::slice::from_ref(&order),
                TEST_WETH.into(),
                10,
            )
        };
        // The router may spend what the trader pays before the fee and must
        // return the whole bought amount.
        let context = amounts(shared::metric::ROUTER, "1010").unwrap().unwrap();
        assert_eq!((context.sell_token, context.buy_token), (sell, buy));
        assert_eq!(
            (context.max_input, context.min_output),
            (U256::from(1010), U256::from(990))
        );
        assert!(amounts(shared::metric::ROUTER, "0").is_err());
        // Every other protected route stays SELL-only.
        assert!(amounts(shared::arc_sushi::ROUTER, "1010").is_err());
        assert!(amounts(address!("833fA253e3A0cb2be15F14Cb0B0Ad0C17dD57b12"), "1010").is_err());
    }

    fn protected_order(sell: Address, buy: Address) -> competition::Order {
        competition::Order {
            uid: competition::order::Uid::default(),
            receiver: None,
            created: 0.into(),
            valid_to: u32::MAX.into(),
            buy: eth::Asset {
                token: buy.into(),
                amount: eth::TokenAmount(U256::from(990)),
            },
            sell: eth::Asset {
                token: sell.into(),
                amount: eth::TokenAmount(U256::from(1_000)),
            },
            side: competition::order::Side::Sell,
            kind: competition::order::Kind::Market,
            app_data: Default::default(),
            partial: competition::order::Partial::No,
            pre_interactions: vec![],
            post_interactions: vec![],
            sell_token_balance: competition::order::SellTokenBalance::Erc20,
            buy_token_balance: competition::order::BuyTokenBalance::Erc20,
            signature: competition::order::Signature {
                scheme: competition::order::signature::Scheme::PreSign,
                data: Bytes::new(),
                signer: Address::ZERO,
            },
            protocol_fees: vec![],
            quote: None,
        }
    }

    #[test]
    fn arc_v4_funding_requires_exactly_one_ordered_atomic_bundle() {
        use shared::arc_routes::{EURC, USDC, V4_ROUTER};
        let mut order = protected_order(USDC, EURC);
        order.kind = competition::order::Kind::Limit;
        order.sell.amount = U256::from(2000).into();
        order.buy.amount = U256::from(1600).into();
        order.partial = competition::order::Partial::Yes {
            available: competition::order::TargetAmount(U256::from(2000)),
        };
        let orders = [order];
        let custom = |target: Address| {
            serde_json::json!({
                "kind":"custom", "internalize":false, "target":target,
                "value":"0", "callData":"0x", "allowances":[],
                "inputs":[{"token":USDC,"amount":"1000"}], "outputs":[]
            })
        };
        let bundle = serde_json::json!({
            "id":1, "prices":{format!("{USDC:#x}"):"990", format!("{EURC:#x}"):"1000"},
            "trades":[{"kind":"fulfillment", "order":format!("0x{}", "00".repeat(56)), "executedAmount":"1000"}],
            "interactions":[custom(USDC),custom(V4_ROUTER)]
        });
        let context = |value| {
            required_custom_amounts(
                &serde_json::from_value(value).unwrap(),
                &orders,
                TEST_WETH.into(),
                5042,
            )
        };
        assert_eq!(
            context(bundle.clone()).unwrap().unwrap().arc_v4_input,
            Some(U256::from(1000))
        );
        let mut with_fee = bundle.clone();
        with_fee["trades"][0]["fee"] = serde_json::json!("10");
        let amounts = context(with_fee).unwrap().unwrap();
        assert_eq!(amounts.max_input, U256::from(1010));
        assert_eq!(amounts.arc_v4_input, Some(U256::from(1000)));
        for interactions in [
            vec![custom(V4_ROUTER)],
            vec![custom(V4_ROUTER), custom(USDC)],
            vec![custom(EURC), custom(V4_ROUTER)],
            vec![custom(USDC), custom(V4_ROUTER), custom(USDC)],
        ] {
            let mut bad = bundle.clone();
            bad["interactions"] = serde_json::json!(interactions);
            assert!(context(bad).is_err());
        }
        for field in ["preInteractions", "postInteractions"] {
            let mut bad = bundle.clone();
            bad[field] = serde_json::json!([{"target":USDC,"value":"0","callData":"0x"}]);
            assert!(context(bad).is_err());
        }
        let mut bad = bundle.clone();
        bad["trades"] = serde_json::json!([bundle["trades"][0], bundle["trades"][0]]);
        assert!(context(bad).is_err());
        let mut standalone = bundle;
        standalone["interactions"] = serde_json::json!([custom(USDC)]);
        assert!(
            context(standalone).unwrap().is_none(),
            "lone ERC20 transfer must not gain the v4 exception"
        );
    }

    #[test]
    fn protected_solution_rejects_an_extra_unprotected_interaction() {
        let protected = address!("833fA253e3A0cb2be15F14Cb0B0Ad0C17dD57b12");
        let unprotected = address!("0000000000000000000000000000000000000001");
        let solution: solvers_dto::solution::Solution = serde_json::from_value(serde_json::json!({
            "id": 1,
            "prices": {},
            "trades": [{
                "kind": "fulfillment",
                "order": format!("0x{}", "00".repeat(56)),
                "executedAmount": "1"
            }],
            "interactions": [
                {
                    "kind": "custom",
                    "internalize": false,
                    "target": format!("{protected:#x}"),
                    "value": "0",
                    "callData": "0x",
                    "allowances": [],
                    "inputs": [],
                    "outputs": []
                },
                {
                    "kind": "custom",
                    "internalize": false,
                    "target": format!("{unprotected:#x}"),
                    "value": "0",
                    "callData": "0x",
                    "allowances": [],
                    "inputs": [],
                    "outputs": []
                }
            ]
        }))
        .unwrap();

        let err = required_custom_amounts(&solution, &[], TEST_WETH.into(), 10).unwrap_err();
        assert!(
            err.0
                .contains("exactly one fulfillment and one interaction")
        );
    }

    fn protected_solution_with_raw_interaction(field: &str) -> solvers_dto::solution::Solution {
        let protected = address!("833fA253e3A0cb2be15F14Cb0B0Ad0C17dD57b12");
        let mut solution = serde_json::json!({
            "id": 1,
            "prices": {},
            "trades": [{
                "kind": "fulfillment",
                "order": format!("0x{}", "00".repeat(56)),
                "executedAmount": "1"
            }],
            "interactions": [{
                "kind": "custom",
                "internalize": false,
                "target": format!("{protected:#x}"),
                "value": "0",
                "callData": "0x",
                "allowances": [],
                "inputs": [],
                "outputs": []
            }]
        });
        solution[field] = serde_json::json!([{
            "target": "0x0000000000000000000000000000000000000001",
            "value": "0",
            "callData": "0x"
        }]);
        serde_json::from_value(solution).unwrap()
    }

    #[test]
    fn protected_solution_rejects_a_pre_interaction() {
        let solution = protected_solution_with_raw_interaction("preInteractions");
        let err = required_custom_amounts(&solution, &[], TEST_WETH.into(), 10).unwrap_err();
        assert!(
            err.0
                .contains("exactly one fulfillment and one interaction")
        );
    }

    #[test]
    fn protected_solution_rejects_a_post_interaction() {
        let solution = protected_solution_with_raw_interaction("postInteractions");
        let err = required_custom_amounts(&solution, &[], TEST_WETH.into(), 10).unwrap_err();
        assert!(
            err.0
                .contains("exactly one fulfillment and one interaction")
        );
    }
}
