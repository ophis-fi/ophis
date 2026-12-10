//! Actual-output settlement for a complete exact-in sell. The signed intent
//! carries the fee terms; the active order's isolated SPL account receives the
//! entire swap output. Native SOL uses the classic wrapped SOL mint there.

use crate::{
    data::intent::ENCODED_NATIVE_SOL_TRANSFER, instruction::settle::INSTRUCTIONS_SYSVAR_ID,
    token_program::TokenProgram, AccountMeta, Instruction, SettlementInstruction,
};
use solana_program_error::ProgramError;
use solana_pubkey::Pubkey;

pub const TAG: &[u8; 8] = b"OPHISPI3";
pub const NATIVE_FEE_TAG: &[u8; 8] = b"OPHISPI5";
pub const NATIVE_FEE_RECEIPT_TAG: &[u8; 8] = b"OPHISRC5";
pub const RECEIPT_TAG: &[u8; 8] = b"OPHISRC3";
pub const MARKET_RECEIPT_TAG: &[u8; 8] = b"OPHISRC4";
pub const WRAPPED_SOL: Pubkey =
    Pubkey::from_str_const("So11111111111111111111111111111111111111112");
const STABLES: [Pubkey; 5] = [
    Pubkey::from_str_const("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
    Pubkey::from_str_const("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"),
    Pubkey::from_str_const("HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr"),
    Pubkey::from_str_const("2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo"),
    Pubkey::from_str_const("2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH"),
];

/// The wallet signs both amounts and a nonce as part of its order. A zero
/// benchmark opts out of improvement sharing; the base fee still applies.
#[derive(Clone, Copy, Debug)]
pub struct Terms {
    pub benchmark: u64,
    pub max_cost: u64,
}

impl Terms {
    pub fn parse(data: &[u8; 32]) -> Result<Self, ProgramError> {
        let (tag, tail) = data.split_first_chunk::<8>().unwrap();
        if tag != TAG && tag != NATIVE_FEE_TAG {
            return Err(ProgramError::InvalidInstructionData);
        }
        let ([benchmark, max_cost, _nonce], []) = tail.as_chunks::<8>() else {
            unreachable!()
        };
        Ok(Self {
            benchmark: u64::from_le_bytes(*benchmark),
            max_cost: if tag == NATIVE_FEE_TAG {
                0
            } else {
                u64::from_le_bytes(*max_cost)
            },
        })
    }

    pub fn split(
        self,
        gross: u64,
        cost: u64,
        sell: &Pubkey,
        buy: &Pubkey,
    ) -> Result<Amounts, ProgramError> {
        if cost > self.max_cost {
            return Err(ProgramError::InvalidInstructionData);
        }
        let net = gross
            .checked_sub(cost)
            .ok_or(ProgramError::InsufficientFunds)?;
        let stable = |mint: &Pubkey| STABLES.contains(mint);
        let sol = |mint: &Pubkey| {
            mint == &WRAPPED_SOL || mint == &crate::data::intent::ENCODED_NATIVE_SOL_TRANSFER
        };
        let stable_pair = stable(sell) && stable(buy);
        let base_bps = if stable_pair || (stable(sell) && sol(buy)) || (stable(buy) && sol(sell)) {
            1
        } else {
            5
        };
        let base = bps_of(net, base_bps);
        let after_base = net
            .checked_sub(base)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        let improvement = if self.benchmark == 0 {
            0
        } else {
            (after_base.saturating_sub(self.benchmark) / 2)
                .min(improvement_cap(after_base, sell, buy))
        };
        Ok(Amounts {
            gross,
            cost,
            base,
            improvement,
            payout: after_base
                .checked_sub(improvement)
                .ok_or(ProgramError::ArithmeticOverflow)?,
        })
    }
}

/// All caller-selected rates are below 10,000 bps. Splitting at the
/// denominator keeps both intermediate products within 64 bits.
#[allow(clippy::arithmetic_side_effects)]
fn bps_of(amount: u64, bps: u16) -> u64 {
    let rate = u64::from(bps);
    (amount / 10_000) * rate + ((amount % 10_000) * rate) / 10_000
}

fn improvement_cap(after_base: u64, sell: &Pubkey, buy: &Pubkey) -> u64 {
    bps_of(
        after_base,
        if STABLES.contains(sell) && STABLES.contains(buy) {
            20
        } else {
            99
        },
    )
}

#[derive(Debug, PartialEq, Eq)]
pub struct Amounts {
    pub gross: u64,
    pub cost: u64,
    pub base: u64,
    pub improvement: u64,
    pub payout: u64,
}

impl Amounts {
    /// Returned by the terminal instruction after all transfers have succeeded.
    pub fn receipt(&self, order: &Pubkey) -> [u8; 80] {
        let mut bytes = [0; 80];
        bytes[..8].copy_from_slice(RECEIPT_TAG);
        bytes[8..40].copy_from_slice(order.as_ref());
        for (dest, amount) in bytes[40..].chunks_exact_mut(8).zip([
            self.gross,
            self.cost,
            self.base,
            self.improvement,
            self.payout,
        ]) {
            dest.copy_from_slice(&amount.to_le_bytes());
        }
        bytes
    }

    /// A market receipt records the net input actually spent after returning venue change.
    pub fn market_receipt(&self, order: &Pubkey, actual_sold: u64) -> [u8; 88] {
        let mut bytes = [0; 88];
        bytes[..80].copy_from_slice(&self.receipt(order));
        bytes[..8].copy_from_slice(MARKET_RECEIPT_TAG);
        bytes[80..].copy_from_slice(&actual_sold.to_le_bytes());
        bytes
    }
    /// The payout is the entire gross output. Only the final field is the SOL fee paid.
    pub fn native_fee_receipt(
        &self,
        order: &Pubkey,
        actual_sold: u64,
        fee_lamports: u64,
    ) -> [u8; 96] {
        let mut bytes = [0; 96];
        bytes[..88].copy_from_slice(&self.market_receipt(order, actual_sold));
        bytes[..8].copy_from_slice(NATIVE_FEE_RECEIPT_TAG);
        bytes[88..].copy_from_slice(&fee_lamports.to_le_bytes());
        bytes
    }
}

/// Hex preserves the full signed nonce without sending the seed as a string.
pub fn native_source_seed(nonce: &[u8; 8]) -> [u8; 17] {
    market_seed(b'o', nonce)
}

/// Per-order seller-funded token account under the solver's token authority.
pub fn solver_input_seed(nonce: &[u8; 8]) -> [u8; 17] {
    market_seed(b'i', nonce)
}

fn market_seed(prefix: u8, nonce: &[u8; 8]) -> [u8; 17] {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut seed = [prefix; 17];
    for (pair, byte) in seed[1..].as_chunks_mut::<2>().0.iter_mut().zip(nonce) {
        pair[0] = HEX[usize::from(byte >> 4)];
        pair[1] = HEX[usize::from(byte & 0xf)];
    }
    seed
}

/// Wallet-funded, same-transaction native SOL sale source.
pub struct PrepareNative {
    pub program_id: Pubkey,
    pub wallet: Pubkey,
    pub source: Pubkey,
    pub nonce: [u8; 8],
    pub sell_amount: u64,
}

impl From<PrepareNative> for Instruction {
    fn from(ix: PrepareNative) -> Self {
        let mut data = vec![SettlementInstruction::PrepareNative.discriminator()];
        data.extend_from_slice(&ix.nonce);
        data.extend_from_slice(&ix.sell_amount.to_le_bytes());
        Self {
            program_id: ix.program_id,
            data,
            accounts: vec![
                AccountMeta::new(ix.wallet, true),
                AccountMeta::new(ix.source, false),
                AccountMeta::new_readonly(WRAPPED_SOL, false),
                AccountMeta::new_readonly(TokenProgram::SplToken.address(), false),
                AccountMeta::new_readonly(ENCODED_NATIVE_SOL_TRANSFER, false),
                AccountMeta::new_readonly(INSTRUCTIONS_SYSVAR_ID, false),
            ],
        }
    }
}

pub struct PrepareNativeInput {
    pub nonce: [u8; 8],
    pub sell_amount: u64,
}

impl PrepareNativeInput {
    pub fn parse(data: &[u8]) -> Result<Self, ProgramError> {
        let [15, rest @ ..] = data else {
            return Err(ProgramError::InvalidInstructionData);
        };
        let ([nonce, amount], []) = rest.as_chunks::<8>() else {
            return Err(ProgramError::InvalidInstructionData);
        };
        let sell_amount = u64::from_le_bytes(*amount);
        if sell_amount == 0 {
            return Err(ProgramError::InvalidInstructionData);
        }
        Ok(Self {
            nonce: *nonce,
            sell_amount,
        })
    }
}

pub const CLOSE_NATIVE_SOURCE: u8 = 1;
pub const CLOSE_SOLVER_INPUT: u8 = 2;
pub const NATIVE_FEE: u8 = 8;

/// SOL valuation of one full-sized quote, signed by the wallet and solver.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NativeFee {
    pub quote_buy_atoms: u64,
    pub quote_sol_lamports: u64,
    pub max_fee_lamports: u64,
}

