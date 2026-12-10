//! Canonical addresses for token buffers and the native SOL treasury.
use cow_settlement_interface::{
    data::intent::ENCODED_NATIVE_SOL_TRANSFER,
    pda::buffer::{find_buffer_pda, NATIVE_SOL_BUFFER_PDA_SEEDS},
    SettlementError,
};
use solana_address::Address;
use solana_program_error::ProgramError;

pub const NATIVE_SOL_BUFFER_PDA_AND_BUMP: ([u8; 32], u8) =
    const_crypto::ed25519::derive_program_address(
        &NATIVE_SOL_BUFFER_PDA_SEEDS,
        crate::ID.as_array(),
    );

/// The buffer holding the lamports paid out to orders buying native SOL, under
/// [`crate::pda::ID`], derived at compile time.
pub const NATIVE_SOL_BUFFER_PDA: Address =
    Address::new_from_array(NATIVE_SOL_BUFFER_PDA_AND_BUMP.0);

/// All token buffers created by this program use the canonical seeds. The
/// bump in an order is a derivation hint and may be stale on older orders.
#[must_use = "ignoring the output means ignoring the validation result"]
pub fn validate_buffer_pda(
    buffer: &Address,
    mint: &[u8; 32],
    _bump: u8,
) -> Result<(), ProgramError> {
    let canonical = if mint == ENCODED_NATIVE_SOL_TRANSFER.as_array() {
        NATIVE_SOL_BUFFER_PDA
    } else {
        find_buffer_pda(&crate::ID, &Address::new_from_array(*mint)).0
    };
    (*buffer == canonical)
        .then_some(())
        .ok_or(SettlementError::PushSourceNotBuffer.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use cow_settlement_interface::fixtures::pubkey_from_seed;
    use cow_settlement_interface::pda::buffer::{find_native_sol_buffer_pda, KNOWN_MINTS};
    use cow_settlement_interface::Pubkey;

    const A_KNOWN_MINT: Pubkey = Pubkey::from_str_const(KNOWN_MINTS[0]);

    #[test]
    fn pinned_native_sol_buffer_pda_is_canonical() {
        let (pda, bump) = find_native_sol_buffer_pda(&crate::ID);
        assert_eq!(NATIVE_SOL_BUFFER_PDA_AND_BUMP, (*pda.as_array(), bump));
    }

    #[test]
    fn native_sol_buffer_is_not_the_native_markers_mint_buffer() {
        let (marker_buffer, _) = find_buffer_pda(&crate::ID, &ENCODED_NATIVE_SOL_TRANSFER);
        assert_ne!(NATIVE_SOL_BUFFER_PDA, marker_buffer);
    }

    #[test]
    fn accepts_the_canonical_buffer_for_every_previously_cached_mint() {
        for name in KNOWN_MINTS {
            let mint = Pubkey::from_str_const(name);
            let (address, bump) = find_buffer_pda(&crate::ID, &mint);
            validate_buffer_pda(&address, mint.as_array(), bump).unwrap();
            validate_buffer_pda(&address, mint.as_array(), bump ^ 1).unwrap();
        }
    }

    #[test]
    fn accepts_the_known_buffer() {
        let (pda, bump) = find_buffer_pda(&crate::ID, &A_KNOWN_MINT);

        validate_buffer_pda(&pda, A_KNOWN_MINT.as_array(), bump)
            .expect("the known buffer PDA must be accepted");
    }

    #[test]
    fn rejects_an_invalid_address_for_a_known_mint() {
        let (_, bump) = find_buffer_pda(&crate::ID, &A_KNOWN_MINT);

        let err = validate_buffer_pda(
            &pubkey_from_seed("not the known buffer"),
            A_KNOWN_MINT.as_array(),
            bump,
        )
        .expect_err("a non-canonical address must be rejected");
        assert_eq!(err, SettlementError::PushSourceNotBuffer.into());
    }

    #[test]
    fn accepts_the_native_sol_buffer() {
        validate_buffer_pda(
            &NATIVE_SOL_BUFFER_PDA,
            ENCODED_NATIVE_SOL_TRANSFER.as_array(),
            NATIVE_SOL_BUFFER_PDA_AND_BUMP.1,
        )
        .expect("the native SOL buffer must be accepted");
    }

    #[test]
    fn rejects_the_native_markers_mint_buffer_as_the_native_sol_buffer() {
        let (pda, bump) = find_buffer_pda(&crate::ID, &ENCODED_NATIVE_SOL_TRANSFER);

        let err = validate_buffer_pda(&pda, ENCODED_NATIVE_SOL_TRANSFER.as_array(), bump)
            .expect_err("only the native SOL buffer holds native SOL");
        assert_eq!(err, SettlementError::PushSourceNotBuffer.into());
    }

    #[test]
    fn ignores_the_bump_for_a_known_mint() {
        let (pda, bump) = find_buffer_pda(&crate::ID, &A_KNOWN_MINT);

        validate_buffer_pda(&pda, A_KNOWN_MINT.as_array(), bump ^ 1)
            .expect("the known buffer PDA must be accepted whatever the bump");
    }

    #[test]
    fn accepts_an_unknown_mint_buffer_via_the_general_check() {
        let mint = pubkey_from_seed("an unknown mint");
        let (pda, bump) = find_buffer_pda(&crate::ID, &mint);

        validate_buffer_pda(&pda, mint.as_array(), bump)
            .expect("the canonical buffer PDA for an unknown mint must be accepted");
    }

    #[test]
    fn rejects_an_invalid_address_for_an_unknown_mint() {
        let mint = pubkey_from_seed("another unknown mint");
        let (_, bump) = find_buffer_pda(&crate::ID, &mint);

        let err = validate_buffer_pda(
            &pubkey_from_seed("not the unknown buffer"),
            mint.as_array(),
            bump,
        )
        .expect_err("a non-canonical address must be rejected");
        assert_eq!(err, SettlementError::PushSourceNotBuffer.into());
    }
}
