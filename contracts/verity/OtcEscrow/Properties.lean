import Verity.Core.Uint256

/-!
Arithmetic used by Swapboard v1's ERC-20 deposit check and by the desk's
exact-transfer policy. The arguments are raw token units. Reading truthful
balances, a nondecreasing escrow balance during deposit, and tokens debiting
and crediting the requested amounts on delivery are external assumptions.
These proofs do not establish token behavior or bytecode equivalence.
-/
namespace Ophis.OtcEscrow

open Verity.Core

/-- The measured increase accepted by createOrder is the full requested amount. -/
theorem deposit_exact (prior posted amount : Uint256)
    (monotone : prior.val ≤ posted.val)
    (accepted : (posted - prior).val = amount.val) :
    posted.val = prior.val + amount.val := by
  have delta := Uint256.sub_eq_of_le (a := posted) (b := prior) monotone
  change (posted - prior).val = posted.val - prior.val at delta
  omega

/-- Paying or refunding that amount leaves all previously escrowed units intact. -/
theorem release_restores_prior (prior posted amount : Uint256)
    (monotone : prior.val ≤ posted.val)
    (accepted : (posted - prior).val = amount.val) :
    (posted - amount).val = prior.val := by
  have credit := deposit_exact prior posted amount monotone accepted
  have funded : amount.val ≤ posted.val := by omega
  have debit := Uint256.sub_eq_of_le (a := posted) (b := amount) funded
  change (posted - amount).val = posted.val - amount.val at debit
  omega

/-- An exact ERC-20 transfer conserves the raw balance of two distinct accounts. -/
theorem transfer_conserves (sender recipient amount : Uint256)
    (funded : amount.val ≤ sender.val)
    (fits : recipient.val + amount.val < Uint256.modulus) :
    (sender - amount).val + (recipient + amount).val = sender.val + recipient.val := by
  have debit := Uint256.sub_eq_of_le (a := sender) (b := amount) funded
  have credit := Uint256.add_eq_of_lt (a := recipient) (b := amount) fits
  change (sender - amount).val = sender.val - amount.val at debit
  change (recipient + amount).val = recipient.val + amount.val at credit
  omega

#print axioms deposit_exact
#print axioms release_restores_prior
#print axioms transfer_conserves

end Ophis.OtcEscrow
