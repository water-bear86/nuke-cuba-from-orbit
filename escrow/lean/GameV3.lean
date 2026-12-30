import Policy
import Verifier

/-! Escrow candidate for local LiteSVM only. Never use the public verifier
address for deposits. Both players bind independent session keys when funding.
A timing referee countersigns each submitted turn. -/
set_option autoImplicit false
namespace Duel.V3
open LeanSVM LeanSVM.CPI
open LeanSVM.AccountView (keyPtr ownerPtr dataPtr dataLen isSigner isExecutable lamports)

-- 7kr6QQYM4aTQNindD5XwEGYpUS3cv5UyUx22ReYen9Q, four little-endian words.
@[noinline] private def checkHouse (house : AccountView) : SolanaM Unit := do
  let k := keyPtr house
  SolanaM.require ((← loadU64 k 0) == 0x500033b8ea0fbb01) Err.incorrectProgramId
  SolanaM.require ((← loadU64 k 8) == 0x729f5d8acb04453d) Err.incorrectProgramId
  SolanaM.require ((← loadU64 k 16) == 0x2ad990f66b01dec2) Err.incorrectProgramId
  SolanaM.require ((← loadU64 k 24) == 0x93415822eddea47e) Err.incorrectProgramId

@[noinline] private def checkAccounts (pot a b judge house sys : AccountView) (pid : Ptr) :
    SolanaM Unit := do
  checkSystemProg sys
  SolanaM.require (← isExecutable sys) Err.incorrectProgramId
  checkHouse house
  requireWritable pot
  requireWritable a
  requireWritable b
  SolanaM.require (!(← isExecutable a)) Err.invalidAccountData
  SolanaM.require (!(← isExecutable b)) Err.invalidAccountData
  SolanaM.require (!(← isExecutable judge)) Err.invalidAccountData
  SolanaM.require (!(← isExecutable house)) Err.invalidAccountData
  -- parseStrict8 already excluded duplicate account slots.
  requireKeyNe (keyPtr pot) pid Err.invalidArgument
  requireKeyNe (keyPtr a) pid Err.invalidArgument
  requireKeyNe (keyPtr b) pid Err.invalidArgument
  requireKeyNe (keyPtr judge) pid Err.invalidArgument
  requireKeyNe (keyPtr house) pid Err.invalidArgument
  requireKeyNe (keyPtr sys) pid Err.invalidArgument

@[noinline] private def readNow : SolanaM UInt64 := do
  let clock ← stackAlloc 40
  SolanaM.require ((← getClock clock) == 0) Err.unsupportedSysvar
  return clockKey (← loadU64 clock 32)

-- A 128-byte NCF3 header. Its four slices after the magic are also PDA seeds.
@[noinline] private def record (dst ix : Ptr) (a b judge : AccountView) : SolanaM Unit := do
  storeU32 dst 0 0x3346434e
  storeU32 dst 4 (← loadU32 ix 1)
  storeU64 dst 8 (← loadU64 ix 5)
  storeU64 dst 16 (← loadU64 ix 13)
  storeU64 dst 24 (← loadU64 ix 21)
  pubkeyCopy (dst + 32) (keyPtr a)
  pubkeyCopy (dst + 64) (keyPtr b)
  pubkeyCopy (dst + 96) (keyPtr judge)

-- Five seeds for address lookup, then append the exact bump for the two signed CPIs.
-- Buffer contains six slices (96), signer descriptor (16), tag + bump (8), address (32).
@[inline] private def checkAddress (buf recPtr pid : Ptr) (pot : AccountView) : SolanaM Unit := do
  storeU32 buf 112 0x6c657564 -- "duel"
  storeU64 buf 0 (buf + 112)
  storeU64 buf 8 4
  storeU64 buf 16 (recPtr + 4)
  storeU64 buf 24 28
  storeU64 buf 32 (recPtr + 32)
  storeU64 buf 40 32
  storeU64 buf 48 (recPtr + 64)
  storeU64 buf 56 32
  storeU64 buf 64 (recPtr + 96)
  storeU64 buf 72 32
  let rc ← tryFindProgramAddress buf 5 pid (buf + 120) (buf + 116)
  SolanaM.require (rc == 0) Err.invalidSeeds
  requireKeyEq (buf + 120) (keyPtr pot) Err.invalidSeeds
  storeU64 buf 80 (buf + 116)
  storeU64 buf 88 1
  storeU64 buf 96 buf
  storeU64 buf 104 6

