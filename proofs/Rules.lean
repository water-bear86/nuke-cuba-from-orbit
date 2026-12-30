import Std

/-!
Executable model of solo baseball, ranked matches and escrow. Amounts are in lamports. Escrow times
are Unix seconds. Queue and reply deadlines use milliseconds.
-/
set_option autoImplicit false

namespace Pennant

abbrev Valid (stake : Nat) : Prop :=
  10000000 ≤ stake ∧ stake ≤ 5000000000 ∧ stake % 100000 = 0

def pot (stake : Nat) : Nat := stake * 2
def fee (stake : Nat) : Nat := (pot stake / 100) * 3
def prize (stake : Nat) : Nat := pot stake - fee stake

/-- The 49,901 possible entries have a unique zero-based index. -/
theorem valid_grid (s : Nat) :
    Valid s ↔ ∃ i : Nat, i ≤ 49900 ∧ s = 10000000 + 100000 * i := by
  constructor
  · intro h
    have step := h.2.2
    have div := Nat.mod_add_div s 100000
    refine ⟨s / 100000 - 100, ?_⟩
    unfold Valid at h
    omega
  · rintro ⟨i, upper, eq⟩
    unfold Valid
    omega

theorem exact_split {s : Nat} (h : Valid s) :
    fee s * 100 = pot s * 3 ∧ prize s * 100 = pot s * 97 ∧
    prize s + fee s = pot s := by
  have step := h.2.2
  have div := Nat.mod_add_div s 100000
  unfold prize fee pot
  omega

theorem split_bounds {s : Nat} (h : Valid s) :
    0 < fee s ∧ s < prize s ∧ prize s < pot s ∧ pot s < 2 ^ 64 := by
  obtain ⟨hf, hp, _⟩ := exact_split h
  have lo := h.1
  have hi := h.2.1
  unfold pot at *
  omega

def required (stake reserve claimFee entryFee : Nat) : Nat :=
  stake + (claimFee + entryFee) + reserve

theorem index_unique {i j : Nat}
    (same : 10000000 + 100000 * i = 10000000 + 100000 * j) : i = j := by
  omega

theorem funded_reserve {s reserve claim entry balance : Nat}
    (h : balance ≥ required s reserve claim entry) :
    balance - s - entry - claim ≥ reserve ∧ balance ≥ required s reserve claim 0 := by
  unfold required at *
  omega

theorem host_cost (s reserve claim entry : Nat) :
    required s reserve claim entry = required s reserve claim 0 + entry := by
  unfold required
  omega

/- The deposit instruction allows a ten-minute tolerance around one day. -/
abbrev Window (now expiry : Nat) : Prop := 85800 ≤ expiry - now ∧ expiry - now ≤ 87000

theorem funding_window (now expiry : Nat) :
    Window now expiry ↔ now + 85800 ≤ expiry ∧ expiry ≤ now + 87000 := by
  unfold Window
  omega

theorem one_day_allowed (now : Nat) : Window now (now + 86400) := by
  unfold Window
  omega

structure Credits where
  host : Nat
  guest : Nat
  house : Nat
  deriving Repr, DecidableEq

def Credits.total (c : Credits) : Nat := c.host + c.guest + c.house

/-- The host receives any unsolicited lamports in addition to its normal credit. -/
def refund (s extra : Nat) : Credits := ⟨s + extra, s, 0⟩

def award (s extra : Nat) (hostWins : Bool) : Credits :=
  if hostWins then ⟨prize s + extra, 0, fee s⟩ else ⟨extra, prize s, fee s⟩

theorem full_refund (s extra : Nat) :
    (refund s extra).host = s + extra ∧ (refund s extra).guest = s ∧
    (refund s extra).house = 0 ∧ (refund s extra).total = pot s + extra := by
  simp [refund, Credits.total, pot]
  omega

theorem award_conserves {s : Nat} (h : Valid s) (extra : Nat) (winner : Bool) :
    (award s extra winner).total = pot s + extra := by
  have combined := (exact_split h).2.2
  cases winner <;> simp [Credits.total, award] <;> omega

/-- Operations 1 and 2 award the host or guest, respectively. Operation 3 refunds.
    The signature flag means both the referee and the winning player signed. -/
abbrev Authorized (now expiry op : Nat) (signed : Bool) : Prop :=
  ((op = 1 ∨ op = 2) ∧ now < expiry ∧ signed = true) ∨ (op = 3 ∧ expiry ≤ now)

