//! Isolate an exact-in order's proceeds from historical buffer balances.
//! Begin validates the paired finish, the fresh destination and the guaranteed
//! payout before pulling assets. FinishActualInput measures and distributes what arrived.
mod prepare_market;
pub(super) use prepare_market::process as prepare_market;
mod token;
use token::{checked_market_mint, isolated_account, market_account, market_transfer};

use super::{
    begin_settle::{process_order, PairedPush},
    reclaim_order::refund_order_account,
    utils::{
        auth::{require_solver, with_state_pda_signer},
        cpi::is_cpi_call,
        intent::OrderIntentAccessor,
        lamports::{move_lamports, pay_native},
        token::{close_token, initialize_token, token_account_len},
        settle::validate_counterpart,
    },
};
use crate::pda::state::validate_is_state_pda;
use cow_settlement_interface::{
    data::{
        intent::{OrderKind, ENCODED_NATIVE_SOL_TRANSFER},
        order::{FillAmounts, OrderAccount},
    },
    instruction::{
        actual::{
            native_source_seed, solver_input_seed, FinishActualInput, PrepareNativeInput,
            PrepareSolverInputArgs, Terms, CLOSE_NATIVE_SOURCE, CLOSE_SOLVER_INPUT, NATIVE_FEE_TAG,
            WRAPPED_SOL,
        },
        settle::BeginSettleInput,
        InstructionInputParsing,
    },
    pda::order::order_pda_signer_seeds,
    token_program::TokenProgram,
    SettlementError, SettlementInstruction,
};
use pinocchio::{
    cpi::{set_return_data, Seed, Signer},
    error::ProgramError,
    sysvars::{
        clock::Clock,
        instructions::{Instructions, IntrospectedInstruction},
        rent::Rent,
        Sysvar,
    },
    AccountView, Address, ProgramResult,
};
use pinocchio_system::instructions::CreateAccountWithSeed;
use pinocchio_token::state::Account as SplAccount;

const TOKEN: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

#[inline(never)]
fn key<'a>(ix: &'a IntrospectedInstruction, i: usize) -> Result<&'a Address, ProgramError> {
    Ok(&ix.get_instruction_account_at(i)?.key)
}

/// Compare consecutive accounts in a paired transaction instruction, in wire order.
#[inline(never)]
fn keys_match(
    instruction: &IntrospectedInstruction, start: usize, expected: &[&Address],
) -> Result<bool, ProgramError> {
    for (index, address) in (start..).zip(expected) {
        if key(instruction, index)? != *address {
            return Ok(false);
        }
    }
    Ok(true)
}

#[inline(never)]
fn instruction_sysvar(account: &AccountView) -> Result<Instructions<pinocchio::account::Ref<'_, [u8]>>, ProgramError> {
    Instructions::try_from(account)
}

#[inline(never)]
fn instruction_at(
    instructions: &Instructions<impl core::ops::Deref<Target = [u8]>>, index: usize,
) -> Result<IntrospectedInstruction<'_>, ProgramError> {
    instructions.load_instruction_at(index)
}

/// Wallet-funded setup instructions require this program's terminal atomic fill.
#[inline(never)]
fn terminal_market_fill<'a>(
    instructions: &'a Instructions<impl core::ops::Deref<Target = [u8]>>, program: &Address,
) -> Result<(IntrospectedInstruction<'a>, FinishActualInput), ProgramError> {
    let last = instructions.num_instructions().checked_sub(1).ok_or(ProgramError::InvalidInstructionData)?;
    let finish = instruction_at(instructions, last)?;
    let terms = FinishActualInput::parse(finish.get_instruction_data())?;
    if finish.get_program_id() != program || !matches!(finish.num_account_metas(), 11 | 12 | 14 | 15) {
        return Err(ProgramError::InvalidInstructionData);
    }
    Ok((finish, terms))
}

#[inline(never)]
fn token_account_rent(size: usize) -> Result<u64, ProgramError> {
    Rent::get()?.try_minimum_balance(size)
}