-- The SDK's three-seed helpers cannot sign for this six-seed address. Build the
-- System instructions with its C ABI primitives, refreshing AccountInfo after Allocate.
@[inline] private def allocateAndAssign (sys pot : AccountView) (pid signer : Ptr) : SolanaM Unit := do
  let ix ← stackAlloc 152
  let accMeta := ix + 40
  let info := ix + 56
  let args := ix + 112
  writeMeta accMeta pot 1 1
  writeAccountInfo info pot
  storeU32 args 0 8
  storeU64 args 4 256
  writeInstruction ix (keyPtr sys) accMeta 1 args 12
  let alloc ← sysInvokeSignedC ix info 1 signer 1
  SolanaM.require (alloc == 0) alloc
  writeAccountInfo info pot
  storeU32 args 0 1
  pubkeyCopy (args + 4) pid
  writeInstruction ix (keyPtr sys) accMeta 1 args 36
  let assign ← sysInvokeSignedC ix info 1 signer 1
  SolanaM.require (assign == 0) assign

@[noinline] private def checkWallet (p sys : AccountView) : SolanaM Unit := do
  requireKeyEq (ownerPtr p) (keyPtr sys)
  SolanaM.require ((← dataLen p) == 0) Err.invalidAccountData

@[inline] private def fund (pot a b sys : AccountView) (pid recPtr signer : Ptr) (stake : UInt64) : SolanaM Unit := do
  requireKeyEq (ownerPtr pot) (keyPtr sys) Err.accountAlreadyInitialized
  SolanaM.require ((← dataLen pot) == 0) Err.accountAlreadyInitialized
  SolanaM.require (canFund (← isSigner a) (← isSigner b)) Err.missingRequiredSignature
  checkWallet a sys
  checkWallet b sys
  systemTransfer sys a pot stake
  systemTransfer sys b pot stake
  allocateAndAssign sys pot pid signer
  let dst := dataPtr pot
  pubkeyCopy dst recPtr
  pubkeyCopy (dst + 32) (recPtr + 32)
  pubkeyCopy (dst + 64) (recPtr + 64)
  pubkeyCopy (dst + 96) (recPtr + 96)

@[noinline] private def checkRecord (pot : AccountView) (pid recPtr : Ptr) : SolanaM Unit := do
  requireKeyEq (ownerPtr pot) pid
  SolanaM.require ((← dataLen pot) == 256) Err.invalidAccountData
  let src := dataPtr pot
  requireKeyEq src recPtr
  requireKeyEq (src + 32) (recPtr + 32)
  requireKeyEq (src + 64) (recPtr + 64)
  requireKeyEq (src + 96) (recPtr + 96)

@[noinline] private def credit (p : AccountView) (amount : UInt64) : SolanaM Unit := do
  AccountView.setLamports p (← checkedAdd64 (← lamports p) amount)

-- Explicit stores keep account cleanup in the compiler's syscall-free subset.
@[noinline] private def clear32 (p : Ptr) : SolanaM Unit := do
  storeU64 p 0 0
  storeU64 p 8 0
  storeU64 p 16 0
  storeU64 p 24 0

@[noinline] private def settle (pot a b house : AccountView) (op : UInt64) (stake : UInt64) :
    SolanaM Unit := do
  let extra ← checkedSub64 (← lamports pot) (combined stake) Err.insufficientFunds
  if op == 3 then
    credit a stake
    credit b stake
  else
    requireWritable house Err.invalidArgument
    let winner := if op < 2 then a else b
    credit winner (winnings stake)
    credit house (cut stake)
  if extra > 0 then credit a extra
  AccountView.setLamports pot 0
  let dst := dataPtr pot
  clear32 dst
  clear32 (dst + 32)
  clear32 (dst + 64)
  clear32 (dst + 96)
  clear32 (dst + 128)
  clear32 (dst + 160)
  clear32 (dst + 192)
  clear32 (dst + 224)
  storeU64 pot ABI.accDataLenOffset 0
  clear32 (ownerPtr pot)


@[noinline] private def reveal (ix dst : Ptr) : SolanaM Unit := do
  let buf ← stackAlloc 48
  storeU64 buf 0 (ix + 33)
  storeU64 buf 8 20
  SolanaM.require ((← sha256 buf 1 (buf + 16)) == 0) Err.invalidArgument
  requireKeyEq (buf + 16) (dst + 192) Err.invalidInstructionData

@[inline] private def commit (dst src : Ptr) : SolanaM Unit := do
  pubkeyCopy (dst + 192) src
  storeU8 dst 228 1