impl NativeFee {
    /// Divide the exact 128-bit product by a 64-bit quote. Most swaps fit in a
    /// single native division. For larger products the high word is divided
    /// first, then its remainder is extended with the low word one bit at a time.
    #[allow(clippy::arithmetic_side_effects)]
    fn value(atoms: u64, sol: u64, quote: u64) -> Result<u128, ProgramError> {
        let quote = core::num::NonZeroU64::new(quote).ok_or(ProgramError::InvalidInstructionData)?;
        let product = u128::from(atoms) * u128::from(sol);
        let high = (product >> 64) as u64;
        let low = product as u64;
        if high == 0 {
            return Ok(u128::from(low / quote));
        }
        let mut remainder = high % quote;
        let mut quotient = 0_u64;
        for bit in (0..64).rev() {
            let next = (remainder << 1) | ((low >> bit) & 1);
            let subtract = remainder >> 63 != 0 || next >= quote.get();
            remainder = if subtract { next.wrapping_sub(quote.get()) } else { next };
            quotient = (quotient << 1) | u64::from(subtract);
        }
        Ok((u128::from(high / quote) << 64) | u128::from(quotient))
    }

    /// The proposed ceiling reserves the base fee and the full surplus cap at the quoted output.
    pub fn quoted(
        quote_buy_atoms: u64,
        quote_sol_lamports: u64,
        sell: &Pubkey,
        buy: &Pubkey,
    ) -> Result<(Self, u64), ProgramError> {
        if quote_buy_atoms == 0 || quote_sol_lamports == 0 {
            return Err(ProgramError::InvalidInstructionData);
        }
        let quoted = Terms {
            benchmark: 0,
            max_cost: 0,
        }
        .split(quote_buy_atoms, 0, sell, buy)?;
        let max_atoms = quoted
            .base
            .checked_add(improvement_cap(quoted.payout, sell, buy))
            .ok_or(ProgramError::ArithmeticOverflow)?;
        // Both quoted fees are bounded by the full quote, so their SOL values fit in u64.
        Ok((
            Self {
                quote_buy_atoms,
                quote_sol_lamports,
                max_fee_lamports: u64::try_from(Self::value(
                    max_atoms,
                    quote_sol_lamports,
                    quote_buy_atoms,
                )?)
                .map_err(|_| ProgramError::ArithmeticOverflow)?,
            },
            u64::try_from(Self::value(
                quoted.base,
                quote_sol_lamports,
                quote_buy_atoms,
            )?)
            .map_err(|_| ProgramError::ArithmeticOverflow)?,
        ))
    }

