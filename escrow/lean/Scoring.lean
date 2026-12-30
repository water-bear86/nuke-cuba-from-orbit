/-!
Ranked V3 scores each swing in integer milliseconds and whole feet.
Both seats get the same seed. The opening round uses indices 0 through 5.
Each extra round has a fresh seed and restarts at index 0.
-/
set_option autoImplicit false
namespace Duel

@[inline] private def draw32 (state : UInt32) : UInt32 :=
  state * 1664525 + 1013904223

/-- Third draw of the pitch generator. Round to the nearest ms, half up.
Only the generator wraps at 32 bits. Its scaled draw fits within 40 bits. -/
@[inline] def targetMs (seed : UInt32) (index : UInt64) : UInt64 :=
  let start := seed + (index.toUInt32 + 1) * 0x9e3779b1
  let roll := (draw32 (draw32 (draw32 start))).toUInt64
  (1520 : UInt64) - index * (84 : UInt64) + ((roll * 230 + 2147483648) >>> (32 : UInt64))

/- Catch intervals are inclusive, in absolute ms from target. Enumerate all
9,584 contact cases of the wooden bat in rust/src/game.rs with the timing
error set to (ms - target) / window. For each of the six pitch positions,
four moves and each integer delta in [-window, window], a ball is caught
if its nearest fielder is in reach and it is not a home run. Compress the
result into contiguous ranges to eliminate floating-point geometry on-chain. -/
@[inline] private def fielded (index move d : UInt64) (early : Bool) : Bool :=
  if move == 3 then
    if index == 0 then d >= (if early then 132 else 129)
    else if index == 1 then d >= (if early then 132 else 128)
    else if index == 2 then d >= (if early then 131 else 127)
    else if index == 3 then d >= (if early then 130 else 127)
    else if index == 4 then d >= (if early then 158 else 154)
    else d >= (if early then 128 else 125)
  else if move == 1 then
    if index == 0 then d >= 138
    else if index == 1 then d >= 76
    else if index == 2 then d >= 99
    else index == 5 && d >= 120
  else if move == 2 then
    if index == 0 then d >= 138
    else if index == 3 then d >= 89
    else if index == 4 then d >= 92
    else index == 5 && d >= 147
  else if index == 0 then d >= 153
  else if index == 1 then
    if early then d >= 119 && d <= 178 else (d >= 41 && d <= 71) || d >= 191
  else if index == 2 then
    if early then d >= 133 && d <= 191 else (d >= 41 && d <= 56) || d >= 172
  else if index == 3 then
    if early then (d >= 41 && d <= 62) || d >= 177 else d >= 128 && d <= 188
  else if index == 4 then
    if early then (d >= 80 && d <= 87) || d >= 228 else d >= 146 && d <= 222
  else if early then d >= 144 else (d >= 41 && d <= 45) || d >= 157

/-- High 14 bits are elapsed ms. Low two bits are normal, left, right or
bunt, respectively. A take is 0xffff. Callers must reject noncanonical shots
before scoring. Neither an invalid pitch nor any rejected input earns feet. -/
@[noinline] def points (seed : UInt32) (index : UInt64) (shot : UInt16) : UInt64 :=
  if index >= 6 || shot > 8003 then 0
  else
    let move := shot.toUInt64 &&& 3
    let ms := shot.toUInt64 >>> 2
    let target := targetMs seed index
    let early := ms < target
    let d := if early then target - ms else ms - target
    let w : UInt64 := if index == 4 then 235 else 192
    if d > w then 0
    else if fielded index move d early then 0
    else
      let scaled :=
        if move == 3 then 24 * w + 48 * d
        else if (w - d) * 1000 > (if index == 4 then 660 else 789) * w then 475 * w - 65 * d
        else 422 * w - 288 * d
      (scaled + w / 2) / w

/-- The archived 24-foot walk-off also reproduces under the V3 clock. -/
theorem walkoff :
    points 321594667 0 (1659 * 4) + points 321594667 1 (1564 * 4) +
      points 321594667 2 (1469 * 4) = 1425 ∧
    points 3832624029 0 (1565 * 4 + 3) = 24 ∧ points 3832624029 0 65535 = 0 := by decide

end Duel
