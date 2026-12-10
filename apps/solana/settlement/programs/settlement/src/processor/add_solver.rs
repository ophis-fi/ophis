//! `AddSolver` instruction handler.
//!
//! Inserts a solver into the sorted solver list that follows the state PDA
//! header, keeping it sorted so the list stays binary-searchable. Only the
//! solver authority may authorize it. The account grows by one solver, so the
//! `payer` funds the extra rent through a `Transfer` before the account is
//! resized.

use cow_settlement_interface::{
    data::state::StateAccount,
    instruction::{add_solver::AddSolverInput, InstructionInputParsing},
    Role, SettlementError,
};
use pinocchio::{
    sysvars::{rent::Rent, Sysvar},
    AccountView, ProgramResult, Resize,
};
use crate::processor::utils::lamports::pay_native;

use crate::pda::state::validate_is_state_pda;

pub fn process_add_solver(accounts: &mut [AccountView], instruction_data: &[u8]) -> ProgramResult {
    let AddSolverInput {
        authority,
        payer,
        state_pda,
        solver,
    } = AddSolverInput::parse(instruction_data, accounts)?;

    validate_is_state_pda(state_pda.address().as_array())?;

    // Only the solver authority may change the solver list. Attaching validates
    // the account; `grown_len` is the size it must reach to hold one more solver.
    let new_len = {
        let state = StateAccount::attach(state_pda.try_borrow()?)?;
        if !authority.is_signer() || authority.address() != &state.authority(Role::SolverAuthority)
        {
            return Err(SettlementError::UnauthorizedSolverManagement.into());
        }
        state
            .grown_len()
            .expect("grown account length fits in usize")
    };

    let shortfall = Rent::get()?
        .try_minimum_balance(new_len)?
        // why saturating: if there's more balance available than rent needed,
        // then there's no shortfall, that is, `shortfall == 0``.
        .saturating_sub(state_pda.lamports());
    if shortfall > 0 {
        pay_native(payer, state_pda, shortfall)?;
    }

    // Grow the account by one solver slot and insert. A duplicate solver is
    // rejected before anything is written; the error reverts the growth and the
    // rent transfer along with the rest of the instruction.
    let mut state_pda = *state_pda;
    state_pda.resize(new_len)?;
    let mut state = StateAccount::attach(state_pda.try_borrow_mut()?)?;
    state.insert_solver(&solver)?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use cow_settlement_interface::instruction::add_solver::fixtures::{
        add_solver_data, NUM_ACCOUNTS,
    };
    use cow_settlement_interface::instruction::fixtures::fake_sequential_accounts;
    use pinocchio::error::ProgramError;

    #[test]
    fn process_add_solver_propagates_parse_error() {
        let mut data = add_solver_data();
        data.push(0); // trailing byte triggers a parse error
        let mut accounts = fake_sequential_accounts::<NUM_ACCOUNTS>();
        assert_eq!(
            process_add_solver(&mut accounts, &data),
            Err(ProgramError::InvalidInstructionData),
        );
    }

    #[test]
    fn process_add_solver_rejects_non_canonical_state_pda() {
        // `fake_sequential_accounts` puts the state PDA at some arbitrary
        // address, which is not the canonical state PDA for this program.
        let data = add_solver_data();
        let mut accounts = fake_sequential_accounts::<NUM_ACCOUNTS>();
        assert_eq!(
            process_add_solver(&mut accounts, &data),
            Err(SettlementError::StateAccountMismatch.into()),
        );
    }
}
