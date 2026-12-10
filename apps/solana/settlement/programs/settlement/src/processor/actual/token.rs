//! Token semantics supported by actual-output market settlement.
use crate::processor::utils::token::transfer_tokens;
use cow_settlement_interface::token_program::TokenProgram;
use pinocchio::{cpi::Signer, error::ProgramError, AccountView, Address, ProgramResult};
use pinocchio_token::state::Account as SplAccount;
use pinocchio_token_2022::state::{
    Account as ExtendedAccount, ExtensionType, Mint as ExtendedMint, StateWithExtensions,
};

/// The Token-2022 base and account type have already been validated. Walk TLVs
/// once and admit only extensions that preserve the public debit and credit.
#[inline(never)]
fn market_extensions(data: &[u8], mint: bool) -> ProgramResult {
    use ExtensionType::*;
    let mut tlv = data.get(SplAccount::LEN + 1..).unwrap_or_default();
    while let Some((header, tail)) = tlv.split_first_chunk::<4>() {
        let kind = u16::from_le_bytes([header[0], header[1]]);
        if kind == Uninitialized as u16 {
            break;
        }
        let len = u16::from_le_bytes([header[2], header[3]]);
        let (value, remaining) = tail
            .split_at_checked(usize::from(len))
            .ok_or(ProgramError::InvalidAccountData)?;
        let allowed = match (mint, ExtensionType::try_from(kind)?) {
            (true, MintCloseAuthority | PermanentDelegate) => len == 32,
            (true, ConfidentialTransferMint) => len == 65,
            (true, ConfidentialTransferFeeConfig) => len == 129,
            (true, MetadataPointer | GroupPointer | GroupMemberPointer) => len == 64,
            (true, TokenMetadata | TokenGroup | TokenGroupMember) => true,
            (true, TransferHook) => len == 64 && value[32..] == [0; 32],
            (true, TransferFeeConfig) => {
                // Two 18-byte TransferFee schedules follow the 72-byte authority
                // and withheld-amount fields. Each has epoch, maximum, then bps.
                len == 108
                    && [72, 90]
                        .into_iter()
                        .all(|i| value[i + 8..i + 16] == [0; 8] || value[i + 16..i + 18] == [0; 2])
            }
            (false, ImmutableOwner) => len == 0,
            (false, TransferFeeAmount) => len == 8,
            (false, TransferHookAccount) => value == [0],
            _ => false,
        };
        if !allowed {
            return Err(ProgramError::InvalidAccountData);
        }
        tlv = remaining;
    }
    if tlv.iter().any(|&byte| byte != 0) {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}

/// Admit only mints whose transfer behavior is the base SPL behavior.
pub(super) fn checked_market_mint(
    mint: &AccountView,
    token: TokenProgram,
) -> Result<u8, ProgramError> {
    if !mint.owned_by(token.as_address())
        || (token == TokenProgram::SplToken && mint.data_len() != ExtendedMint::BASE_LEN)
    {
        return Err(ProgramError::InvalidAccountData);
    }
    let data = mint.try_borrow()?;
    let state = StateWithExtensions::<ExtendedMint>::from_bytes(&data)?;
    if !state.base.is_initialized() {
        return Err(ProgramError::InvalidAccountData);
    }
    market_extensions(&data, true)?;
    Ok(state.base.decimals())
}

pub(super) struct MarketTokenAccount {
    pub(super) mint: Address,
    pub(super) owner: Address,
    pub(super) amount: u64,
    pub(super) rent: Option<u64>,
    has_other_authority: bool,
}

/// Read the initialized public balance and reject unsupported account behavior.
pub(super) fn market_account(
    account: &AccountView,
    program: TokenProgram,
) -> Result<MarketTokenAccount, ProgramError> {
    if !account.owned_by(program.as_address())
        || (program == TokenProgram::SplToken && account.data_len() != SplAccount::LEN)
    {
        return Err(ProgramError::InvalidAccountData);
    }
    let data = account.try_borrow()?;
    let state = StateWithExtensions::<ExtendedAccount>::from_bytes(&data)?;
    if !state.base.is_initialized() || state.base.is_frozen() {
        return Err(ProgramError::InvalidAccountData);
    }
    market_extensions(&data, false)?;
    let token = &state.base;
    Ok(MarketTokenAccount {
        mint: *token.mint(),
        owner: *token.owner(),
        amount: token.amount(),
        rent: token.native_amount(),
        has_other_authority: token.has_delegate() || token.close_authority().is_some(),
    })
}

pub(super) fn isolated_account(
    account: &AccountView,
    owner: &Address,
    mint: &Address,
    token_program: TokenProgram,
) -> Result<MarketTokenAccount, ProgramError> {
    let token = market_account(account, token_program)?;
    if &token.owner != owner || &token.mint != mint || token.has_other_authority {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(token)
}

/// Mixed-program settlements name their mints explicitly for checked transfers.
pub(super) fn market_transfer(
    from: &AccountView,
    to: &AccountView,
    authority: &AccountView,
    amount: u64,
    mint: Option<(&AccountView, u8)>,
    program: TokenProgram,
    signers: &[Signer],
) -> ProgramResult {
    if mint.is_none() && program != TokenProgram::SplToken {
        return Err(ProgramError::InvalidInstructionData);
    }
    transfer_tokens(from, to, authority, amount, mint, program, signers)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn extension(kind: ExtensionType, value: &[u8]) -> Vec<u8> {
        let mut bytes = vec![0; SplAccount::LEN + 1];
        bytes.extend_from_slice(&(kind as u16).to_le_bytes());
        bytes.extend_from_slice(&u16::try_from(value.len()).unwrap().to_le_bytes());
        bytes.extend_from_slice(value);
        bytes
    }

    #[test]
    fn both_fee_schedules_must_always_charge_zero() {
        for offset in [72, 90] {
            let mut fee = [0; 108];
            fee[offset + 16..offset + 18].copy_from_slice(&5u16.to_le_bytes());
            assert!(
                market_extensions(&extension(ExtensionType::TransferFeeConfig, &fee), true).is_ok()
            );
            fee[offset + 8..offset + 16].copy_from_slice(&100u64.to_le_bytes());
            assert!(
                market_extensions(&extension(ExtensionType::TransferFeeConfig, &fee), true)
                    .is_err()
            );
            fee[offset + 16..offset + 18].fill(0);
            assert!(
                market_extensions(&extension(ExtensionType::TransferFeeConfig, &fee), true).is_ok()
            );
        }
    }

    #[test]
    fn only_an_idle_hook_and_an_unrestricted_public_account_are_supported() {
        let mut hook = [7; 64];
        hook[32..].fill(0);
        assert!(market_extensions(&extension(ExtensionType::TransferHook, &hook), true).is_ok());
        hook[63] = 1;
        assert!(market_extensions(&extension(ExtensionType::TransferHook, &hook), true).is_err());
        for (kind, value) in [
            (ExtensionType::TransferHookAccount, &[1][..]),
            (ExtensionType::MemoTransfer, &[1][..]),
            (ExtensionType::CpiGuard, &[1][..]),
            (ExtensionType::ConfidentialTransferAccount, &[][..]),
        ] {
            assert!(market_extensions(&extension(kind, value), false).is_err());
        }
        // Historical withheld funds are independent of the public balance.
        assert!(market_extensions(
            &extension(ExtensionType::TransferFeeAmount, &45u64.to_le_bytes()),
            false
        )
        .is_ok());
        let mut truncated = extension(ExtensionType::TransferFeeConfig, &[0; 107]);
        assert!(market_extensions(&truncated, true).is_err());
        truncated.pop();
        assert!(market_extensions(&truncated, true).is_err());
    }
}
