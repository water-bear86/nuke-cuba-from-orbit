import Scoring

set_option autoImplicit false

/-- Stream every canonical timed swing for each of the six pitch positions.
Each row lists the seed, pitch, target and scores in packed UInt16 order.
The last two seeds cover the archived walk-off and the overtime bunt. -/
def main : IO Unit := do
  for seed in ([0, 42, 0x80000000, 0xffffffff, 321594667, 3832624029] : List UInt32) do
    for i in [:6] do
      let mut values := #[]
      for ms in [:2001] do
        for m in [:4] do
          values := values.push (Duel.points seed i.toUInt64 (ms * 4 + m).toUInt16)
      IO.println s!"{seed} {i} {Duel.targetMs seed i.toUInt64} {String.intercalate "," (values.toList.map toString)}"