theorem refund_at_boundary (expiry op : Nat) (signed : Bool) :
    Authorized expiry expiry op signed ↔ op = 3 := by
  simp [Authorized]

theorem no_overlapping_exits {now expiry op : Nat} {signed : Bool}
    (claim : Authorized now expiry op signed) (isPrize : op ≠ 3) :
    signed = true ∧ now < expiry ∧ ¬ Authorized now expiry 3 false := by
  rcases claim with ⟨_, before, signatures⟩ | ⟨op3, _⟩
  · exact ⟨signatures, before, by simp [Authorized, Nat.not_le_of_lt before]⟩
  · exact (isPrize op3).elim

inductive Escrow where
  | funded (stake balance expiry : Nat)
  | closed
  deriving DecidableEq, Repr

/-- A successful exit consumes the funded record. Account ownership, identity
    and the validity of signatures are inputs to this transition. -/
def release (now op : Nat) (signed : Bool) : Escrow → Option (Credits × Escrow)
  | .closed => none
  | .funded s balance expiry =>
    if Valid s ∧ pot s ≤ balance ∧ Authorized now expiry op signed then
      let extra := balance - pot s
      let credits := if op = 3 then refund s extra else award s extra (op == 1)
      some (credits, .closed)
    else none

theorem release_sound {s balance expiry now op : Nat} {signed : Bool}
    {c : Credits} {next : Escrow}
    (h : release now op signed (.funded s balance expiry) = some (c, next)) :
    c.total = balance ∧ next = .closed ∧ Authorized now expiry op signed := by
  simp only [release] at h
  split at h
  · rename_i ok
    obtain ⟨valid, enough, auth⟩ := ok
    cases h
    refine ⟨?_, rfl, auth⟩
    split
    · rw [(full_refund _ _).2.2.2]
      omega
    · rw [award_conserves valid]
      omega
  · contradiction

theorem no_second_exit {state next : Escrow} {c : Credits}
    {now op : Nat} {signed : Bool} (h : release now op signed state = some (c, next))
    (later command : Nat) (signatures : Bool) : release later command signatures next = none := by
  cases state with
  | closed => simp [release] at h
  | funded s balance expiry =>
    rw [(release_sound h).2.1]
    rfl

theorem refund_available {s balance expiry now : Nat} (h : Valid s)
    (enough : pot s ≤ balance) (expired : expiry ≤ now) :
    release now 3 false (.funded s balance expiry) =
      some (refund s (balance - pot s), .closed) := by
  simp [release, h, enough, Authorized, expired]

/- Public matchmaking. Each integer in Player represents an identity under
   equality. Usernames have already been normalized by the server. -/
structure Player where
  session : Nat
  wallet : Nat
  name : Nat
  deriving DecidableEq, Repr

structure Offer where
  host : Player
  stake : Nat
  expires : Nat
  queued : Bool
  openSeat : Bool
  direct : Bool
  bid : Bool
  deriving DecidableEq, Repr

abbrev TermsMatch (host guest now expires : Nat) : Prop :=
  Valid host ∧ host = guest ∧ now < expires

abbrev Compatible (r : Offer) (guest : Player) (stake now : Nat) : Prop :=
  TermsMatch r.stake stake now r.expires ∧
  r.queued = true ∧ r.openSeat = true ∧ r.direct = false ∧ r.bid = false ∧
  r.host.session ≠ guest.session ∧ r.host.wallet ≠ guest.wallet ∧ r.host.name ≠ guest.name

/-- Inputs are ordered by expiry, oldest first. At most three candidates
    receive a fresh balance check in one queue update. -/
def candidates (offers : List Offer) (guest : Player) (stake now : Nat) : List Offer :=
  (offers.filter fun r => decide (Compatible r guest stake now)).take 3

theorem candidate_limit (offers : List Offer) (guest : Player) (stake now : Nat) :
    (candidates offers guest stake now).length ≤ 3 := by
  unfold candidates
  rw [List.length_take]
  exact Nat.min_le_left _ _

theorem candidate_safe {offers : List Offer} {guest : Player} {stake now : Nat} {r : Offer}
    (h : r ∈ candidates offers guest stake now) :
    r ∈ offers ∧ Compatible r guest stake now := by
  have filtered := List.mem_of_mem_take h
  simpa using List.mem_filter.mp filtered

