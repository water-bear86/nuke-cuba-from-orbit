import Rules

open Pennant

/- Emit only numeric fields after the rule name. All stake values are lamports. -/
private def bit (p : Prop) [Decidable p] : Nat := if p then 1 else 0

private def row (rule : String) (a b c d result : Nat) : IO Unit :=
  IO.println s!"{rule},{a},{b},{c},{d},{result}"

private def amounts : List Nat := [10000000, 10100000, 50000000, 100000000, 123400000,
  250000000, 500000000, 1000000000, 4999900000, 5000000000]

def main : IO Unit := do
  IO.println "rule,a,b,c,d,expected"
  let invalid : List Nat := [0, 1, 9900000, 9999999, 10000001, 123456789, 4999999999, 5000000001, 5000100000]
  let cases : List Nat := invalid ++ amounts
  for s in cases do
    row "valid" s 0 0 0 (bit (Valid s))
  for s in amounts do
    row "prize" s 0 0 0 (prize s)
    row "house" s 0 0 0 (fee s)
    for entryFee in [0, 10000] do
      row "funds" s 890880 10000 entryFee (required s 890880 10000 entryFee)
    for dust in [0, 37] do
      let result := refund s dust
      row "refund" s dust 0 0 result.host
      row "refund" s dust 1 0 result.guest
      row "refund" s dust 2 0 result.house
  for now in [86399, 86400, 86401] do
    for op in [1, 2, 3] do
      for signatures in [false, true] do
        row "exit" now 86400 op (bit (signatures = true)) (bit (Authorized now 86400 op signatures))
  for host in [0, 10000000, 123400000, 5000000000] do
    for guest in [0, 10000000, 123400000, 5000000000] do
      for now in [299999, 300000, 300001] do
        row "queue" host guest now 300000 (bit (TermsMatch host guest now 300000))
  for a in [0, 1, 950, 2850, 3325] do
    for b in [0, 1, 950, 2850, 3325] do
      let result := match finish a b with
        | .host => 0
        | .guest => 1
        | .extra => 2
      row "round" a b 0 0 result
  for inning in [0, 1, 2, 22, 1000] do
    row "pitches" inning 0 0 0 (pitches inning)
  for a in [1, 2, 9] do
    for b in [1, 2, 9] do
      for order in [(10, 11), (11, 10)] do
        let left : Rank := ⟨a, order.1⟩
        let right : Rank := ⟨b, order.2⟩
        row "leader" a order.1 b order.2 (bit (better left right ≠ left))
  for mask in [:8] do
    for n in [:4] do
      let result := Solo.hitResult mask (n + 1)
      row "advance" mask (n + 1) 0 0 (result.bases + 8 * result.runs)
    let walked := Solo.walk mask
    row "walk" mask 0 0 0 (walked.bases + 8 * walked.runs)
