import Rules
/-!
Proof of Bunt for one seat of a verified duel. Only the move and its timestamp
come from a swing. Reconstruct the pitch from the round seed and pitch index.
An incomplete turn contributes no shots, even when its prefix contains a hit.
-/
set_option autoImplicit false

namespace Pennant.Bunt

/-- Projection of a validated swing. A take and other moves are both `none`. -/
abbrev Shot := Option Nat

structure Turn where
  seed : UInt32
  shots : List Shot

structure Hit where
  round : Nat
  pitch : Nat
  feet : Nat
  deriving DecidableEq, Repr

private def draw (state : UInt32) : UInt32 := state * 1664525 + 1013904223

/-- Same third LCG draw as Pitch::duel. The first two set origin and curve. -/
def duration (seed : UInt32) (i : Nat) : Float :=
  let start := seed + (i.toUInt32 + 1) * 0x9e3779b1
  let roll := (draw (draw (draw start))).toFloat / 4294967296.0
  1.52 - 0.084 * i.toUInt32.toFloat + roll * 0.23

def window (i : Nat) : Float := if i = 4 then 0.235 else 0.192

def delta (seed : UInt32) (i ms : Nat) : Float :=
  ms.toUInt32.toFloat / 1000.0 - duration seed i

def deviation (d : Float) (i : Nat) : Float := min (d.abs / window i) 1.0

def caught (i : Nat) (d : Float) : Bool :=
  let error := deviation d i
  let spread := 0.08 + 0.105 * error
  let x := if d ≤ 0.0 then 0.5 - spread else 0.5 + spread
  let y := 0.745 - 0.16 * error
  let hang := 0.74 + error * 0.18
  let index := i.toUInt32.toFloat
  let reach := (hang - 0.23) * (0.082 + min (index * 0.0015) 0.023) + 0.014
  let shift := Float.sin (index * 1.29) * 0.062
  let fielders : List (Float × Float) :=
    [(0.18 + shift, 0.447), (0.5 + shift, 0.39), (0.82 + shift, 0.447),
     (0.317, 0.584), (0.678, 0.584), (0.207, 0.66), (0.792, 0.66)]
  fielders.any fun (fx, fy) =>
    let dx := (fx - x) * 1.35
    let dy := fy - y
    decide (Float.sqrt (dx * dx + dy * dy) ≤ reach)

def feet (i : Nat) (d : Float) : Nat :=
  (24.0 + deviation d i * 48.0).round.toUInt32.toNat

/-- The verifier has already validated move tags. A shot only carries a
    timestamp when the move was a bunt. Round and pitch are zero-based here. -/
def witness (seed : UInt32) (n : Nat) (shot : Shot × Nat) : Option Hit :=
  match shot with
  | (none, _) => none
  | (some ms, i) =>
    let d := delta seed i ms
    if ms ≤ 2000 ∧ d.abs ≤ window i ∧ caught i d = false then
      some ⟨n + 1, i + 1, feet i d⟩
    else none

def turnHits (turn : Turn) (n : Nat) : List Hit :=
  if turn.shots.length = pitches n then turn.shots.zipIdx.filterMap (witness turn.seed n)
  else []

def hits (turns : List Turn) : List Hit :=
  turns.zipIdx.flatMap fun (turn, n) => turnHits turn n

/-- In particular, a paid forfeit cannot contribute a hit from a partial turn. -/
theorem incomplete (turn : Turn) (n : Nat) (h : turn.shots.length ≠ pitches n) :
    turnHits turn n = [] := by simp [turnHits, h]

theorem pitchBound (turn : Turn) (n : Nat) :
    (turnHits turn n).length ≤ pitches n := by
  unfold turnHits
  split
  · rename_i h
    exact Nat.le_trans (List.length_filterMap_le _ _) (by simp [h])
  · simp

/-- Each reported hit corresponds to a complete turn, a recorded bunt
    in the timing window, and a ball outside every fielder's reach. -/