fn output_mint(buy: &Address) -> &Address {
    if buy == &ENCODED_NATIVE_SOL_TRANSFER {
        &WRAPPED_SOL
    } else {
        buy
    }
}

/// Fund only the wallet's disposable wSOL account for a terminal native market sale.
pub(super) fn prepare_native(
    program: &Address,
    accounts: &[AccountView],
    data: &[u8],
) -> ProgramResult {
    if is_cpi_call() {
        return Err(SettlementError::CalledViaCpi.into());
    }
    let terms = PrepareNativeInput::parse(data)?;
    let [wallet, source, mint, token, system, sysvar] = accounts else {
        return Err(ProgramError::InvalidInstructionData);
    };
    if !wallet.is_signer()
        || !wallet.is_writable()
        || !source.is_writable()
        || mint.address() != &WRAPPED_SOL
        || token.address() != &TOKEN
        || system.address() != &ENCODED_NATIVE_SOL_TRANSFER
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    // An incomplete transaction must never strand the wallet's native deposit.
    let instructions = instruction_sysvar(sysvar)?;
    let (finish, finish_terms) = terminal_market_fill(&instructions, program)?;
    if finish_terms.close_flags & CLOSE_NATIVE_SOURCE == 0
        || key(&finish, 8)? != wallet.address()
        || key(&finish, 10)? != source.address()
        || finish_terms.begin <= instructions.load_current_index()
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    create_fresh_token(
        wallet, source, mint, wallet.address(), TokenProgram::SplToken,
        &native_source_seed(&terms.nonce), terms.sell_amount,
    )
}

/// Closing is safe only for an isolated wSOL account created for this sale.
fn require_native_source(
    instructions: &Instructions<impl core::ops::Deref<Target = [u8]>>,
    before_stage: u16,
    program: &Address,
    source: &AccountView,
    wallet: &Address,
    sold: u64,
    nonce: &[u8],
) -> ProgramResult {
    let token = SplAccount::from_account_view(source)?;
    if token.mint() != &WRAPPED_SOL
        || token.owner() != wallet
        || token.amount() != sold
        || token.close_authority().is_some()
        || token
            .native_amount()
            .and_then(|rent| rent.checked_add(sold))
            != Some(source.lamports())
    {
        return Err(ProgramError::InvalidAccountData);
    }
    for index in 0..before_stage {
        let create = instruction_at(&instructions, usize::from(index))?;
        if create.get_program_id() == program
            && create.get_instruction_data().first()
                == Some(&SettlementInstruction::PrepareNative.discriminator())
            && keys_match(&create, 0, &[wallet, source.address()])?
        {
            let setup = PrepareNativeInput::parse(create.get_instruction_data())?;
            if setup.nonce.as_slice() == nonce && setup.sell_amount == sold {
                return Ok(());
            }
            return Err(ProgramError::InvalidInstructionData);
        }
        if create.get_program_id() != &ENCODED_NATIVE_SOL_TRANSFER
            || !create
                .get_instruction_data()
                .starts_with(&3u32.to_le_bytes())
            || create.get_instruction_data().get(4..36) != Some(wallet.as_ref())
            || !keys_match(&create, 0, &[wallet, source.address()])?
        {
            continue;
        }
        let init = instruction_at(&instructions, usize::from(index).saturating_add(1))?;
        if init.get_program_id() == &TOKEN
            && init.get_instruction_data().split_first() == Some((&18, wallet.as_ref()))
            && keys_match(&init, 0, &[source.address(), &WRAPPED_SOL])?
        {
            return Ok(());
        }
    }
    Err(ProgramError::InvalidInstructionData)
}

/// An atomic fill can close only an order the wallet created in this transaction.
fn require_wallet_placement(
    instructions: &Instructions<impl core::ops::Deref<Target = [u8]>>,
    before_stage: u16,
    program: &Address,
    order: &Address,
    wallet: &Address,
) -> ProgramResult {
    for index in 0..before_stage {
        let ix = instruction_at(&instructions, usize::from(index))?;
        if ix.get_program_id() == program
            && ix.get_instruction_data().first()
                == Some(&SettlementInstruction::CreateOrder.discriminator())
            && keys_match(&ix, 0, &[wallet, wallet, order])?
        {
            return Ok(());
        }
    }
    Err(ProgramError::InvalidInstructionData)
}

