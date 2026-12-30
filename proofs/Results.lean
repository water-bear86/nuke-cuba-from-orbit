import Rules
/- Scored histories, oldest inning first. Only a final forfeit can omit a seat.
   Deadline validation is a separate predicate. -/
set_option autoImplicit false
namespace Pennant.History
abbrev Pair := Option Nat × Option Nat

def tied (p : Pair) : Bool :=
  match p with
  | (some a, some b) => a == b
  | _ => false

def finalSeat (p : Pair) : Option Nat :=
  match p with
  | (some a, some b) => if a > b then some 0 else if b > a then some 1 else none
  | (some _, none) => some 0
  | (none, some _) => some 1
  | _ => none

def decideGame : List Pair → Option Nat
  | [] => none
  | [p] => finalSeat p
  | p :: q :: rest => if tied p then decideGame (q :: rest) else none

theorem overtime (p q : Pair) (rest : List Pair) (seat : Nat) :
    decideGame (p :: q :: rest) = some seat ↔
      tied p = true ∧ decideGame (q :: rest) = some seat := by
  cases h : tied p <;> simp [decideGame, h]

theorem fullHistory (previous : List Pair) (last : Pair) (seat : Nat) :
    decideGame (previous ++ [last]) = some seat ↔
      previous.all tied = true ∧ finalSeat last = some seat := by
  induction previous with
  | nil => simp [decideGame]
  | cons p ps ih =>
    cases ps with
    | nil => cases h : tied p <;> simp [decideGame, h]
    | cons q qs =>
      simp only [List.cons_append, overtime, List.all_cons, Bool.and_eq_true, and_assoc] at ih ⊢
      exact and_congr_right (fun _ => ih)

theorem unique (games : List Pair) (i j : Nat)
    (hi : decideGame games = some i) (hj : decideGame games = some j) : i = j :=
  Option.some.inj (hi.symm.trans hj)

theorem noTiedFinish (n : Nat) : finalSeat (some n, some n) = none := by
  simp [finalSeat]

theorem noDoubleForfeit : finalSeat (none, none) = none := rfl

theorem sameMargin (a b previous : Nat) :
    finalSeat (some (previous + a), some (previous + b)) = finalSeat (some a, some b) := by
  simp [finalSeat]

end Pennant.History

open Pennant.History

private def cell : Option Nat → String
  | some n => toString n
  | none => "-"

private def exampleRow (h : List Pair) : IO Unit := do
  let cells := h.map fun p => cell p.1 ++ ":" ++ cell p.2
  let answer := (decideGame h).getD 2
  IO.println (String.intercalate "|" cells ++ "," ++ toString answer)

def main : IO Unit := do
  IO.println "history,expected"
  exampleRow []
  let feet : List (Option Nat) := [none, some 0, some 475]
  let pairs := feet.flatMap fun a => feet.map fun b => (a, b)
  for x in pairs do
    exampleRow [x]
    for y in pairs do
      exampleRow [x, y]
      for z in pairs do
        exampleRow [x, y, z]
  exampleRow (List.replicate 22 (some 0, some 0) ++ [(some 0, some 475)])
