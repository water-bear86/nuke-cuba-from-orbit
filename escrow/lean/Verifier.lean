import LeanSVM.CPI
import Scoring

/-! Read-only replay program. The only account is the System Program.
No custody, state writes, signer privileges or cross-program invocations. -/
set_option autoImplicit false
namespace Duel.V3
open LeanSVM LeanSVM.CPI

@[noinline] private def hit (p : Ptr) (seed : UInt32) (i : UInt64) : SolanaM UInt64 := do
  let shot ← loadU16 p 0
  SolanaM.require (shot <= 8003 || shot == 65535) Err.invalidInstructionData
  return points seed i shot

@[noinline] def turn (p : Ptr) (seed : UInt32) (extra : Bool) : SolanaM UInt64 := do
  let a ← hit p seed 0
  if extra then return a
  let b ← hit (p + 2) seed 1
  let c ← hit (p + 4) seed 2
  let d ← hit (p + 6) seed 3
  let e ← hit (p + 8) seed 4
  let f ← hit (p + 10) seed 5
  return a + b + c + d + e + f

-- The extra-inning stream contains 1..95 eight-byte records. Stop at
-- its exact end. Every prefix must tie. Pack the final pair in one word
-- (even the maximum 101 pitches per seat total at most 47,975 feet).
@[noinline] private def inning (p : Ptr) (len total : UInt64) : SolanaM UInt64 := do
  let seed ← loadU32 p 0
  let a ← hit (p + 4) seed 0
  let b ← hit (p + 6) seed 0
  if len == 8 then
    SolanaM.require (a != b) Err.invalidInstructionData
    return ((total + a) <<< 32) + total + b
  SolanaM.require (a == b) Err.invalidInstructionData
  return total + a

-- Bounded blocks keep the compiled call stack shallow and loop-free.
@[noinline] private def block (p : Ptr) (len total : UInt64) : SolanaM UInt64 := do
  let t0 ← inning p len total
  if len <= 8 then return t0
  let t1 ← inning (p + 8) (len - 8) t0
  if len <= 16 then return t1
  let t2 ← inning (p + 16) (len - 16) t1
  if len <= 24 then return t2
  let t3 ← inning (p + 24) (len - 24) t2
  if len <= 32 then return t3
  let t4 ← inning (p + 32) (len - 32) t3
  if len <= 40 then return t4
  let t5 ← inning (p + 40) (len - 40) t4
  if len <= 48 then return t5
  let t6 ← inning (p + 48) (len - 48) t5
  if len <= 56 then return t6
  let t7 ← inning (p + 56) (len - 56) t6
  return t7

@[noinline] private def overtime (p : Ptr) (len total : UInt64) : SolanaM UInt64 := do
  let t0 ← block p len total
  if len <= 64 then return t0
  let t1 ← block (p + 64) (len - 64) t0
  if len <= 128 then return t1
  let t2 ← block (p + 128) (len - 128) t1
  if len <= 192 then return t2
  let t3 ← block (p + 192) (len - 192) t2
  if len <= 256 then return t3
  let t4 ← block (p + 256) (len - 256) t3
  if len <= 320 then return t4
  let t5 ← block (p + 320) (len - 320) t4
  if len <= 384 then return t5
  let t6 ← block (p + 384) (len - 384) t5
  if len <= 448 then return t6
  let t7 ← block (p + 448) (len - 448) t6
  if len <= 512 then return t7
  let t8 ← block (p + 512) (len - 512) t7
  if len <= 576 then return t8
  let t9 ← block (p + 576) (len - 576) t8
  if len <= 640 then return t9
  let t10 ← block (p + 640) (len - 640) t9
  if len <= 704 then return t10
  let t11 ← block (p + 704) (len - 704) t10
  return t11

/-- 6 checks an individual round. 7 checks a complete decisive game. -/
@[noinline] private def calculate (p : Ptr) (len : UInt64) : SolanaM UInt64 := do
  SolanaM.require (len >= 9) Err.invalidInstructionData
  let op ← loadU8 p 0
  let seed ← loadU32 p 1
  if op == 6 then
    SolanaM.require (len == 9 || len == 29) Err.invalidInstructionData
    if len == 9 then
      let a ← hit (p + 5) seed 0
      let b ← hit (p + 7) seed 0
      return (a <<< 32) + b
    let a ← turn (p + 5) seed false
    let b ← turn (p + 17) seed false
    return (a <<< 32) + b
  else
    SolanaM.require (op == 7 && len >= 29 && len <= 789 && (len - 29) % 8 == 0)
      Err.invalidInstructionData
    let a ← turn (p + 5) seed false
    let b ← turn (p + 17) seed false
    if len == 29 then
      SolanaM.require (a != b) Err.invalidInstructionData
      return (a <<< 32) + b
    else
      SolanaM.require (a == b) Err.invalidInstructionData
      overtime (p + 29) (len - 29) a

def verify (input : Ptr) : SolanaM Unit := do
  SolanaM.require ((← Input.numAccounts input) == 1) Err.notEnoughAccountKeys
  let (sys,ix,_) ← Input.parseStrict1 input Err.invalidArgument
  checkSystemProg sys
  SolanaM.require (!(← AccountView.isWritable sys)) Err.invalidAccountData
  let both ← calculate ix.ptr ix.len
  -- One structured log, with version marker 7, host and guest feet.
  log64 7 (both >>> 32) (both &&& 0xffffffff) 0 0

end Duel.V3