    pub fn validate(
        self,
        app_data: &[u8; 32],
        sell: &Pubkey,
        sell_amount: u64,
        buy: &Pubkey,
    ) -> Result<(), ProgramError> {
        if &app_data[..8] != NATIVE_FEE_TAG
            || app_data[8..16] != self.quote_buy_atoms.to_le_bytes()
            || app_data[16..24] != self.max_fee_lamports.to_le_bytes()
            || self.quote_buy_atoms == 0
            || self.quote_sol_lamports == 0
            || ((buy == &WRAPPED_SOL || buy == &ENCODED_NATIVE_SOL_TRANSFER)
                && self.quote_sol_lamports != self.quote_buy_atoms)
            || ((sell == &WRAPPED_SOL || sell == &ENCODED_NATIVE_SOL_TRANSFER)
                && self.quote_sol_lamports != sell_amount)
        {
            return Err(ProgramError::InvalidInstructionData);
        }
        Ok(())
    }

    /// Base and surplus components are valued in bought atoms, rounded down once in SOL.
    pub fn settle(
        self,
        gross: u64,
        sell: &Pubkey,
        buy: &Pubkey,
    ) -> Result<(Amounts, u64), ProgramError> {
        if self.quote_buy_atoms == 0 || self.quote_sol_lamports == 0 {
            return Err(ProgramError::InvalidInstructionData);
        }
        let quoted = Terms {
            benchmark: 0,
            max_cost: 0,
        }
        .split(self.quote_buy_atoms, 0, sell, buy)?;
        let mut realized = Terms {
            benchmark: quoted.payout,
            max_cost: 0,
        }
        .split(gross, 0, sell, buy)?;
        let fee_atoms = realized
            .base
            .checked_add(realized.improvement)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        let lamports = Self::value(fee_atoms, self.quote_sol_lamports, self.quote_buy_atoms)?;
        let lamports = lamports.min(u128::from(self.max_fee_lamports)) as u64;
        realized.payout = gross;
        Ok((realized, lamports))
    }
}

