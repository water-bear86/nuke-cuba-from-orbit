/-! Fixed-width policy functions used by the sBPF entrypoint and by Proofs.lean.
Balances are lamports. Time arguments are order-preserving, biased i64 seconds. -/
set_option autoImplicit false
namespace Duel

@[inline] def onGrid (stake : UInt64) : Bool :=
  stake >= 10000000 && stake <= 5000000000 && stake % 100000 == 0

@[inline] def combined (stake : UInt64) : UInt64 := stake * 2
@[inline] def cut (stake : UInt64) : UInt64 := (combined stake / 100) * 3
@[inline] def winnings (stake : UInt64) : UInt64 := combined stake - cut stake

/-- Flipping the high bit orders signed i64 timestamps by unsigned comparison. -/
@[inline] def clockKey (seconds : UInt64) : UInt64 := seconds ^^^ 0x8000000000000000

@[inline] def inWindow (now deadline : UInt64) : Bool :=
  now <= deadline && deadline - now >= 85800 && deadline - now <= 87000

@[inline] def canFund (hostSigned guestSigned : Bool) : Bool := hostSigned && guestSigned

@[inline] def onTime (op : UInt8) (now deadline : UInt64) : Bool :=
  if op == 3 then now >= deadline else (op == 1 || op == 2) && now < deadline

@[inline] def canClaim (refereeSigned winnerSigned : Bool) : Bool :=
  refereeSigned && winnerSigned

end Duel
