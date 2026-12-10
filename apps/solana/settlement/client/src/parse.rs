//! A single entry point for parsing any settlement instruction, for off-chain
//! consumers (indexers) that receive instructions without knowing their kind
//! up front. The program itself dispatches in its entrypoint and never uses
//! this.

use cow_settlement_interface::{
    instruction::{
        actual::{
            FinishActualInput, PrepareMarketArgs, PrepareNativeInput, PrepareSolverInputArgs,
        },
        add_solver::AddSolverInput,
        cancel_order::CancelOrderInput,
        create_buffer::CreateBufferInput,
        create_order::CreateOrderInput,
        create_settlement_owned_order::CreateSettlementOwnedOrderInput,
        initialize::InitializeInput,
        reclaim_buffer::ReclaimBufferInput,
        reclaim_order::ReclaimOrderInput,
        remove_solver::RemoveSolverInput,
        settle::{BeginSettleInput, FinalizeSettleInput},
        transfer_authority::TransferAuthorityInput,
        withdraw_native_sol::WithdrawNativeSolInput,
        InstructionInputParsing,
    },
    recover_discriminator, SettlementInstruction,
};
use solana_program_error::ProgramError;

/// A settlement instruction parsed by [`parse_instruction`].
pub enum ParsedInstruction<'a, A> {
    Initialize(InitializeInput<'a, A>),
    CreateOrder(CreateOrderInput<'a, A>),
    CancelOrder(CancelOrderInput<'a, A>),
    CreateSettlementOwnedOrder(CreateSettlementOwnedOrderInput<'a, A>),
    CreateBuffer(CreateBufferInput<'a, A>),
    BeginSettle(BeginSettleInput<'a, A>),
    BeginActual(BeginSettleInput<'a, A>, &'a A),
    FinishActual(FinishActualInput, &'a [A; 8]),
    PrepareNative(PrepareNativeInput, &'a [A; 6]),
    PrepareMarket(PrepareMarketArgs, &'a [A; 13]),
    PrepareSolverInput(PrepareSolverInputArgs, &'a [A; 7]),
    FinalizeSettle(FinalizeSettleInput<'a, A>),
    ReclaimOrder(ReclaimOrderInput<'a, A>),
    ReclaimBuffer(ReclaimBufferInput<'a, A>),
    TransferAuthority(TransferAuthorityInput<'a, A>),
    AddSolver(AddSolverInput<'a, A>),
    RemoveSolver(RemoveSolverInput<'a, A>),
    WithdrawNativeSol(WithdrawNativeSolInput<'a, A>),
}

/// Parses any settlement instruction by its discriminator.
pub fn parse_instruction<'a, A>(
    instruction_data: &'a [u8],
    accounts: &'a [A],
) -> Result<ParsedInstruction<'a, A>, ProgramError> {
    let (discriminator, remaining_data) = recover_discriminator(instruction_data)?;
    Ok(match discriminator {
        SettlementInstruction::Initialize => {
            ParsedInstruction::Initialize(InitializeInput::parse_body(remaining_data, accounts)?)
        }
        SettlementInstruction::CreateOrder => {
            ParsedInstruction::CreateOrder(CreateOrderInput::parse_body(remaining_data, accounts)?)
        }
        SettlementInstruction::CancelOrder => {
            ParsedInstruction::CancelOrder(CancelOrderInput::parse_body(remaining_data, accounts)?)
        }
        SettlementInstruction::CreateSettlementOwnedOrder => {
            ParsedInstruction::CreateSettlementOwnedOrder(
                CreateSettlementOwnedOrderInput::parse_body(remaining_data, accounts)?,
            )
        }
        SettlementInstruction::CreateBuffer => ParsedInstruction::CreateBuffer(
            CreateBufferInput::parse_body(remaining_data, accounts)?,
        ),
        SettlementInstruction::BeginActual => {
            let (staging, legacy) = accounts
                .split_last()
                .ok_or(ProgramError::NotEnoughAccountKeys)?;
            let begin = BeginSettleInput::parse_body(remaining_data, legacy)?;
            if begin.orders.len() != 1 {
                return Err(ProgramError::InvalidInstructionData);
            }
            ParsedInstruction::BeginActual(begin, staging)
        }
        SettlementInstruction::FinishActual => {
            let (core, tail) = accounts
                .split_first_chunk::<8>()
                .ok_or(ProgramError::InvalidInstructionData)?;
            if !matches!(
                (tail.len(), instruction_data.len()),
                (0, 20) | (3 | 6, 20 | 21) | (4 | 7, 45)
            ) {
                return Err(ProgramError::InvalidInstructionData);
            }
            ParsedInstruction::FinishActual(FinishActualInput::parse(instruction_data)?, core)
        }
        SettlementInstruction::PrepareNative => ParsedInstruction::PrepareNative(
            PrepareNativeInput::parse(instruction_data)?,
            accounts
                .try_into()
                .map_err(|_| ProgramError::InvalidInstructionData)?,
        ),
        SettlementInstruction::PrepareMarket => ParsedInstruction::PrepareMarket(
            PrepareMarketArgs::parse(instruction_data)?,
            accounts
                .try_into()
                .map_err(|_| ProgramError::InvalidInstructionData)?,
        ),
        SettlementInstruction::PrepareSolverInput => ParsedInstruction::PrepareSolverInput(
            PrepareSolverInputArgs::parse(instruction_data)?,
            accounts
                .try_into()
                .map_err(|_| ProgramError::InvalidInstructionData)?,
        ),
        SettlementInstruction::BeginSettle => {
            ParsedInstruction::BeginSettle(BeginSettleInput::parse_body(remaining_data, accounts)?)
        }
        SettlementInstruction::FinalizeSettle => ParsedInstruction::FinalizeSettle(
            FinalizeSettleInput::parse_body(remaining_data, accounts)?,
        ),
        SettlementInstruction::ReclaimOrder => ParsedInstruction::ReclaimOrder(
            ReclaimOrderInput::parse_body(remaining_data, accounts)?,
        ),
        SettlementInstruction::ReclaimBuffer => ParsedInstruction::ReclaimBuffer(
            ReclaimBufferInput::parse_body(remaining_data, accounts)?,
        ),
        SettlementInstruction::TransferAuthority => ParsedInstruction::TransferAuthority(
            TransferAuthorityInput::parse_body(remaining_data, accounts)?,
        ),
        SettlementInstruction::AddSolver => {
            ParsedInstruction::AddSolver(AddSolverInput::parse_body(remaining_data, accounts)?)
        }
        SettlementInstruction::RemoveSolver => ParsedInstruction::RemoveSolver(
            RemoveSolverInput::parse_body(remaining_data, accounts)?,
        ),
        SettlementInstruction::WithdrawNativeSol => ParsedInstruction::WithdrawNativeSol(
            WithdrawNativeSolInput::parse_body(remaining_data, accounts)?,
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instruction::{
        AddSolver, BeginSettle, CancelOrder, CreateBuffers, CreateOrder,
        CreateSettlementOwnedOrder, FinalizeSettle, Initialize, InitializedIntent, RemoveSolver,
        WithdrawNativeSol,
    };
    use cow_settlement_interface::{
        data::intent::fixtures::sample_intent,
        fixtures::pubkey_from_seed,
        instruction::{
            fixtures::fake_account_from_array, reclaim_buffer::ReclaimBuffer,
            reclaim_order::ReclaimOrder, transfer_authority::TransferAuthority,
        },
        token_program::TokenProgram,
        Instruction, Role,
    };

    #[test]
    fn finish_accepts_exactly_the_legacy_or_wallet_market_accounts() {
        let ix = build(SettlementInstruction::FinishActual);
        let accounts = core::array::from_fn::<_, 26, _>(|i| i);
        for len in [8, 11, 14] {
            let ParsedInstruction::FinishActual(_, core) =
                parse_instruction(&ix.data, &accounts[..len]).unwrap()
            else {
                panic!("expected an actual-output finish");
            };
            assert_eq!(core, &accounts[..8]);
        }
        for len in [7, 9, 10, 12, 13, 15, 22, 25] {
            assert!(matches!(
                parse_instruction(&ix.data, &accounts[..len]),
                Err(ProgramError::InvalidInstructionData)
            ));
        }
        for flags in [0, 1, 2, 3, 4, u8::MAX] {
            let mut data = ix.data.clone();
            data.push(flags);
            assert!(parse_instruction(&data, &accounts[..8]).is_err());
            match parse_instruction(&data, &accounts[..11]) {
                Ok(ParsedInstruction::FinishActual(terms, _)) => {
                    assert!((1..=3).contains(&flags));
                    assert_eq!(terms.close_flags, flags);
                }
                Err(ProgramError::InvalidInstructionData) => assert!(!(1..=3).contains(&flags)),
                _ => panic!("unexpected flags encoding"),
            }
            data.push(0);
            assert!(parse_instruction(&data, &accounts[..11]).is_err());
        }
        for flags in 8..=11u8 {
            let mut data = ix.data.clone();
            data.push(flags);
            for value in [2u64, 3, 17] {
                data.extend_from_slice(&value.to_le_bytes());
            }
            for len in [12, 15] {
                let Ok(ParsedInstruction::FinishActual(terms, _)) =
                    parse_instruction(&data, &accounts[..len])
                else {
                    panic!("expected native-fee terms");
                };
                assert_eq!(terms.native_fee.unwrap().max_fee_lamports, 17);
            }
            for len in [8, 11, 14, 22, 25] {
                assert!(parse_instruction(&data, &accounts[..len]).is_err());
            }
            data[21..29].fill(0);
            assert!(parse_instruction(&data, &accounts[..12]).is_err());
        }
    }

    /// One buildable instruction per discriminator. The exhaustive match makes
    /// a new instruction a compile error until this test covers it.
    fn build(instruction: SettlementInstruction) -> Instruction {
        let program_id = pubkey_from_seed("program id");
        let payer = pubkey_from_seed("payer");
        let intent = sample_intent(Default::default());
        match instruction {
            SettlementInstruction::Initialize => Initialize {
                program_id,
                payer,
                manager: payer,
                solver_authority: payer,
                reclaim_authority: payer,
                settlement_owned_order_authority: payer,
            }
            .into(),
            SettlementInstruction::CreateOrder => CreateOrder {
                program_id,
                owner: intent.owner,
                created_by: payer,
                intent: &intent,
            }
            .into(),
            SettlementInstruction::CancelOrder => CancelOrder {
                program_id,
                owner: intent.owner,
                created_by: payer,
                intent: &intent,
            }
            .into(),
            SettlementInstruction::CreateSettlementOwnedOrder => CreateSettlementOwnedOrder {
                program_id,
                authority: payer,
                created_by: payer,
                intent: &intent,
            }
            .into(),
            SettlementInstruction::CreateBuffer => CreateBuffers {
                program_id,
                payer,
                token_program: TokenProgram::SplToken,
                mints: &[pubkey_from_seed("mint")],
            }
            .into(),
            SettlementInstruction::BeginActual => {
                let mut ix = build(SettlementInstruction::BeginSettle);
                ix.data[0] = 13;
                ix.accounts.push(ix.accounts[0].clone());
                ix
            }
            SettlementInstruction::PrepareNative => {
                cow_settlement_interface::instruction::actual::PrepareNative {
                    program_id,
                    wallet: payer,
                    source: pubkey_from_seed("native source"),
                    nonce: [1; 8],
                    sell_amount: 1,
                }
                .into()
            }
            SettlementInstruction::FinishActual => {
                let mut ix = build(SettlementInstruction::BeginSettle);
                ix.data = vec![0; 20];
                ix.data[0] = 14;
                ix.accounts.truncate(8);
                ix
            }
            SettlementInstruction::PrepareMarket => {
                cow_settlement_interface::instruction::actual::PrepareMarket {
                    program_id,
                    wallet: payer,
                    solver: pubkey_from_seed("solver"),
                    order: payer,
                    sell_source: payer,
                    solver_input: payer,
                    sell_mint: payer,
                    destination: payer,
                    buy_mint: pubkey_from_seed("buy"),
                    stage: payer,
                    sell_program: TokenProgram::SplToken,
                    buy_program: TokenProgram::SplToken,
                    args: PrepareMarketArgs {
                        flags: 0,
                        sell_amount: 2,
                        minimum: 2,
                        benchmark: 2,
                        valid_to: 5,
                        nonce: [4; 8],
                        stage_seed: [5; 16],
                        max_fee_lamports: None,
                    },
                }
                .into()
            }
            SettlementInstruction::PrepareSolverInput => {
                cow_settlement_interface::instruction::actual::PrepareSolverInput {
                    program_id,
                    wallet: payer,
                    source: pubkey_from_seed("order input"),
                    solver: pubkey_from_seed("solver"),
                    mint: pubkey_from_seed("sell mint"),
                    token_program: TokenProgram::SplToken,
                    nonce: [7; 8],
                }
                .into()
            }
            SettlementInstruction::BeginSettle => BeginSettle {
                program_id,
                solver: payer,
                finalize_ix_index: 1,
                auction_id: 42,
                only_token_program: None,
                orders: &[InitializedIntent {
                    intent: &intent,
                    pulls: &[],
                    use_transfer_checked: false,
                }],
            }
            .into(),
            SettlementInstruction::FinalizeSettle => FinalizeSettle {
                program_id,
                begin_ix_index: 0,
                only_token_program: None,
                orders: &[],
            }
            .into(),
            SettlementInstruction::ReclaimOrder => ReclaimOrder {
                program_id,
                order_pda: pubkey_from_seed("order pda"),
                reclaim_recipient: payer,
                owner: None,
            }
            .instruction(),
            SettlementInstruction::ReclaimBuffer => ReclaimBuffer {
                program_id,
                state_pda: pubkey_from_seed("state pda"),
                reclaim_authority: payer,
                reclaim_recipient: payer,
                token_program: pubkey_from_seed("token program"),
                buffers: &[(pubkey_from_seed("buffer pda"), pubkey_from_seed("mint"), 0)],
            }
            .into(),
            SettlementInstruction::TransferAuthority => TransferAuthority {
                program_id,
                signer: payer,
                state_pda: pubkey_from_seed("state pda"),
                role: Role::Manager,
                new_authority: payer,
            }
            .into(),
            SettlementInstruction::AddSolver => AddSolver {
                program_id,
                authority: payer,
                payer,
                solver: pubkey_from_seed("solver"),
            }
            .into(),
            SettlementInstruction::RemoveSolver => RemoveSolver {
                program_id,
                authority: payer,
                rent_recipient: payer,
                solver: pubkey_from_seed("solver"),
            }
            .into(),
            SettlementInstruction::WithdrawNativeSol => WithdrawNativeSol {
                program_id,
                authority: payer,
                recipient: payer,
                amount: 42,
            }
            .into(),
        }
    }

    /// Every instruction parses to its `ParsedInstruction` variant. Both
    /// matches are wildcard-free, so adding an instruction fails to compile
    /// until it is handled here.
    #[test]
    fn parses_every_instruction_to_its_variant() {
        for expected in [
            SettlementInstruction::Initialize,
            SettlementInstruction::CreateOrder,
            SettlementInstruction::CancelOrder,
            SettlementInstruction::CreateSettlementOwnedOrder,
            SettlementInstruction::CreateBuffer,
            SettlementInstruction::BeginSettle,
            SettlementInstruction::FinalizeSettle,
            SettlementInstruction::BeginActual,
            SettlementInstruction::FinishActual,
            SettlementInstruction::PrepareNative,
            SettlementInstruction::PrepareMarket,
            SettlementInstruction::PrepareSolverInput,
            SettlementInstruction::ReclaimOrder,
            SettlementInstruction::ReclaimBuffer,
            SettlementInstruction::TransferAuthority,
            SettlementInstruction::AddSolver,
            SettlementInstruction::RemoveSolver,
            SettlementInstruction::WithdrawNativeSol,
        ] {
            let ix = build(expected);
            let accounts: Vec<_> = ix
                .accounts
                .iter()
                .map(|meta| fake_account_from_array(meta.pubkey.to_bytes()))
                .collect();
            let parsed = parse_instruction(&ix.data, &accounts)
                .unwrap_or_else(|err| panic!("{expected:?} failed to parse: {err:?}"));
            let actual = match parsed {
                ParsedInstruction::Initialize(_) => SettlementInstruction::Initialize,
                ParsedInstruction::CreateOrder(_) => SettlementInstruction::CreateOrder,
                ParsedInstruction::CancelOrder(_) => SettlementInstruction::CancelOrder,
                ParsedInstruction::CreateSettlementOwnedOrder(_) => {
                    SettlementInstruction::CreateSettlementOwnedOrder
                }
                ParsedInstruction::CreateBuffer(_) => SettlementInstruction::CreateBuffer,
                ParsedInstruction::BeginActual(..) => SettlementInstruction::BeginActual,
                ParsedInstruction::PrepareNative(..) => SettlementInstruction::PrepareNative,
                ParsedInstruction::PrepareMarket(..) => SettlementInstruction::PrepareMarket,
                ParsedInstruction::PrepareSolverInput(..) => {
                    SettlementInstruction::PrepareSolverInput
                }
                ParsedInstruction::FinishActual(..) => SettlementInstruction::FinishActual,
                ParsedInstruction::BeginSettle(_) => SettlementInstruction::BeginSettle,
                ParsedInstruction::FinalizeSettle(_) => SettlementInstruction::FinalizeSettle,
                ParsedInstruction::ReclaimOrder(_) => SettlementInstruction::ReclaimOrder,
                ParsedInstruction::ReclaimBuffer(_) => SettlementInstruction::ReclaimBuffer,
                ParsedInstruction::TransferAuthority(_) => SettlementInstruction::TransferAuthority,
                ParsedInstruction::AddSolver(_) => SettlementInstruction::AddSolver,
                ParsedInstruction::RemoveSolver(_) => SettlementInstruction::RemoveSolver,
                ParsedInstruction::WithdrawNativeSol(_) => SettlementInstruction::WithdrawNativeSol,
            };
            assert_eq!(actual, expected);
        }
    }
}
