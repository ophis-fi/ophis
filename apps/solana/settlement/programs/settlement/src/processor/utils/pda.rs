//! Canonical PDA creation shared across instruction handlers.

use pinocchio::{
    address::MAX_SEEDS,
    cpi::{Seed, Signer},
    error::ProgramError,
    AccountView, Address,
};

use pinocchio_system::instructions::CreateAccountAllowPrefund;

/// Description of a canonical PDA to create: the account at `pda`, assigned to
/// `owner` and funded by `payer`.
///
/// `seeds` are the canonical PDA seeds *without* the bump; the canonical bump
/// is derived under `program_id` and appended in [`Self::create_idempotent`].
/// Signing `CreateAccount` with these seeds implicitly checks that `pda` is the
/// canonical address: the runtime grants the PDA signature only for the address
/// the seeds derive, so any other `pda` fails the CPI.
///
/// `owner` is the program the new account is assigned to. It is usually
/// `program_id` (a program-owned PDA), but differs when the account must be
/// owned by another program, as for example a buffer token account owned by the
/// SPL Token program.
pub struct CanonicalPda<'a, const N: usize> {
    pub program_id: &'a Address,
    pub payer: &'a AccountView,
    pub pda: &'a AccountView,
    pub size: u64,
    pub owner: &'a Address,
    pub seeds: [&'a [u8]; N],
}

impl<const N: usize> CanonicalPda<'_, N> {
    /// Create the canonical account, or do nothing if it already exists.
    /// Returns `true` if it created the account, `false` if it already existed.
    ///
    /// Idempotent on the same input so two parties racing to create the same
    /// buffer or order both succeed instead of one failing with
    /// `AccountAlreadyInUse`.
    ///
    /// Here we assume that we will never create an account for the same seeds
    /// but for a different owner. If the caller does, then the function
    /// still tries to create the account, which then reverts with the system
    /// program's `AccountAlreadyInUse` because the account already exists.
    #[must_use = "the flag says whether follow-up initialization is still needed"]
    pub fn create_idempotent(self) -> Result<(bool, u8), ProgramError> {
        let (canonical, bump) = Address::find_program_address(&self.seeds, self.program_id);

        // Verify whether the PDA is initialized.
        // We do that through `owned_by` because only this program can set this
        // property. This is more reliable than, for example, checking that the
        // data is empty since some PDA may be initialized with zero size.
        // In principle we could just check that owner != system_program.
        // Here instead we compare it with the input owner. This is so that if
        // the same account is initialized twice with different owners then
        // execution eventually revert instead of silently accepting an existing
        // PDA using a different owner than expected.
        // In doing this this, we also assume that self.owner isn't the System
        // Program, which is the default owner of all accounts that weren't
        //  initialized. We take the risk as this isn't user-specified input and
        // there's no reason to actually assign a PDA to the System Program.
        if self.pda.address() == &canonical && self.pda.owned_by(self.owner) {
            return Ok((false, bump));
        }

        // A PDA has at most `MAX_SEEDS` seeds, so `N` stays well below
        // `usize::MAX` and the `N + 1` below cannot overflow. Asserting it in a
        // `const` block makes that a compile-time guarantee rather than a
        // runtime risk.
        const SETTLEMENT_SEEDS: usize = 4;
        const { assert!(N < SETTLEMENT_SEEDS && SETTLEMENT_SEEDS <= MAX_SEEDS) };

        // Seed count is fixed by the loader, so the signer can live on the
        // stack even when the program creates multiple PDAs in one transaction.
        let bump_seed = [bump];
        let mut signer_seeds: [Seed; SETTLEMENT_SEEDS] =
            core::array::from_fn(|_| Seed::from(&bump_seed));
        for (index, seed) in self.seeds.into_iter().enumerate() {
            signer_seeds[index] = Seed::from(seed);
        }
        let signer = Signer::from(&signer_seeds[..=N]);

        // `CreateAccountAllowPrefund` mirrors `CreateAccount` but does not
        // assert that the target starts with zero lamports. A PDA address is
        // publicly derivable, so without this anyone could permanently block
        // creation by first sending the address a single lamport, which makes
        // the System program's plain `CreateAccount` revert with
        // `AccountAlreadyInUse`.
        CreateAccountAllowPrefund::with_minimum_balance(
            self.payer, self.pda, self.size, self.owner, None,
        )?
        .invoke_signed(&[signer])?;
        Ok((true, bump))
    }

    /// Create the canonical account, reverting with
    /// [`ProgramError::AccountAlreadyInitialized`] if it already exists.
    #[must_use = "ignoring the output means the PDA could be incorrectly set up"]
    pub fn create_new(self) -> Result<u8, ProgramError> {
        let (created, bump) = self.create_idempotent()?;
        if created {
            Ok(bump)
        } else {
            Err(ProgramError::AccountAlreadyInitialized)
        }
    }
}