theorem no_self_match {offers : List Offer} {guest : Player} {stake now : Nat} {r : Offer}
    (same : r.host.wallet = guest.wallet ∨ r.host.session = guest.session) :
    r ∉ candidates offers guest stake now := by
  intro h
  obtain ⟨_, _, _, _, _, _, sessions, wallets, _⟩ := candidate_safe h
  exact same.elim wallets sessions

theorem queue_exact {offers : List Offer} {guest : Player} {stake now : Nat} {r : Offer}
    (h : r ∈ candidates offers guest stake now) :
    Valid r.stake ∧ r.stake = stake ∧ now < r.expires ∧ r.direct = false ∧ r.bid = false := by
  obtain ⟨_, ⟨valid, eq, alive⟩, _, _, direct, bid, _⟩ := candidate_safe h
  exact ⟨valid, eq, alive, direct, bid⟩

/- A complete round compares cumulative feet. An equal score adds one pitch
   for each player. No claim of eventual termination is made. -/
inductive Outcome where
  | host
  | guest
  | extra
  deriving Repr, DecidableEq

def finish (a b : Nat) : Outcome :=
  if a > b then .host else if b > a then .guest else .extra

def pitches (round : Nat) : Nat := if round = 0 then 6 else 1

theorem extra_iff_tied (a b : Nat) : finish a b = .extra ↔ a = b := by
  by_cases ab : a > b <;> by_cases ba : b > a <;> simp [finish, ab, ba] <;> omega

theorem extra_one (round : Nat) : pitches (round + 1) = 1 := by
  simp [pitches]

theorem decisive_score {a b : Nat} (h : a ≠ b) :
    (finish a b = .host ∧ a > b) ∨ (finish a b = .guest ∧ b > a) := by
  by_cases ab : a > b <;> by_cases ba : b > a <;> simp [finish, ab, ba] <;> omega

/-- A reply deadline must precede the escrow expiry to cause a forfeit.
    A ready player and an outstanding deadline are assumed. -/
abbrev ForfeitDue (now deadline expiry : Nat) : Prop :=
  deadline ≤ now ∧ deadline < expiry

theorem no_forfeit_at_expiry (now expiry : Nat) : ¬ ForfeitDue now expiry expiry := by
  simp [ForfeitDue]

/-- Advancing through sudden death changes only the inning. Both original
    seats share one escrow for all rounds. -/
structure Inning where
  escrow : Escrow
  round : Nat
  deriving DecidableEq, Repr

def advance (state : Inning) (a b : Nat) : Option Inning :=
  if finish a b = .extra then some { state with round := state.round + 1 } else none

theorem overtime_keeps_escrow {s t : Inning} {a b : Nat} (h : advance s a b = some t) :
    a = b ∧ t.escrow = s.escrow ∧ t.round = s.round + 1 ∧ pitches t.round = 1 := by
  unfold advance at h
  split at h
  · rename_i tied
    cases h
    exact ⟨(extra_iff_tied a b).mp tied, rfl, rfl, extra_one _⟩
  · contradiction

/- The crown depends only on consecutive wins and the order of achievement. -/
structure Rank where
  streak : Nat
  achieved : Nat
  deriving DecidableEq, Repr

abbrev Ahead (a b : Rank) : Prop :=
  a.streak > b.streak ∨ (a.streak = b.streak ∧ a.achieved ≤ b.achieved)

def better (a b : Rank) : Rank := if Ahead a b then a else b

theorem ahead_transitive {a b c : Rank} (ab : Ahead a b) (bc : Ahead b c) :
    Ahead a c := by
  unfold Ahead at *
  omega

theorem best_pair (a b : Rank) : Ahead (better a b) a ∧ Ahead (better a b) b := by
  unfold better
  split <;> unfold Ahead at * <;> omega

theorem earlier_keeps_crown {a b : Rank} (equal : a.streak = b.streak)
    (earlier : a.achieved < b.achieved) : better a b = a ∧ better b a = a := by
  have left : Ahead a b := Or.inr ⟨equal, Nat.le_of_lt earlier⟩
  have right : ¬Ahead b a := by unfold Ahead; omega
  simp [better, left, right]

def champion (first : Rank) (others : List Rank) : Rank :=
  others.foldl better first