/// Compact, wallet-funded market placement. The full signed intent uses the
/// existing encoding and hash. Native buys route through the wrapped SOL mint.
pub const MARKET_NATIVE_BUY: u8 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PrepareMarketArgs {
    pub flags: u8,
    pub sell_amount: u64,
    pub minimum: u64,
    pub benchmark: u64,
    pub valid_to: u32,
    pub nonce: [u8; 8],
    pub stage_seed: [u8; 16],
    pub max_fee_lamports: Option<u64>,
}

impl PrepareMarketArgs {
    pub fn parse(data: &[u8]) -> Result<Self, ProgramError> {
        let (data, suffix) = data
            .split_first_chunk::<54>()
            .ok_or(ProgramError::InvalidInstructionData)?;
        let (opcode, flags, sell, minimum, benchmark, valid_to, nonce, seed) =
            arrayref::array_refs![data, 1, 1, 8, 8, 8, 4, 8, 16];
        if *opcode != [17] || flags[0] & !15 != 0 || *sell == [0; 8] || *minimum == [0; 8] {
            return Err(ProgramError::InvalidInstructionData);
        }
        let max_fee_lamports = match (flags[0] & NATIVE_FEE != 0, suffix) {
            (true, bytes) => Some(u64::from_le_bytes(
                bytes
                    .try_into()
                    .map_err(|_| ProgramError::InvalidInstructionData)?,
            )),
            (false, []) => None,
            _ => return Err(ProgramError::InvalidInstructionData),
        };
        Ok(Self {
            flags: flags[0],
            sell_amount: u64::from_le_bytes(*sell),
            minimum: u64::from_le_bytes(*minimum),
            benchmark: u64::from_le_bytes(*benchmark),
            valid_to: u32::from_le_bytes(*valid_to),
            nonce: *nonce,
            stage_seed: *seed,
            max_fee_lamports,
        })
    }

