//! Instruction dispatch for the settlement program.

mod actual;
mod add_solver;
mod begin_settle;
mod cancel_order;
mod create_buffer;
mod create_order;
mod create_settlement_owned_order;
mod finalize_settle;
mod initialize;
mod reclaim_buffer;
mod reclaim_order;
mod remove_solver;
mod transfer_authority;
pub mod utils;
mod withdraw_native_sol;

use add_solver::process_add_solver;
use begin_settle::process_begin_settle;
use cancel_order::process_cancel_order;
use create_buffer::process_create_buffer;
use create_order::process_create_order;
use create_settlement_owned_order::process_create_settlement_owned_order;
use finalize_settle::process_finalize_settle;
use initialize::process_initialize;
use reclaim_buffer::process_reclaim_buffer;
use reclaim_order::process_reclaim_order;
use remove_solver::process_remove_solver;
use transfer_authority::process_transfer_authority;
use withdraw_native_sol::process_withdraw_native_sol;

use cow_settlement_interface::{recover_discriminator, SettlementInstruction};
use pinocchio::{AccountView, Address, ProgramResult};

pub fn process_instruction(
    program_id: &Address,
    accounts: &mut [AccountView],
    instruction_data: &[u8],
) -> ProgramResult {
    let (discriminator, _) = recover_discriminator(instruction_data)?;
    match discriminator {
        SettlementInstruction::PrepareMarket => actual::prepare_market(program_id, accounts, instruction_data),
        SettlementInstruction::PrepareNative => actual::prepare_native(program_id, accounts, instruction_data),
        SettlementInstruction::PrepareSolverInput => actual::prepare_solver_input(program_id, accounts, instruction_data),
        SettlementInstruction::BeginActual => actual::begin(program_id, accounts, instruction_data),
        SettlementInstruction::FinishActual => actual::finish(program_id, accounts, instruction_data),
        SettlementInstruction::BeginSettle => {
            process_begin_settle(program_id, accounts, instruction_data)
        }
        SettlementInstruction::FinalizeSettle => {
            process_finalize_settle(program_id, accounts, instruction_data)
        }
        SettlementInstruction::CancelOrder => {
            process_cancel_order(program_id, accounts, instruction_data)
        }
        SettlementInstruction::CreateOrder => {
            process_create_order(program_id, accounts, instruction_data)
        }
        SettlementInstruction::CreateSettlementOwnedOrder => {
            process_create_settlement_owned_order(program_id, accounts, instruction_data)
        }
        SettlementInstruction::Initialize => {
            process_initialize(program_id, accounts, instruction_data)
        }
        SettlementInstruction::CreateBuffer => {
            process_create_buffer(program_id, accounts, instruction_data)
        }
        SettlementInstruction::ReclaimOrder => process_reclaim_order(accounts, instruction_data),
        SettlementInstruction::ReclaimBuffer => {
            process_reclaim_buffer(program_id, accounts, instruction_data)
        }
        SettlementInstruction::TransferAuthority => {
            process_transfer_authority(accounts, instruction_data)
        }
        SettlementInstruction::AddSolver => process_add_solver(accounts, instruction_data),
        SettlementInstruction::RemoveSolver => process_remove_solver(accounts, instruction_data),
        SettlementInstruction::WithdrawNativeSol => {
            process_withdraw_native_sol(accounts, instruction_data)
        }
    }
}
