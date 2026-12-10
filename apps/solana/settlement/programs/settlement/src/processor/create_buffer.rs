//! `CreateBuffer` instruction handler.

use cow_settlement_interface::{
    instruction::{
        create_buffer::{BufferAccounts, CreateBufferInput},
        InstructionInputParsing,
    },
    pda::buffer::buffer_pda_seeds,
};

use crate::pda::state::STATE_PDA;
use pinocchio::{AccountView, Address, ProgramResult};

use crate::processor::utils::{
    pda::CanonicalPda,
    token::{initialize_token, owning_token_program, token_account_len},
};

pub fn process_create_buffer(
    program_id: &Address,
    accounts: &mut [AccountView],
    instruction_data: &[u8],
) -> ProgramResult {
    let input = CreateBufferInput::parse(instruction_data, accounts)?;

    for BufferAccounts { buffer_pda, mint } in input.buffers() {
        // One buffer per token. `CanonicalPda::create_idempotent` derives the
        // canonical bump and, by signing the allocation with the buffer seeds,
        // rejects any `buffer_pda` that isn't the canonical address. The buffer
        // is a token account, so it's assigned to the token program rather than
        // to the settlement program.
        //
        // A buffer belongs to the same program as the mint it holds, so the
        // mint's owner is what says which program to allocate it to and
        // initialize it with. That is also the only check `mint` needs here:
        // `InitializeAccount3` requires a real mint of that program (and
        // special-cases the native mint), so a check of our own would be
        // redundant.
        let token_program = owning_token_program(mint)?;
        let token_program_id = token_program.as_address();

        let mint_key = mint.address().as_array();
        let (created, _) = CanonicalPda {
            program_id,
            payer: input.payer,
            pda: buffer_pda,
            size: token_account_len(token_program, mint)?,
            owner: token_program_id,
            seeds: buffer_pda_seeds(mint_key),
        }
        .create_idempotent()?;

        // An existing buffer is already an initialized token account, so only
        // initialize a freshly created one.
        if created {
            // The buffers' token authority is the settlement state PDA, the
            // single authority over every buffer.
            initialize_token(buffer_pda, mint, &STATE_PDA, token_program_id)?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pda::ID as PROGRAM_ID;
    use cow_settlement_interface::instruction::create_buffer::fixtures::{
        create_buffer_data, NUM_SHARED_ACCOUNTS,
    };
    use cow_settlement_interface::instruction::fixtures::fake_sequential_accounts;
    use pinocchio::error::ProgramError;

    #[test]
    fn process_create_buffer_propagates_error() {
        let mut data = create_buffer_data();
        data.push(0); // make the data too long to trigger a parse error
        assert_eq!(
            process_create_buffer(&PROGRAM_ID, &mut [], &data),
            Err(ProgramError::InvalidInstructionData),
        );
    }

    #[test]
    fn process_create_buffer_rejects_wrong_token_program() {
        let data = create_buffer_data();
        // The three shared accounts plus one (buffer_pda, mint) pair so parsing
        // succeeds and reaches the token-program check. The third account (token
        // program) is not the SPL Token program.
        let mut accounts = fake_sequential_accounts::<{ NUM_SHARED_ACCOUNTS + 2 }>();
        assert_eq!(
            process_create_buffer(&PROGRAM_ID, &mut accounts, &data),
            Err(ProgramError::IncorrectProgramId),
        );
    }
}