/// Create the signing wallet's isolated solver input only for its paired market fill.
pub(super) fn prepare_solver_input(
    program: &Address,
    accounts: &[AccountView],
    data: &[u8],
) -> ProgramResult {
    if is_cpi_call() {
        return Err(SettlementError::CalledViaCpi.into());
    }
    let setup = PrepareSolverInputArgs::parse(data)?;
    let [wallet, source, solver, mint, token, system, sysvar] = accounts else {
        return Err(ProgramError::InvalidInstructionData);
    };
    if !wallet.is_signer()
        || !wallet.is_writable()
        || !source.is_writable()
        || wallet.address() == solver.address()
        || system.address() != &ENCODED_NATIVE_SOL_TRANSFER
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    let token_program = TokenProgram::try_from(token.address())?;
    checked_market_mint(mint, token_program)?;
    let instructions = instruction_sysvar(sysvar)?;
    let current = instructions.load_current_index();
    let (finish, terms) = terminal_market_fill(&instructions, program)?;
    if terms.close_flags & CLOSE_SOLVER_INPUT == 0
        || terms.begin.checked_sub(3) != Some(current)
        || !keys_match(&finish, 7, &[solver.address(), wallet.address(), source.address()])?
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    create_fresh_token(
        wallet,
        source,
        mint,
        solver.address(),
        token_program,
        &solver_input_seed(&setup.nonce),
        0,
    )
}

fn create_fresh_token(
    payer: &AccountView,
    account: &AccountView,
    mint: &AccountView,
    authority: &Address,
    token_program: TokenProgram,
    seed: &[u8],
    native_amount: u64,
) -> ProgramResult {
    if !seed.is_ascii() {
        return Err(ProgramError::InvalidInstructionData);
    }
    // SAFETY: Every ASCII byte sequence is valid UTF-8.
    let seed = unsafe { core::str::from_utf8_unchecked(seed) };
    let space = token_account_len(token_program, mint)?;
    CreateAccountWithSeed {
        from: payer,
        to: account,
        base: None,
        seed,
        space,
        lamports: token_account_rent(space as usize)?.checked_add(native_amount).ok_or(ProgramError::ArithmeticOverflow)?,
        owner: token_program.as_address(),
    }
    .invoke()?;
    initialize_token(account, mint, authority, token_program.as_address())
}

/// The setup program's strict system create rejects existing and prefunded accounts.
fn require_fresh_solver_input(
    setup: &IntrospectedInstruction,
    program: &Address,
    source: &AccountView,
    wallet: &Address,
    solver: &Address,
    mint: &Address,
    nonce: &[u8],
) -> ProgramResult {
    if setup.get_program_id() != program
        || PrepareSolverInputArgs::parse(setup.get_instruction_data())?.nonce != nonce
        || !keys_match(setup, 0, &[wallet, source.address(), solver, mint, source.owner()])?
        || source.lamports() != token_account_rent(source.data_len())?
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    Ok(())
}