    pub fn intent(
        &self,
        wallet: &Pubkey,
        sell_source: &Pubkey,
        sell_mint: &Pubkey,
        destination: &Pubkey,
        buy_mint: &Pubkey,
    ) -> Result<crate::data::intent::OrderIntent, ProgramError> {
        use crate::data::intent::{Asset, Flags, OrderIntent, TokenAsset};
        use core::num::NonZeroU64;
        let buys_native = self.flags & MARKET_NATIVE_BUY != 0;
        if (buys_native && (buy_mint != &WRAPPED_SOL || destination != wallet))
            || (self.flags & CLOSE_NATIVE_SOURCE != 0 && sell_mint != &WRAPPED_SOL)
            || buy_mint == sell_mint
            || sell_mint == &ENCODED_NATIVE_SOL_TRANSFER
            || buy_mint == &ENCODED_NATIVE_SOL_TRANSFER
        {
            return Err(ProgramError::InvalidInstructionData);
        }
        let mut app_data = [0; 32];
        match (self.flags & NATIVE_FEE != 0, self.max_fee_lamports) {
            (true, Some(cap)) if self.benchmark > 0 => {
                app_data[..8].copy_from_slice(NATIVE_FEE_TAG);
                app_data[16..24].copy_from_slice(&cap.to_le_bytes());
            }
            (false, None) => app_data[..8].copy_from_slice(TAG),
            _ => return Err(ProgramError::InvalidInstructionData),
        }
        app_data[8..16].copy_from_slice(&self.benchmark.to_le_bytes());
        app_data[24..].copy_from_slice(&self.nonce);
        Ok(OrderIntent {
            owner: *wallet,
            sell: TokenAsset {
                token_account: *sell_source,
                mint: *sell_mint,
            },
            buy: if buys_native {
                Asset::Native(*wallet)
            } else {
                Asset::TokenProgram(TokenAsset {
                    token_account: *destination,
                    mint: *buy_mint,
                })
            },
            sell_amount: NonZeroU64::new(self.sell_amount)
                .ok_or(ProgramError::InvalidInstructionData)?,
            buy_amount: NonZeroU64::new(self.minimum)
                .ok_or(ProgramError::InvalidInstructionData)?,
            valid_to: self.valid_to,
            flags: Flags::default(),
            app_data,
        })
    }
}

pub struct PrepareMarket {
    pub program_id: Pubkey,
    pub wallet: Pubkey,
    pub solver: Pubkey,
    pub order: Pubkey,
    pub sell_source: Pubkey,
    pub solver_input: Pubkey,
    pub sell_mint: Pubkey,
    pub destination: Pubkey,
    pub buy_mint: Pubkey,
    pub stage: Pubkey,
    pub sell_program: TokenProgram,
    pub buy_program: TokenProgram,
    pub args: PrepareMarketArgs,
}

impl From<PrepareMarket> for Instruction {
    fn from(ix: PrepareMarket) -> Self {
        let a = ix.args;
        let mut data = Vec::with_capacity(62);
        data.extend_from_slice(&[
            SettlementInstruction::PrepareMarket.discriminator(),
            a.flags,
        ]);
        data.extend_from_slice(&a.sell_amount.to_le_bytes());
        data.extend_from_slice(&a.minimum.to_le_bytes());
        data.extend_from_slice(&a.benchmark.to_le_bytes());
        data.extend_from_slice(&a.valid_to.to_le_bytes());
        data.extend_from_slice(&a.nonce);
        data.extend_from_slice(&a.stage_seed);
        if let Some(cap) = a.max_fee_lamports {
            data.extend_from_slice(&cap.to_le_bytes());
        }
        Self {
            program_id: ix.program_id,
            data,
            accounts: vec![
                AccountMeta::new(ix.wallet, true),
                AccountMeta::new(ix.solver, true),
                AccountMeta::new(ix.order, false),
                AccountMeta::new(ix.sell_source, false),
                AccountMeta::new(ix.solver_input, false),
                AccountMeta::new_readonly(ix.sell_mint, false),
                AccountMeta::new_readonly(ix.destination, false),
                AccountMeta::new_readonly(ix.buy_mint, false),
                AccountMeta::new(ix.stage, false),
                AccountMeta::new_readonly(ix.sell_program.address(), false),
                AccountMeta::new_readonly(ix.buy_program.address(), false),
                AccountMeta::new_readonly(ENCODED_NATIVE_SOL_TRANSFER, false),
                AccountMeta::new_readonly(INSTRUCTIONS_SYSVAR_ID, false),
            ],
        }
    }
}