-- Return 0 when the game continues, 1 for the host or 2 for the guest.
@[noinline] private def post (ix dst : Ptr) (len now : UInt64) (op : UInt64) : SolanaM UInt64 := do
  let round ← loadU32 dst 224
  let extra := round != 0
  SolanaM.require (len == (if extra then 55 else 65)) Err.invalidInstructionData
  SolanaM.require ((← loadU32 ix 29) == round) Err.invalidInstructionData
  let state := (← loadU8 dst 228).toUInt64
  SolanaM.require (state == 1 || state == 4 - op) Err.invalidArgument
  reveal ix dst
  let score ← turn (ix + 53) (← loadU32 ix 33) extra
  if state == 1 then
    storeU8 dst 228 (op + 1).toUInt8
    storeU64 dst 232 score
    storeU64 dst 240 (clockKey (← checkedAdd64 now 300))
    return 0
  SolanaM.require (now < clockKey (← loadU64 dst 240)) Err.invalidArgument
  let prior ← loadU64 dst 232
  if score > prior then return op
  if score < prior then return 3 - op
  SolanaM.require (round != 0xffffffff) Err.invalidArgument
  clear32 (dst + 192)
  clear32 (dst + 224)
  storeU32 dst 224 (round + 1)
  return 0

@[inline] private def play (pot a b judge house sa sb : AccountView) (ix : ByteSlice)
    (now deadline stake : UInt64) (op : UInt64) : SolanaM Unit := do
  let dst := dataPtr pot
  requireKeyEq (dst + 128) (keyPtr sa)
  requireKeyEq (dst + 160) (keyPtr sb)
  if op == 3 then
    SolanaM.require (ix.len == 29 && now >= deadline) Err.invalidArgument
    settle pot a b house 3 stake
  else
    SolanaM.require (now < deadline) Err.invalidArgument
    if op == 5 then
      SolanaM.require (ix.len == 29) Err.invalidInstructionData
      let state := (← loadU8 dst 228).toUInt64
      SolanaM.require (state == 2 || state == 3) Err.invalidArgument
      SolanaM.require (now >= clockKey (← loadU64 dst 240)) Err.invalidArgument
      settle pot a b house (state - 1) stake
    else
      requireSigner judge
      if op == 4 then
        SolanaM.require (ix.len == 65) Err.invalidInstructionData
        SolanaM.require ((← loadU8 dst 228) == 0) Err.invalidArgument
        SolanaM.require ((← loadU32 dst 224) == (← loadU32 ix.ptr 29)) Err.invalidArgument
        commit dst (ix.ptr + 33)
      else
        requireSigner (if op < 2 then sa else sb)
        let decision ← post ix.ptr dst ix.len now op
        if decision != 0 then settle pot a b house decision stake

@[inline] private def escrow (input : Ptr) : SolanaM Unit := do
  SolanaM.require ((← Input.numAccounts input) == 8) Err.notEnoughAccountKeys
  let (pot, a, b, judge, house, sys, sa, sb, ix, pid) ← Input.parseStrict8 input Err.invalidArgument
  SolanaM.require (ix.len >= 29) Err.invalidInstructionData
  let op := (← loadU8 ix.ptr 0).toUInt64
  SolanaM.require (op <= 5) Err.invalidInstructionData
  let stake ← loadU64 ix.ptr 21
  SolanaM.require (onGrid stake) Err.invalidArgument
  checkAccounts pot a b judge house sys pid
  requireKeyNe (keyPtr sa) pid Err.invalidArgument
  requireKeyNe (keyPtr sb) pid Err.invalidArgument
  SolanaM.require (!(← isExecutable sa) && !(← isExecutable sb)) Err.invalidAccountData
  let now ← readNow
  let deadline := clockKey (← loadU64 ix.ptr 13)
  let seeds ← stackAlloc 280
  let recPtr := seeds + 152
  record recPtr ix.ptr a b judge
  checkAddress seeds recPtr pid pot
  if op == 0 then
    SolanaM.require (ix.len == 61) Err.invalidInstructionData
    SolanaM.require (inWindow now deadline) Err.invalidArgument
    fund pot a b sys pid recPtr (seeds + 96) stake
    let dst := dataPtr pot
    pubkeyCopy (dst + 128) (keyPtr sa)
    pubkeyCopy (dst + 160) (keyPtr sb)
    clear32 (dst + 224)
    commit dst (ix.ptr + 29)
  else
    checkRecord pot pid recPtr
    play pot a b judge house sa sb ix now deadline stake op

def entrypoint (input : Ptr) : SolanaM Unit := do
  if (← Input.numAccounts input) == 1 then verify input
  else escrow input
end Duel.V3