theorem champion_maximal (first : Rank) (others : List Rank) :
    ∀ r ∈ first :: others, Ahead (champion first others) r := by
  induction others generalizing first with
  | nil => simp [champion, Ahead]
  | cons b tail ih =>
    intro r hr
    change Ahead (champion (better first b) tail) r
    have top := ih (better first b) (better first b) (by simp)
    rcases List.mem_cons.mp hr with eq | rest
    · subst r
      exact ahead_transitive top (best_pair first b).1
    rcases List.mem_cons.mp rest with eq | rest
    · subst r
      exact ahead_transitive top (best_pair first b).2
    exact ih (better first b) r (by simp [rest])

theorem champion_in_table (first : Rank) (others : List Rank) :
    champion first others ∈ first :: others := by
  induction others generalizing first with
  | nil => simp [champion]
  | cons b tail ih =>
    change champion (better first b) tail ∈ first :: b :: tail
    rcases List.mem_cons.mp (ih (better first b)) with eq | rest
    · rw [eq]
      unfold better
      split <;> simp
    · simp [rest]

abbrev Streaks := Nat → Nat

def settle (old : Streaks) (winner loser player : Nat) : Nat :=
  if player = loser then 0 else if player = winner then old player + 1 else old player

theorem streak_update (old : Streaks) {winner loser : Nat} (distinct : winner ≠ loser) :
    settle old winner loser winner = old winner + 1 ∧ settle old winner loser loser = 0 ∧
    ∀ p, p ≠ winner → p ≠ loser → settle old winner loser p = old p := by
  refine ⟨by simp [settle, distinct], by simp [settle], ?_⟩
  intro p hw hl
  simp [settle, hw, hl]

/- Solo baseball. The three low bits store runners on first through third.
   Fin 4 encodes the hit length minus one, so a home run has index 3. -/
namespace Solo

structure Change where
  bases : Nat
  runs : Nat
  deriving Repr, DecidableEq

def bit (mask i : Nat) : Nat := (mask / 2 ^ i) % 2

def occupied (mask : Nat) : Nat := bit mask 0 + bit mask 1 + bit mask 2

def runners (mask hit : Nat) : Nat := ((mask <<< 1) ||| 1) <<< (hit - 1)

/-- Four high bits suffice for every scoring runner, including the batter. -/
def hitResult (mask hit : Nat) : Change :=
  let shifted := runners mask hit
  let high := shifted >>> 3
  ⟨shifted &&& 7, occupied high + bit high 3⟩

/-- Reference model moving each runner by distance, independent of bit shifts. -/
def moveOne (origin hit : Nat) : Change :=
  if origin + hit ≥ 4 then ⟨0, 1⟩ else ⟨2 ^ (origin + hit - 1), 0⟩

def moveAll (mask hit : Nat) : Change :=
  let batter := moveOne 0 hit
  let first := moveOne 1 hit
  let second := moveOne 2 hit
  let third := moveOne 3 hit
  let byOccupancy := fun (project : Change → Nat) =>
    project batter + bit mask 0 * project first + bit mask 1 * project second +
    bit mask 2 * project third
  ⟨byOccupancy Change.bases, byOccupancy Change.runs⟩

theorem advance_exact : ∀ m : Fin 8, ∀ n : Fin 4,
    hitResult m.val (n.val + 1) = moveAll m.val (n.val + 1) := by
  decide

theorem advance_conserves : ∀ m : Fin 8, ∀ n : Fin 4,
    let result := hitResult m.val (n.val + 1)
    runners m.val (n.val + 1) < 128 ∧ result.bases < 8 ∧
    occupied result.bases + result.runs = occupied m.val + 1 := by
  decide

theorem homer_clears_bases : ∀ m : Fin 8,
    hitResult m.val 4 = ⟨0, occupied m.val + 1⟩ := by
  decide

def walk (mask : Nat) : Change :=
  ⟨(mask ||| (mask + 1)) &&& 7, if mask = 7 then 1 else 0⟩

/-- A walk fills the first vacancy. With no vacancy, one run scores. -/
def forceOne (mask : Nat) : Change :=
  if bit mask 0 = 0 then ⟨mask + 1, 0⟩
  else if bit mask 1 = 0 then ⟨mask + 2, 0⟩
  else if bit mask 2 = 0 then ⟨mask + 4, 0⟩
  else ⟨mask, 1⟩

theorem walk_exact : ∀ m : Fin 8, walk m.val = forceOne m.val := by
  decide

theorem walk_conserves : ∀ m : Fin 8,
    let result := walk m.val
    result.bases < 8 ∧ occupied result.bases + result.runs = occupied m.val + 1 ∧
    (result.runs = 1 ↔ m.val = 7) := by
  decide

end Solo

end Pennant