pub struct PrepareSolverInput {
    pub program_id: Pubkey,
    pub wallet: Pubkey,
    pub source: Pubkey,
    pub solver: Pubkey,
    pub mint: Pubkey,
    pub token_program: TokenProgram,
    pub nonce: [u8; 8],
}

impl From<PrepareSolverInput> for Instruction {
    fn from(ix: PrepareSolverInput) -> Self {
        let mut data = vec![SettlementInstruction::PrepareSolverInput.discriminator()];
        data.extend_from_slice(&ix.nonce);
        Self {
            program_id: ix.program_id,
            data,
            accounts: vec![
                AccountMeta::new(ix.wallet, true),
                AccountMeta::new(ix.source, false),
                AccountMeta::new_readonly(ix.solver, false),
                AccountMeta::new_readonly(ix.mint, false),
                AccountMeta::new_readonly(ix.token_program.address(), false),
                AccountMeta::new_readonly(ENCODED_NATIVE_SOL_TRANSFER, false),
                AccountMeta::new_readonly(INSTRUCTIONS_SYSVAR_ID, false),
            ],
        }
    }
}

pub struct PrepareSolverInputArgs {
    pub nonce: [u8; 8],
}

impl PrepareSolverInputArgs {
    pub fn parse(data: &[u8]) -> Result<Self, ProgramError> {
        let [16, tail @ ..] = data else {
            return Err(ProgramError::InvalidInstructionData);
        };
        let nonce = tail
            .try_into()
            .map_err(|_| ProgramError::InvalidInstructionData)?;
        Ok(Self { nonce })
    }
}

/// FinishActual wire: discriminator, paired BeginActual index, fee buffer bump,
/// winning bid's minimum user payment, and execution cost in buy-mint atoms.
/// Wallet-paid market fills append three accounts: the signing wallet, the
/// solver's input token account, and the order's signed sell account. An
/// optional flags byte identifies fresh wallet-funded accounts to close.
pub struct FinishActualInput {
    pub begin: u16,
    pub bump: u8,
    pub guaranteed: u64,
    pub cost: u64,
    pub close_flags: u8,
    pub native_fee: Option<NativeFee>,
}
impl FinishActualInput {
    pub fn parse(data: &[u8]) -> Result<Self, ProgramError> {
        let (wire, suffix) = data
            .split_first_chunk::<20>()
            .ok_or(ProgramError::InvalidInstructionData)?;
        let (close_flags, native_fee) = match suffix {
            [] => (0, None),
            [flags @ 1..=3] => (*flags, None),
            [flags @ 8..=11, rate @ ..] => {
                let ([buy, sol, cap], []) = rate.as_chunks::<8>() else {
                    return Err(ProgramError::InvalidInstructionData);
                };
                let native = NativeFee {
                    quote_buy_atoms: u64::from_le_bytes(*buy),
                    quote_sol_lamports: u64::from_le_bytes(*sol),
                    max_fee_lamports: u64::from_le_bytes(*cap),
                };
                if native.quote_buy_atoms == 0 || native.quote_sol_lamports == 0 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                (*flags, Some(native))
            }
            _ => return Err(ProgramError::InvalidInstructionData),
        };
        let [14, low, high, bump, rest @ ..] = wire else {
            return Err(ProgramError::InvalidInstructionData);
        };
        let ([guaranteed, cost], []) = rest.as_chunks::<8>() else {
            return Err(ProgramError::InvalidInstructionData);
        };
        Ok(Self {
            begin: u16::from_le_bytes([*low, *high]),
            bump: *bump,
            guaranteed: u64::from_le_bytes(*guaranteed),
            cost: u64::from_le_bytes(*cost),
            close_flags,
            native_fee,
        })
    }
}

#[cfg(test)]
mod tests {
    proptest::proptest! {
        #[test]
        fn native_fee_value_matches_wide_division(atoms: u64, sol: u64, denominator in 1..=u64::MAX) {
            let expected = (u128::from(atoms) * u128::from(sol)) / u128::from(denominator);
            proptest::prop_assert_eq!(NativeFee::value(atoms, sol, denominator).unwrap(), expected);
        }
    }

