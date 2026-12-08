import Verity.Core.Uint256

/-!
Amount arithmetic of the Paxos PATH bridge in the swap app
(`modules/paxosPath/paxosPath.service.ts`). PATH counts every asset in
6-decimal units. A token with more decimals is burned in its own smallest
units, which must be a whole number of PATH units. The burn argument is a
uint256 and PATH amounts are uint128 on chain.

This is a numeric specification of the app's own conversions. It does not
model the PATH messenger, the Paxos API, the fee Paxos charges or any token,
and it does not prove that the TypeScript matches these definitions: the
unit tests in `paxosPath.test.ts` check that.

Check it from a checkout of the framework pinned in `../README.md`:

    lake build Verity.Core.Uint256
    lake env lean /absolute/path/to/ophis/contracts/verity/PaxosPath/Properties.lean

Each theorem's axioms are printed. No `sorry`, `admit` or custom axiom is permitted.
-/
namespace Ophis.PaxosPath

open Verity.Core

/-- Token smallest units in one PATH unit: 1 for USDG, 10^12 for PAXG. -/
def scale (decimals : Nat) : Nat := 10 ^ (decimals - 6)

/-- `toPaxosPathAmount`: refused when the amount is zero, or finer than one PATH unit. -/
def toPath (tokenAmount decimals : Nat) : Option Nat :=
  if 0 < tokenAmount ∧ tokenAmount % scale decimals = 0 then some (tokenAmount / scale decimals) else none

/-- `paxosPathTokenAmount`: the burn argument, and the amount shown to the user. -/
def toToken (amount decimals : Nat) : Nat := amount * scale decimals

theorem scale_pos (decimals : Nat) : 0 < scale decimals :=
  Nat.pow_pos (by decide)

/-- The burn sends exactly the amount the user entered: nothing is rounded away. -/
theorem burn_is_exact (tokenAmount decimals amount : Nat)
    (h : toPath tokenAmount decimals = some amount) :
    toToken amount decimals = tokenAmount := by
  unfold toPath at h
  split at h
  · rename_i hz
    have ha : tokenAmount / scale decimals = amount := Option.some.inj h
    subst ha
    exact Nat.div_mul_cancel (Nat.dvd_of_mod_eq_zero hz.2)
  · cases h

/-- A zero amount is never bridged. -/
theorem zero_is_refused (decimals : Nat) : toPath 0 decimals = none := by
  simp [toPath]

/-- An accepted amount is a positive number of PATH units. -/
theorem accepted_is_positive (tokenAmount decimals amount : Nat)
    (h : toPath tokenAmount decimals = some amount) : 0 < amount := by
  unfold toPath at h
  split at h
  · rename_i hz
    have ha : tokenAmount / scale decimals = amount := Option.some.inj h
    subst ha
    exact Nat.div_pos (Nat.le_of_dvd hz.1 (Nat.dvd_of_mod_eq_zero hz.2)) (scale_pos decimals)
  · cases h

/-- A positive PATH amount always converts to a burnable token amount, and back to itself. -/
theorem toPath_toToken (amount decimals : Nat) (h : 0 < amount) :
    toPath (toToken amount decimals) decimals = some amount := by
  have hpos : 0 < amount * scale decimals := Nat.mul_pos h (scale_pos decimals)
  simp [toPath, toToken, hpos, Nat.mul_mod_left, Nat.mul_div_cancel _ (scale_pos decimals)]

/-- A fee below the amount leaves a positive net amount, and net plus fee is the burned amount. -/
theorem net_is_positive_and_conserved (amount fee : Nat) (h : fee < amount) :
    0 < amount - fee ∧ (amount - fee) + fee = amount := by
  omega

/-- The same in token units: the amount shown as received plus the fee is the amount burned. -/
theorem net_token_conserved (amount fee decimals : Nat) (h : fee ≤ amount) :
    toToken (amount - fee) decimals + toToken fee decimals = toToken amount decimals := by
  unfold toToken
  rw [← Nat.add_mul, Nat.sub_add_cancel h]

set_option maxRecDepth 4096 in
set_option exponentiation.threshold 1024 in
/-- A uint128 PATH amount of an 18-decimal token fits the uint256 burn argument. -/
theorem burn_fits_uint256 (amount : Nat) (h : amount < 2 ^ 128) :
    toToken amount 18 < UINT256_MODULUS := by
  have hm : amount * 10 ^ 12 < 2 ^ 128 * 10 ^ 12 := Nat.mul_lt_mul_of_pos_right h (by decide)
  have hb : 2 ^ 128 * 10 ^ 12 < UINT256_MODULUS := by decide
  exact Nat.lt_trans hm hb

set_option maxRecDepth 4096 in
set_option exponentiation.threshold 1024 in
/-- In EVM arithmetic the burn argument is a whole number of PATH units: divided by
    10^12 it gives the reviewed amount, with no remainder. -/
theorem burn_argument_in_evm_arithmetic (amount : Nat) (h : amount < 2 ^ 128) :
    (Uint256.ofNat (toToken amount 18) / Uint256.ofNat (10 ^ 12)).val = amount ∧
    (Uint256.ofNat (toToken amount 18) % Uint256.ofNat (10 ^ 12)).val = 0 := by
  have hfit : amount * 10 ^ 12 < Uint256.modulus := burn_fits_uint256 amount h
  have hamount : amount < Uint256.modulus := Nat.lt_trans h (by decide)
  have hscale : (10 : Nat) ^ 12 < Uint256.modulus := by decide
  have ht : (Uint256.ofNat (toToken amount 18)).val = amount * 10 ^ 12 := Nat.mod_eq_of_lt hfit
  have hs : (Uint256.ofNat (10 ^ 12)).val = 10 ^ 12 := Nat.mod_eq_of_lt hscale
  have hnz : (10 : Nat) ^ 12 ≠ 0 := by decide
  constructor
  · show (Uint256.div _ _).val = amount
    simp only [Uint256.div, hs, ht, hnz, if_false, Uint256.val_ofNat]
    rw [Nat.mul_div_cancel _ (by decide : 0 < 10 ^ 12)]
    exact Nat.mod_eq_of_lt hamount
  · show (Uint256.mod _ _).val = 0
    simp only [Uint256.mod, hs, ht, hnz, if_false, Uint256.val_ofNat]
    rw [Nat.mul_mod_left]
    exact Nat.zero_mod _

#print axioms burn_is_exact
#print axioms zero_is_refused
#print axioms accepted_is_positive
#print axioms toPath_toToken
#print axioms net_is_positive_and_conserved
#print axioms net_token_conserved
#print axioms burn_fits_uint256
#print axioms burn_argument_in_evm_arithmetic

end Ophis.PaxosPath
