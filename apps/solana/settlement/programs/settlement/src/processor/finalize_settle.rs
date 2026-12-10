//! `FinalizeSettle` instruction handler.

use cow_settlement_interface::{
    instruction::{
        settle::{FinalizeSettleInput, Pushes},
        InstructionInputParsing,
    },
    SettlementError, SettlementInstruction,
};
use pinocchio::{
    cpi::Signer, error::ProgramError, sysvars::instructions::Instructions, AccountView, Address,
    ProgramResult,
};

use crate::pda::{buffer::NATIVE_SOL_BUFFER_PDA, state::validate_is_state_pda};
use crate::processor::utils::{
    auth::with_state_pda_signer,
    cpi::is_cpi_call,
    lamports::move_lamports,
    settle::validate_counterpart,
    token::{owning_token_program, read_mint_decimals, read_token_account, TransferMaybeChecked},
};

pub fn process_finalize_settle(
    program_id: &Address,
    accounts: &mut [AccountView],
    instruction_data: &[u8],
) -> ProgramResult {
    if is_cpi_call() {
        return Err(SettlementError::CalledViaCpi.into());
    }

    let input = FinalizeSettleInput::parse(instruction_data, accounts)?;
    let instructions = Instructions::try_from(input.instructions_sysvar_account)?;
    let current_index = instructions.load_current_index();

    // Reciprocity: the input index is a begin_settle instruction and that
    // instruction points to the current one.
    validate_counterpart(
        program_id,
        &instructions,
        current_index,
        input.begin_ix_index,
        SettlementInstruction::BeginSettle,
    )?;

    validate_is_state_pda(input.state_pda_account.address().as_array())?;

    // `BeginSettle` (which the counterpart check above guarantees ran) already
    // validated every push: its count, its destination, and that its source is
    // the canonical buffer for the order's buy mint. Verify the actual token
    // credit during the transfer, when the destination balances are available.

    with_state_pda_signer(|state_pda_signer| {
        push_funds(input.state_pda_account, state_pda_signer, input.pushes)
    })
}

/// Push each order's proceeds out of the settlement's buffers, signing each
/// transfer as the canonical state PDA (the buffers' SPL authority), or out of
/// the native SOL buffer's lamports for an order paid in native SOL.
///
/// `BeginSettle` validates the push accounts by checking:
/// 1. the `destination` matches the `buy_token_account` in the OrderIntentAccessor
/// 2. the sending buffer in the instruction is the one holding the
///    settlement's funds for the relevant buy asset. For native SOL, this is
///    the native SOL buffer, and for tokens, its the buffer account associated
///    with the buy_mint.
///
/// So ultimately, for an SPL push we are relying that the SPL token program
/// rejects a transfer whose source and destination mints differ (and, on a
/// `TransferChecked`, whose mint account differs from theirs).
///
/// We use two separate loops to effectively separate the SPL Token payments
/// from the native payments. This is because the SVM doesn't allow CPIs (in our
/// case, the SPL Transfer call) if the lamport count for an account involved
/// in the CPI changed before it (it reverts with `UnbalancedInstruction`).
#[must_use = "ignoring the output may lead to an unintended on-chain state"]
fn push_funds<'a>(
    state_pda_account: &AccountView,
    state_pda_signer: &Signer,
    pushes: Pushes<'a, AccountView>,
) -> ProgramResult {
    // Loop for orders not paying out native SOL
    for push in pushes.iter() {
        if push.source_buffer.address() != &NATIVE_SOL_BUFFER_PDA {
            let token_program = owning_token_program(push.destination)
                .map_err(|_| SettlementError::InvalidTokenProgram)?;
            let before = read_token_account(token_program, push.destination)?.amount;
            TransferMaybeChecked {
                token_program,
                from: push.source_buffer,
                mint: &read_mint_decimals(token_program, push.mint)?,
                to: push.destination,
                authority: state_pda_account,
                amount: push.amount,
                signer: state_pda_signer,
            }
            .invoke()?;
            let after = read_token_account(token_program, push.destination)?.amount;
            validate_payout_credit(before, after, push.amount)?;
        }
    }

    // Loop for orders paying out native SOL
    let mut native_sol_buffer = None;
    for push in pushes.iter() {
        if push.source_buffer.address() == &NATIVE_SOL_BUFFER_PDA {
            let mut source = *push.source_buffer;
            let mut destination = *push.destination;
            move_lamports(&mut source, &mut destination, push.amount)?;
            native_sol_buffer = Some(source);
        }
    }

    // The runtime rejects payouts leaving the buffer under-funded for rent, but
    // accepts ones emptying it entirely, and then deletes it, leaving native SOL
    // orders unsettleable.
    if native_sol_buffer.is_some_and(|buffer| buffer.lamports() == 0) {
        return Err(SettlementError::NativeSolBufferEmptied.into());
    }

    Ok(())
}

fn validate_payout_credit(before: u64, after: u64, expected: u64) -> ProgramResult {
    if after.checked_sub(before) != Some(expected) {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payout_requires_the_exact_increase_in_spendable_tokens() {
        assert_eq!(validate_payout_credit(50, 150, 100), Ok(()));
        assert_eq!(validate_payout_credit(150, 150, 0), Ok(()));
        assert_eq!(validate_payout_credit(0, u64::MAX, u64::MAX), Ok(()));
        for (before, after, expected) in [(50, 149, 100), (50, 151, 100), (u64::MAX, 0, 1)] {
            assert_eq!(
                validate_payout_credit(before, after, expected),
                Err(ProgramError::InvalidAccountData)
            );
        }
    }
}