    #[test]
    fn native_fee_division_covers_extreme_prices_and_invalid_rates() {
        for n in [0, 1, 2, 1 << 63, u64::MAX - 1, u64::MAX] {
            for d in [1, 2, 3, 1 << 63, u64::MAX - 1, u64::MAX] {
                let expected = (u128::from(n) * u128::from(u64::MAX)) / u128::from(d);
                assert_eq!(NativeFee::value(n, u64::MAX, d).unwrap(), expected);
            }
            for rate in [1u16, 5, 20, 99] {
                assert_eq!(u128::from(bps_of(n, rate)), u128::from(n) * u128::from(rate) / 10_000);
            }
        }
        assert_eq!(NativeFee::value(1, 1, 0), Err(ProgramError::InvalidInstructionData));
    }

    use super::*;
    #[test]
    fn native_fee_rounds_after_adding_components_and_clamps_in_lamports() {
        let a = Pubkey::new_unique();
        let b = Pubkey::new_unique();
        let rate = NativeFee {
            quote_buy_atoms: 1_000_000,
            quote_sol_lamports: 500_000,
            max_fee_lamports: 750,
        };
        let (paid, sol) = rate.settle(1_002_001, &a, &b).unwrap();
        assert_eq!(
            (paid.gross, paid.payout, paid.base, paid.improvement, sol),
            (1_002_001, 1_002_001, 501, 1000, 750)
        );
        assert_eq!(
            NativeFee {
                max_fee_lamports: 749,
                ..rate
            }
            .settle(1_002_001, &a, &b)
            .unwrap()
            .1,
            749
        );
        assert_eq!(rate.settle(1_000_000, &a, &b).unwrap().1, 250);
        assert_eq!(
            NativeFee {
                quote_buy_atoms: 1,
                quote_sol_lamports: u64::MAX,
                max_fee_lamports: u64::MAX
            }
            .settle(u64::MAX, &a, &b)
            .unwrap()
            .1,
            u64::MAX
        );
        assert!(NativeFee {
            quote_sol_lamports: 0,
            ..rate
        }
        .settle(10, &a, &b)
        .is_err());
        assert_eq!(
            NativeFee {
                max_fee_lamports: 0,
                ..rate
            }
            .settle(1, &a, &b)
            .unwrap()
            .1,
            0
        );
    }

    #[test]
    fn market_seeds_encode_every_nonce_byte_and_distinguish_the_accounts() {
        let nonce = [0, 1, 15, 16, 127, 128, 254, 255];
        assert_eq!(&native_source_seed(&nonce), b"o00010f107f80feff");
        assert_eq!(&solver_input_seed(&nonce), b"i00010f107f80feff");
    }

    #[test]
    fn landed_raydium_trade_reconciles_all_atoms() {
        let terms = Terms {
            benchmark: 2_700_724,
            max_cost: 418,
        };
        let amounts = terms
            .split(2_703_187, 418, &WRAPPED_SOL, &STABLES[0])
            .unwrap();
        assert_eq!(
            amounts,
            Amounts {
                gross: 2_703_187,
                cost: 418,
                base: 270,
                improvement: 887,
                payout: 2_701_612
            }
        );
        assert_eq!(
            terms.split(2_703_187, 419, &WRAPPED_SOL, &STABLES[0]),
            Err(ProgramError::InvalidInstructionData)
        );
    }
    #[test]
    fn capped_and_ineligible_and_below_quote() {
        let split = |ref_out, mint: &Pubkey| {
            Terms {
                benchmark: ref_out,
                max_cost: 0,
            }
            .split(1_000_000, 0, &STABLES[0], mint)
            .unwrap()
        };
        assert_eq!(split(1, &STABLES[1]).improvement, 1_999);
        assert_eq!(split(1, &WRAPPED_SOL).improvement, 9_899);
        assert_eq!(split(0, &WRAPPED_SOL).improvement, 0);
        assert_eq!(split(1_100_000, &WRAPPED_SOL).payout, 999_900);
        assert_eq!(split(0, &Pubkey::new_unique()).base, 500);
    }
}
