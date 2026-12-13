import Verity.Core.Uint256

/- Arithmetic model of the six-decimal quote guard in tenet.service.ts.
   This checks the uint64 round trip, without modeling TypeScript, RPC or OFT execution.
   Run lake env lean on this file from the Verity revision pinned in ../README.md. -/
namespace Ophis.Tenet

open Verity.Core

def accepted (amount low high sent received : Uint256) : Prop :=
  0 < amount.val ∧ amount.val < 2 ^ 64 ∧ low.val ≤ amount.val ∧ amount.val ≤ high.val ∧
  sent.val = amount.val ∧ received.val = amount.val

theorem exact_message (amount low high sent received : Uint256)
    (h : accepted amount low high sent received) :
    (UInt64.ofNat sent.val).toNat = received.val ∧ received.val ≠ 0 := by
  obtain ⟨positive, fits, _, _, debit, credit⟩ := h
  rw [debit, credit]
  exact ⟨Nat.mod_eq_of_lt fits, Nat.ne_of_gt positive⟩

theorem no_truncation (amount low high sent received : Uint256)
    (large : 2 ^ 64 ≤ amount.val) : ¬ accepted amount low high sent received :=
  fun h => Nat.not_lt_of_ge large h.2.1

#print axioms exact_message
#print axioms no_truncation

end Ophis.Tenet