pub(super) fn begin(program: &Address, accounts: &mut [AccountView], data: &[u8]) -> ProgramResult {
    if is_cpi_call() {
        return Err(SettlementError::CalledViaCpi.into());
    }
    let (staging, legacy) = accounts
        .split_last()
        .ok_or(ProgramError::NotEnoughAccountKeys)?;
    let input = BeginSettleInput::parse_body(&data[1..], legacy)?;
    validate_is_state_pda(input.state_pda_account.address().as_array())?;
    require_solver(input.state_pda_account, input.solver_account)?;
    if input.orders.len() != 1 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let order = input
        .orders
        .iter()
        .next()
        .ok_or(ProgramError::InvalidInstructionData)?;
    let sell_program = TokenProgram::try_from(order.sell_token_account.owner())?;
    let buy_program = TokenProgram::try_from(staging.owner())?;
    let instructions = instruction_sysvar(input.instructions_sysvar_account)?;
    let current = instructions.load_current_index();
    let end = input.finalize_ix_index;
    let previous_index = current
        .checked_sub(1)
        .ok_or(ProgramError::InvalidInstructionData)?;
    let previous = instruction_at(&instructions, usize::from(previous_index))?;
    let compact = previous.get_program_id() == program
        && previous.get_instruction_data().first()
            == Some(&SettlementInstruction::PrepareMarket.discriminator());
    let create_index = if compact {
        previous_index
    } else {
        previous_index
            .checked_sub(1)
            .ok_or(ProgramError::InvalidInstructionData)?
    };
    if end <= current || usize::from(end).saturating_add(1) != instructions.num_instructions() {
        return Err(ProgramError::InvalidInstructionData);
    }
    validate_counterpart(
        program,
        &instructions,
        current,
        end,
        SettlementInstruction::FinishActual,
    )?;
    let finish = instruction_at(&instructions, usize::from(end))?;
    let wallet = match finish.num_account_metas() {
        8 => None,
        11 | 12 | 14 | 15 => Some(key(&finish, 8)?),
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    for i in usize::from(current).saturating_add(1)..usize::from(end) {
        let inner = instruction_at(&instructions, i)?;
        if inner.get_program_id() == program {
            return Err(SettlementError::BeginFinalizePairOverlap.into());
        }
        // A venue may spend the solver's routed input. It never needs the
        // trader's transaction-wide signer privilege.
        if let Some(wallet) = wallet {
            for index in 0..inner.num_account_metas() {
                if key(&inner, index)? == wallet {
                    return Err(ProgramError::InvalidInstructionData);
                }
            }
        }
    }
    let terms = FinishActualInput::parse(finish.get_instruction_data())?;
    if !keys_match(&finish, 0, &[input.instructions_sysvar_account.address(), input.state_pda_account.address(), buy_program.as_address(), order.order_pda.address(), staging.address()])?
        || key(&finish, 7)? != input.solver_account.address()
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    let stored = OrderAccount::load_from_pda(order.order_pda, program)?;
    let intent = OrderIntentAccessor::from_order(&stored)?;
    if terms.native_fee.is_some() != matches!(finish.num_account_metas(), 12 | 15)
        || terms.native_fee.is_some() != intent.app_data().starts_with(NATIVE_FEE_TAG)
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    if let Some(fee) = terms.native_fee {
        if !compact
            || key(
                &finish,
                finish
                    .num_account_metas()
                    .checked_sub(1)
                    .ok_or(ProgramError::InvalidInstructionData)?,
            )? != &ENCODED_NATIVE_SOL_TRANSFER
        {
            return Err(ProgramError::InvalidInstructionData);
        }
        fee.validate(
            intent.app_data(),
            &Address::new_from_array(*intent.sell_mint()),
            intent.sell_amount().get(),
            &Address::new_from_array(*intent.buy_mint()),
        )?;
    }
    let extended_wire = matches!(finish.num_account_metas(), 14 | 15);
    if extended_wire
        != (sell_program == TokenProgram::Token2022 || buy_program == TokenProgram::Token2022)
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    if extended_wire {
        let sell_mint = order
            .sell_mint
            .get()
            .ok_or(ProgramError::InvalidInstructionData)?;
        let buy = Address::new_from_array(*intent.buy_mint());
        if sell_mint.address().as_array() != intent.sell_mint()
            || !keys_match(&finish, 11, &[sell_mint.address(), output_mint(&buy), sell_program.as_address()])?
            || (buy == ENCODED_NATIVE_SOL_TRANSFER && buy_program != TokenProgram::SplToken)
        {
            return Err(ProgramError::InvalidInstructionData);
        }
        checked_market_mint(sell_mint, sell_program)?;
        market_account(order.sell_token_account, sell_program)?;
    }
    let signed = Terms::parse(intent.app_data())?;
    let sell_amount = intent.sell_amount().get();
    let baseline = if let Some(wallet) = wallet {
        if wallet != &stored.created_by() || wallet.as_array() != intent.owner() {
            return Err(SettlementError::ReclaimRecipientMismatch.into());
        }
        if terms.cost != 0 || signed.max_cost != 0 || wallet == input.solver_account.address() {
            return Err(ProgramError::InvalidInstructionData);
        }
        if !compact {
            require_wallet_placement(
                &instructions,
                create_index,
                program,
                order.order_pda.address(),
                wallet,
            )?;
        }
        let [solver_input] = order.destinations else {
            return Err(ProgramError::InvalidInstructionData);
        };
        if !keys_match(&finish, 9, &[solver_input.address(), order.sell_token_account.address()])?
            || solver_input.address() == order.sell_token_account.address()
            || solver_input.address() == key(&finish, 6)?
            || order.amounts != [intent.sell_amount().get().to_le_bytes()]
        {
            return Err(ProgramError::InvalidInstructionData);
        }
        if terms.close_flags & CLOSE_NATIVE_SOURCE != 0 {
            require_native_source(
                &instructions,
                create_index,
                program,
                order.sell_token_account,
                wallet,
                sell_amount,
                &intent.app_data()[24..],
            )?;
        }
        let sell_mint = Address::new_from_array(*intent.sell_mint());
        let received = isolated_account(
            solver_input,
            input.solver_account.address(),
            &sell_mint,
            sell_program,
        )?
        .amount;
        if terms.close_flags & CLOSE_SOLVER_INPUT != 0 {
            if received != 0 {
                return Err(ProgramError::InvalidAccountData);
            }
            if !compact {
                let setup_index = create_index
                    .checked_sub(1)
                    .ok_or(ProgramError::InvalidInstructionData)?;
                let setup = instruction_at(&instructions, usize::from(setup_index))?;
                require_fresh_solver_input(
                    &setup,
                    program,
                    solver_input,
                    wallet,
                    input.solver_account.address(),
                    &sell_mint,
                    &intent.app_data()[24..],
                )?;
            }
        }
        Some(FillAmounts {
            withdrawn: input
                .solver_account
                .lamports()
                .checked_add(staging.lamports())
                .ok_or(ProgramError::ArithmeticOverflow)?,
            received,
        })
    } else if terms.close_flags != 0 {
        return Err(ProgramError::InvalidInstructionData);
    } else {
        None
    };
    if intent.flags().kind != OrderKind::Sell
        || intent.flags().partially_fillable
        || stored.filled_amounts()
            != (FillAmounts {
                withdrawn: 0,
                received: 0,
            })
        || terms.cost > signed.max_cost
        || terms.guaranteed < intent.buy_amount().get()
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    // Bind the stage and its rent recipient to a fresh solver-funded account.
    // The system program rejects previously funded addresses. A new random seed
    // lets the solver retry independently of a public order's deterministic ATA.
    let buy = Address::new_from_array(*intent.buy_mint());
    if !compact {
        let create = instruction_at(&instructions, usize::from(create_index))?;
        let init = instruction_at(&instructions, usize::from(create_index).saturating_add(1))?;
        if create.get_program_id() != &ENCODED_NATIVE_SOL_TRANSFER
            || !create
                .get_instruction_data()
                .starts_with(&3u32.to_le_bytes())
            || create.get_instruction_data().get(4..36)
                != Some(input.solver_account.address().as_ref())
            || !keys_match(&create, 0, &[input.solver_account.address(), staging.address()])?
            || init.get_program_id() != buy_program.as_address()
            || init.get_instruction_data().split_first()
                != Some((&18, order.order_pda.address().as_ref()))
            || !keys_match(&init, 0, &[staging.address(), output_mint(&buy)])?
        {
            return Err(ProgramError::InvalidInstructionData);
        }
    }
    if isolated_account(
        staging,
        order.order_pda.address(),
        output_mint(&buy),
        buy_program,
    )?
    .amount
        != 0
    {
        return Err(ProgramError::InvalidAccountData);
    }
    if staging.address() == key(&finish, 5)?
        || staging.address() == key(&finish, 6)?
        || input.solver_account.address() == key(&finish, 5)?
        || intent.sell_token_account() == staging.address().as_array()
    {
        return Err(ProgramError::InvalidAccountData);
    }
    let checked_pull = if sell_program == TokenProgram::Token2022 {
        let [source] = order.destinations else {
            return Err(ProgramError::InvalidInstructionData);
        };
        let user_before = market_account(order.sell_token_account, sell_program)?.amount;
        Some((source, order.sell_token_account, user_before))
    } else {
        None
    };
    drop(stored);
    let push = PairedPush {
        source_buffer: key(&finish, 5)?,
        destination: key(&finish, 6)?,
        bump: terms.bump,
        amount: terms.guaranteed,
    };
    let mut order_pda = *order.order_pda;
    with_state_pda_signer(|signer| {
        process_order(
            program,
            order,
            &push,
            Clock::get()?.unix_timestamp,
            input.state_pda_account,
            signer,
            true,
        )
    })?;
    if let Some(baseline) = baseline {
        if let Some((source, user, user_before)) = checked_pull {
            let routed = market_account(source, sell_program)?.amount;
            let debited = market_account(user, sell_program)?.amount;
            if routed.checked_sub(baseline.received) != Some(sell_amount)
                || user_before.checked_sub(debited) != Some(sell_amount)
            {
                return Err(ProgramError::InvalidAccountData);
            }
        }
        // Market orders start and close in this transaction. After validating
        // their full pull, reuse these fields for the solver's pre-route SOL
        // (including staging rent) and its pre-pull sell-token balance.
        let mut stored = OrderAccount::load_from_pda_mut(&mut order_pda, program)?;
        if stored.filled_amounts()
            != (FillAmounts {
                withdrawn: sell_amount,
                received: terms.guaranteed,
            })
        {
            return Err(ProgramError::InvalidAccountData);
        }
        stored.set_amounts(baseline);
    }
    Ok(())
}

pub(super) fn finish(
    program: &Address,
    accounts: &mut [AccountView],
    data: &[u8],
) -> ProgramResult {
    if is_cpi_call() {
        return Err(SettlementError::CalledViaCpi.into());
    }
    let terms = FinishActualInput::parse(data)?;
    let [sysvar, _state, buy_token, order, staging, buffer, destination, refund, tail @ ..] =
        accounts
    else {
        return Err(ProgramError::InvalidInstructionData);
    };
    let buy_program = TokenProgram::try_from(buy_token.address())?;
    let tail = match (terms.native_fee, tail.len()) {
        (Some(_), 4 | 7) => {
            let (system, tail) = tail
                .split_last_mut()
                .ok_or(ProgramError::InvalidInstructionData)?;
            if system.address() != &ENCODED_NATIVE_SOL_TRANSFER
                || !system.executable()
                || buffer.address() != &crate::pda::buffer::NATIVE_SOL_BUFFER_PDA
                || !buffer.owned_by(program)
            {
                return Err(ProgramError::InvalidAccountData);
            }
            tail
        }
        (None, 0 | 3 | 6) => tail,
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    let (tail, mint_accounts) = match tail.len() {
        0 | 3 => (&mut tail[..], None),
        6 => {
            let (market, meta) = tail.split_at_mut(3);
            let [sell_mint, buy_mint, sell_token] = meta else {
                return Err(ProgramError::InvalidInstructionData);
            };
            let sell_program = TokenProgram::try_from(sell_token.address())?;
            (market, Some((sell_mint, buy_mint, sell_program)))
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    let market = match tail {
        [] => None,
        [wallet, solver_input, trader_input] if wallet.is_signer() && wallet.is_writable() => {
            Some((wallet, solver_input, trader_input))
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    let instructions = instruction_sysvar(&*sysvar)?;
    let current = instructions.load_current_index();
    if terms.begin >= current
        || usize::from(current).saturating_add(1) != instructions.num_instructions()
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    validate_counterpart(
        program,
        &instructions,
        current,
        terms.begin,
        SettlementInstruction::BeginActual,
    )?;

    let stored = OrderAccount::load_from_pda(order, program)?;
    let uid = stored.intent_uid();
    let bump = [stored.bump()];
    let intent = OrderIntentAccessor::from_order(&stored)?;
    let sell = Address::new_from_array(*intent.sell_mint());
    let buy = Address::new_from_array(*intent.buy_mint());
    let prior = stored.filled_amounts();
    let signed = Terms::parse(intent.app_data())?;
    let sell_amount = intent.sell_amount().get();
    if let Some(fee) = terms.native_fee {
        fee.validate(intent.app_data(), &sell, sell_amount, &buy)?;
        if terms.cost != 0 {
            return Err(ProgramError::InvalidInstructionData);
        }
    } else if intent.app_data().starts_with(NATIVE_FEE_TAG) {
        return Err(ProgramError::InvalidInstructionData);
    }
    if market.is_none() && (prior.withdrawn != sell_amount || prior.received != terms.guaranteed) {
        return Err(ProgramError::InvalidAccountData);
    }
    // Recheck the order state before signing transfers out of staging.
    if stored.cancelled()? {
        return Err(SettlementError::OrderCancelled.into());
    }
    drop(stored);
    let (sell_mint, buy_mint, sell_program) = if let Some((sm, bm, sp)) = mint_accounts {
        if sm.address() != &sell || bm.address() != output_mint(&buy) {
            return Err(ProgramError::InvalidAccountData);
        }
        (
            Some((&*sm, checked_market_mint(sm, sp)?)),
            Some((&*bm, checked_market_mint(bm, buy_program)?)),
            sp,
        )
    } else {
        if buy_program != TokenProgram::SplToken {
            return Err(ProgramError::IncorrectProgramId);
        }
        (None, None, TokenProgram::SplToken)
    };
    let stage = isolated_account(staging, order.address(), output_mint(&buy), buy_program)?;
    let gross = stage.amount;
    let rent = stage.rent;
    let (amounts, fee_lamports) = match terms.native_fee {
        Some(rate) => rate.settle(gross, &sell, &buy)?,
        None => (signed.split(gross, terms.cost, &sell, &buy)?, 0),
    };
    if amounts.payout < terms.guaranteed {
        return Err(SettlementError::LimitPriceViolated.into());
    }
    // Refund unused sell atoms before any direct native-output lamport edits.
    // A route that spends pre-existing solver inventory reverts in full.
    let mut actual_sold = sell_amount;
    if let Some((wallet, solver_input, trader_input)) = &market {
        let remaining =
            isolated_account(solver_input, refund.address(), &sell, sell_program)?.amount;
        let change = remaining
            .checked_sub(prior.received)
            .ok_or(ProgramError::InsufficientFunds)?;
        actual_sold = sell_amount
            .checked_sub(change)
            .filter(|amount| *amount > 0)
            .ok_or(ProgramError::InvalidAccountData)?;
        if change != 0 {
            let before = market_account(trader_input, sell_program)?.amount;
            market_transfer(
                solver_input,
                trader_input,
                refund,
                change,
                sell_mint,
                sell_program,
                &[],
            )?;
            if market_account(trader_input, sell_program)?
                .amount
                .checked_sub(before)
                != Some(change)
            {
                return Err(ProgramError::InvalidAccountData);
            }
        }
        if terms.close_flags & CLOSE_SOLVER_INPUT != 0 {
            // No intermediate instruction may add lamports to the deposit
            // returned to the wallet. The temporary token account must be empty.
            if prior.received != 0
                || isolated_account(solver_input, refund.address(), &sell, sell_program)?.amount
                    != 0
                || solver_input.lamports() != token_account_rent(solver_input.data_len())?
            {
                return Err(ProgramError::InvalidAccountData);
            }
            close_token(solver_input, wallet, refund, &[], sell_program.as_address())?;
        }
        if terms.close_flags & CLOSE_NATIVE_SOURCE != 0 {
            close_token(trader_input, wallet, wallet, &[], &TOKEN)?;
        }
    }
    let seeds = order_pda_signer_seeds(&uid, &bump).map(Seed::from);
    let signers = [Signer::from(&seeds)];
    if buy == ENCODED_NATIVE_SOL_TRANSFER {
        let rent = rent.ok_or(ProgramError::InvalidAccountData)?;
        if gross.checked_add(rent) != Some(staging.lamports()) {
            return Err(ProgramError::InvalidAccountData);
        }
        if terms.native_fee.is_some() {
            let (wallet, _, _) = market
                .as_ref()
                .ok_or(ProgramError::InvalidInstructionData)?;
            if wallet.address() != destination.address() {
                return Err(ProgramError::InvalidAccountData);
            }
            let before = wallet.lamports();
            close_token(staging, wallet, order, &signers, &TOKEN)?;
            pay_native(wallet, refund, rent)?;
            if wallet.lamports().checked_sub(before) != Some(gross) {
                return Err(ProgramError::InvalidAccountData);
            }
        } else {
            close_token(staging, buffer, order, &signers, &TOKEN)?;
            move_lamports(buffer, destination, amounts.payout)?;
            move_lamports(buffer, refund, rent)?;
        }
    } else {
        let before_user = market_account(destination, buy_program)?.amount;
        let fee = gross
            .checked_sub(amounts.payout)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        market_transfer(
            staging,
            destination,
            order,
            amounts.payout,
            buy_mint,
            buy_program,
            &signers,
        )?;
        if market_account(destination, buy_program)?
            .amount
            .checked_sub(before_user)
            != Some(amounts.payout)
        {
            return Err(ProgramError::InvalidAccountData);
        }
        if fee != 0 {
            let before_buffer = market_account(buffer, buy_program)?.amount;
            market_transfer(staging, buffer, order, fee, buy_mint, buy_program, &signers)?;
            if market_account(buffer, buy_program)?
                .amount
                .checked_sub(before_buffer)
                != Some(fee)
            {
                return Err(ProgramError::InvalidAccountData);
            }
        }
        close_token(staging, refund, order, &signers, buy_program.as_address())?;
    }
    let order_key = *order.address();
    if let Some((wallet, solver_input, _)) = market {
        if terms.native_fee.is_some() {
            if wallet.address() == buffer.address() || refund.address() == buffer.address() {
                return Err(ProgramError::InvalidAccountData);
            }
            if fee_lamports != 0 {
                let wallet_before = wallet.lamports();
                let buffer_before = buffer.lamports();
                pay_native(wallet, buffer, fee_lamports)?;
                if buffer.lamports().checked_sub(buffer_before) != Some(fee_lamports)
                    || wallet_before.checked_sub(wallet.lamports()) != Some(fee_lamports)
                {
                    return Err(ProgramError::InvalidAccountData);
                }
            }
        }
        refund_order_account(order, wallet)?;
        if refund.lamports() != prior.withdrawn
            || (terms.close_flags & CLOSE_SOLVER_INPUT == 0
                && isolated_account(solver_input, refund.address(), &sell, sell_program)?.amount
                    != prior.received)
        {
            return Err(ProgramError::InvalidAccountData);
        }
        if terms.native_fee.is_some() {
            set_return_data(&amounts.native_fee_receipt(&order_key, actual_sold, fee_lamports));
        } else {
            set_return_data(&amounts.market_receipt(&order_key, actual_sold));
        }
    } else {
        let mut stored = OrderAccount::load_from_pda_mut(order, program)?;
        stored.set_amounts(FillAmounts {
            withdrawn: prior.withdrawn,
            received: amounts.payout,
        });
        set_return_data(&amounts.receipt(&order_key));
    }
    Ok(())
}
