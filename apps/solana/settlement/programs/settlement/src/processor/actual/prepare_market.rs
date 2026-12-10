//! Wallet-signed placement and isolated accounts for one immediately following market fill.
use super::{checked_market_mint, create_fresh_token, instruction_at, instruction_sysvar, keys_match, market_account, terminal_market_fill, TOKEN};
use crate::processor::{create_order::process_new_onchain_order, utils::cpi::is_cpi_call};
use cow_settlement_interface::{
    data::intent::{EncodedOrderIntent, ENCODED_NATIVE_SOL_TRANSFER},
    instruction::actual::{
        solver_input_seed, PrepareMarketArgs, CLOSE_NATIVE_SOURCE,
        CLOSE_SOLVER_INPUT, MARKET_NATIVE_BUY,
    },
    token_program::TokenProgram,
    SettlementError, SettlementInstruction,
};
use pinocchio::{
    error::ProgramError, AccountView, Address, ProgramResult,
};

pub(crate) fn process(program: &Address, accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if is_cpi_call() {
        return Err(SettlementError::CalledViaCpi.into());
    }
    let a = PrepareMarketArgs::parse(data)?;
    let [wallet, solver, order, sell_source, solver_input, sell_mint, destination, buy_mint, stage, sell_token, buy_token, system, sysvar] =
        accounts
    else {
        return Err(ProgramError::InvalidInstructionData);
    };
    if !wallet.is_signer()
        || !solver.is_signer()
        || wallet.address() == solver.address()
        || system.address() != &ENCODED_NATIVE_SOL_TRANSFER
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    let sells = TokenProgram::try_from(sell_token.address())?;
    let buys = TokenProgram::try_from(buy_token.address())?;
    checked_market_mint(sell_mint, sells)?;
    checked_market_mint(buy_mint, buys)?;
    if a.flags & CLOSE_NATIVE_SOURCE != 0 && sell_token.address() != &TOKEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    if a.flags & MARKET_NATIVE_BUY == 0 {
        let receiver = market_account(destination, buys)?;
        if receiver.mint != *buy_mint.address() || receiver.owner != *wallet.address() {
            return Err(ProgramError::InvalidAccountData);
        }
    } else if buy_token.address() != &TOKEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    let intent = a.intent(
        wallet.address(),
        sell_source.address(),
        sell_mint.address(),
        destination.address(),
        buy_mint.address(),
    )?;
    let instructions = instruction_sysvar(sysvar)?;
    let next = instructions
        .load_current_index()
        .checked_add(1)
        .ok_or(ProgramError::InvalidInstructionData)?;
    let begin = instruction_at(&instructions, usize::from(next))?;
    let (finish, terms) = terminal_market_fill(&instructions, program)?;
    if begin.get_program_id() != program
        || begin.get_instruction_data().first()
            != Some(&SettlementInstruction::BeginActual.discriminator())
        || a.max_fee_lamports != terms.native_fee.map(|f| f.max_fee_lamports)
        || terms.begin != next
        || (terms.close_flags & (CLOSE_NATIVE_SOURCE | CLOSE_SOLVER_INPUT))
            != (a.flags & (CLOSE_NATIVE_SOURCE | CLOSE_SOLVER_INPUT))
        || !keys_match(&finish, 2, &[buy_token.address(), order.address(), stage.address()])?
        || !keys_match(&finish, 6, &[destination.address(), solver.address(), wallet.address(), solver_input.address(), sell_source.address()])?
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    let encoded = EncodedOrderIntent::from(&intent);
    process_new_onchain_order(
        program,
        (order, &(&encoded).into()),
        wallet.address(),
        wallet,
        false,
    )?;
    if a.flags & CLOSE_SOLVER_INPUT != 0 {
        create_fresh_token(
            wallet,
            solver_input,
            sell_mint,
            solver.address(),
            sells,
            &solver_input_seed(&a.nonce),
            0,
        )?;
    }
    let mut seed = [0u8; 32];
    const HEX: &[u8; 16] = b"0123456789abcdef";
    for (pair, byte) in seed.chunks_exact_mut(2).zip(a.stage_seed) {
        pair[0] = HEX[usize::from(byte >> 4)];
        pair[1] = HEX[usize::from(byte & 15)];
    }
    create_fresh_token(
        solver,
        stage,
        buy_mint,
        order.address(),
        buys,
        &seed,
        0,
    )
}