theorem hit_iff (turns : List Turn) (h : Hit) :
    h ∈ hits turns ↔
    ∃ turn n i ms, turns[n]? = some turn ∧ turn.shots.length = pitches n ∧
      turn.shots[i]? = some (some ms) ∧ ms ≤ 2000 ∧
      (delta turn.seed i ms).abs ≤ window i ∧ caught i (delta turn.seed i ms) = false ∧
      h = ⟨n + 1, i + 1, feet i (delta turn.seed i ms)⟩ := by
  unfold hits
  rw [List.mem_flatMap]
  constructor
  · rintro ⟨⟨turn, n⟩, posted, member⟩
    change h ∈ turnHits turn n at member
    unfold turnHits at member
    split at member
    · rename_i full
      obtain ⟨⟨_ | ms, i⟩, atPitch, contact⟩ := List.mem_filterMap.mp member
      · contradiction
      simp only [witness] at contact
      split at contact
      · rename_i valid
        exact ⟨turn, n, i, ms, List.mem_zipIdx_iff_getElem?.mp posted, full,
          List.mem_zipIdx_iff_getElem?.mp atPitch, valid.1, valid.2.1, valid.2.2,
          (Option.some.inj contact).symm⟩
      · contradiction
    · contradiction
  · rintro ⟨turn, n, i, ms, posted, full, atPitch, legal, timing, safe, rfl⟩
    refine ⟨(turn, n), List.mem_zipIdx_iff_getElem?.mpr posted, ?_⟩
    simp only [turnHits, full, if_true]
    exact List.mem_filterMap.mpr ⟨(some ms, i), List.mem_zipIdx_iff_getElem?.mpr atPitch,
      by simp [witness, legal, timing, safe]⟩

/-- The first hit in any complete turn skips exactly the preceding failed shots. -/
theorem earliestPitch (turn : Turn) (n : Nat) (full : turn.shots.length = pitches n) (h : Hit) :
    (turnHits turn n).head? = some h ↔
    ∃ before shot after, turn.shots.zipIdx = before ++ shot :: after ∧
      witness turn.seed n shot = some h ∧ ∀ s ∈ before, witness turn.seed n s = none := by
  simp only [turnHits, full, if_true, List.head?_filterMap]
  exact List.findSome?_eq_some_iff

/-- Overtime cannot replace an earlier bunt. -/
theorem earliestRound (turns : List Turn) (h : Hit) :
    (hits turns).head? = some h ↔
      ∃ before t after, turns.zipIdx = before ++ t :: after ∧
        (turnHits t.1 t.2).head? = some h ∧
        ∀ s ∈ before, (turnHits s.1 s.2).head? = none := by
  rw [hits, List.head?_flatMap]
  exact List.findSome?_eq_some_iff

theorem countExact (turns : List Turn) :
    (hits turns).length = (turns.zipIdx.map fun (t, n) =>
      if t.shots.length = pitches n then
        t.shots.zipIdx.countP fun shot => (witness t.seed n shot).isSome
      else 0).sum := by
  simp [hits, List.length_flatMap, turnHits, apply_ite List.length, List.length_filterMap_eq_countP]

end Pennant.Bunt

open Pennant.Bunt

def main : IO Unit := do
  -- Host's projected inputs in examples/walkoff.json, plus negative controls.
  let opener : Turn := ⟨321594667, List.replicate 6 none⟩
  unless hits [opener, ⟨3832624029, [some 1565]⟩] = [⟨2, 1, 24⟩] do
    throw (IO.userError "Missing walk-off bunt")
  unless caught 0 (delta 42 0 1782) && (hits [opener, ⟨42, [some 1782]⟩,
      ⟨42, [some 0]⟩, ⟨42, [none]⟩]).isEmpty && (hits [⟨42, [some 1642]⟩]).isEmpty do
    throw (IO.userError "Counted a catch, miss, take or partial turn")
  IO.println "seed,pitch,ms,expected"
  for seed in ([0, 42, 2147483648, 4294967295] : List UInt32) do
    for i in [:6] do
      let center := (duration seed i * 1000.0).round.toUInt32.toNat
      let edge := if i = 4 then 235 else 192
      for ms in [0, center - edge - 1, center - edge, center - 120, center - 70, center,
                 center + 70, center + 120, center + edge, center + edge + 1, 2000] do
        let expected := ((witness seed 0 (some ms, i)).map Hit.feet).getD 0
        IO.println s!"{seed},{i + 1},{ms},{expected}"
