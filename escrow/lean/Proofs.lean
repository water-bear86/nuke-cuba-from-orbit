import Rules
import Policy

/-! Relate the fixed-width decisions used in Escrow.lean to the shared natural-number
model. The timestamp arguments below are already ordered by clockKey. -/
set_option autoImplicit false
namespace Duel
open Pennant

theorem grid_iff (s : UInt64) : onGrid s = true ↔ Valid s.toNat := by
  simp only [onGrid, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq, ge_iff_le,
    UInt64.le_iff_toNat_le, ← UInt64.toNat_inj, UInt64.toNat_mod, Valid]
  simp [and_assoc]

theorem combined_exact (s : UInt64) (h : onGrid s = true) :
    (combined s).toNat = pot s.toNat := by
  have hi := ((grid_iff s).mp h).2.1
  rw [combined, UInt64.toNat_mul, Nat.mod_eq_of_lt]
  · rfl
  · change s.toNat * 2 < 2 ^ 64
    omega

theorem cut_exact (s : UInt64) (h : onGrid s = true) :
    (cut s).toNat = fee s.toNat := by
  have bound := split_bounds ((grid_iff s).mp h)
  have sum := exact_split ((grid_iff s).mp h)
  rw [cut, UInt64.toNat_mul, UInt64.toNat_div, combined_exact s h, Nat.mod_eq_of_lt]
  · rfl
  · change fee s.toNat < 2 ^ 64
    omega

theorem winnings_exact (s : UInt64) (h : onGrid s = true) :
    (winnings s).toNat = prize s.toNat := by
  have split := exact_split ((grid_iff s).mp h)
  rw [winnings, UInt64.toNat_sub_of_le, cut_exact s h, combined_exact s h]
  · rfl
  · rw [UInt64.le_iff_toNat_le, cut_exact s h, combined_exact s h]
    omega

/-- No rounding or wrapping on any accepted entry. -/
theorem amounts (s : UInt64) (h : onGrid s = true) :
    (cut s).toNat * 100 = (combined s).toNat * 3 ∧
    (winnings s).toNat * 100 = (combined s).toNat * 97 ∧
    (winnings s).toNat + (cut s).toNat = (combined s).toNat := by
  rw [cut_exact s h, winnings_exact s h, combined_exact s h]
  exact exact_split ((grid_iff s).mp h)

theorem funding (a b : Bool) (now deadline : UInt64) :
    (canFund a b && inWindow now deadline) = true ↔
    a = true ∧ b = true ∧ Window now.toNat deadline.toNat := by
  simp only [canFund, inWindow, Bool.and_eq_true, decide_eq_true_eq, ge_iff_le]
  by_cases h : now ≤ deadline
  · simp only [h, true_and, UInt64.le_iff_toNat_le, UInt64.toNat_sub_of_le _ _ h]
    simp [Window, and_assoc]
  · have before := mt UInt64.le_iff_toNat_le.mpr h
    simp [Window, h]
    omega

/-- A referee alone cannot pay out. Refunds become available at the exact second
that both player claim instructions cease to be valid. -/
theorem exits (op : UInt8) (now deadline : UInt64) (judge winner : Bool) :
    (onTime op now deadline && (op == 3 || canClaim judge winner)) = true ↔
    Authorized now.toNat deadline.toNat op.toNat (judge && winner) := by
  by_cases h : op = 3
  · simp [onTime, h, Authorized, UInt64.le_iff_toNat_le]
  · have ne : op.toNat ≠ 3 := fun e => h (UInt8.toNat_inj.mp e)
    simp only [onTime, canClaim, beq_iff_eq, h, ite_false, Bool.and_eq_true,
      Bool.or_eq_true, decide_eq_true_eq, UInt64.lt_iff_toNat_lt, Authorized, ne,
      ← UInt8.toNat_inj]
    simp [and_assoc]

theorem biased (x : UInt64) :
    (clockKey x).toNat = (x.toInt64.toInt + 2^63).toNat := by
  have eq : clockKey x = x + 0x8000000000000000 := by
    unfold clockKey
    bv_decide
  rw [eq, UInt64.toNat_add]
  rw [← Int64.toInt_toBitVec, UInt64.toBitVec_toInt64, BitVec.toInt, UInt64.toNat_toBitVec]
  have hi : (0x8000000000000000 : UInt64).toNat = 2^63 := by decide
  rw [hi]
  have := x.toNat_lt
  split <;> omega

theorem signed_order (x y : UInt64) :
    clockKey x < clockKey y ↔ x.toInt64.toInt < y.toInt64.toInt := by
  rw [UInt64.lt_iff_toNat_lt, biased, biased]
  have hx := Int64.le_toInt x.toInt64
  have hy := Int64.le_toInt y.toInt64
  omega

end Duel
