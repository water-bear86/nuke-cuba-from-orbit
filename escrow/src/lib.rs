#![no_std]
use pinocchio::{
    cpi::{invoke, invoke_signed, Seed, Signer},
    error::ProgramError as E,
    instruction::{InstructionAccount as Meta, InstructionView as Ix},
    sysvars::{clock::Clock, Sysvar},
    AccountView, Address, ProgramResult,
};
pinocchio::program_entrypoint!(process_instruction, 6);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();

mod system {
    pub const ID: pinocchio::Address = pinocchio::Address::new_from_array([0; 32]);
}
// 7kr6QQYM4aTQNindD5XwEGYpUS3cv5UyUx22ReYen9Q
const HOUSE: Address = Address::new_from_array([
    1, 187, 15, 234, 184, 51, 0, 80, 61, 69, 4, 203, 138, 93, 159, 114, 194, 222, 1, 107, 246, 144,
    217, 42, 126, 164, 222, 237, 34, 88, 65, 147,
]);
const MIN_ENTRY: u64 = 10_000_000;
const MAX_ENTRY: u64 = 5_000_000_000;
const STEP: u64 = 100_000;
const SIZE: usize = 128;

fn deposit(p: &AccountView, pot: &AccountView, stake: u64) -> ProgramResult {
    if !p.is_signer() {
        return Err(E::MissingRequiredSignature);
    }
    if !p.owned_by(&system::ID) || !p.is_data_empty() {
        return Err(E::InvalidAccountData);
    }
    let mut bytes = [0u8; 12];
    bytes[..4].copy_from_slice(&2u32.to_le_bytes());
    bytes[4..].copy_from_slice(&stake.to_le_bytes());
    invoke(
        &Ix {
            program_id: &system::ID,
            accounts: &[
                Meta::writable_signer(p.address()),
                Meta::writable(pot.address()),
            ],
            data: &bytes,
        },
        &[p, pot],
    )
}

fn initialize(pot: &AccountView, program: &Address, seeds: &[Seed]) -> ProgramResult {
    // Allocate after both transfers so pre-existing dust cannot block a match.
    let allocate = |data: &[u8]| {
        invoke_signed(
            &Ix {
                program_id: &system::ID,
                accounts: &[Meta::writable_signer(pot.address())],
                data,
            },
            &[pot],
            &[Signer::from(seeds)],
        )
    };
    let mut alloc = [0u8; 12];
    alloc[..4].copy_from_slice(&8u32.to_le_bytes());
    alloc[4..].copy_from_slice(&(SIZE as u64).to_le_bytes());
    allocate(&alloc)?;
    let mut assign = [0u8; 36];
    assign[..4].copy_from_slice(&1u32.to_le_bytes());
    assign[4..].copy_from_slice(program.as_ref());
    allocate(&assign)
}

fn credit(p: &mut AccountView, amount: u64) -> ProgramResult {
    p.set_lamports(
        p.lamports()
            .checked_add(amount)
            .ok_or(E::ArithmeticOverflow)?,
    );
    Ok(())
}

// instruction: action | match id (12) | refund unix seconds (8 LE) | stake in lamports (8 LE)
// The two signatures bind both players, the referee, the exact expiry and the stake.
fn process_instruction(
    program: &Address,
    accounts: &mut [AccountView],
    data: &[u8],
) -> ProgramResult {
    if data.len() != 29 || data[0] > 3 {
        return Err(E::InvalidInstructionData);
    }
    let mut amount = [0; 8];
    amount.copy_from_slice(&data[21..29]);
    let stake = u64::from_le_bytes(amount);
    if !(MIN_ENTRY..=MAX_ENTRY).contains(&stake) || stake % STEP != 0 {
        return Err(E::InvalidArgument);
    }
    let total = stake.checked_mul(2).ok_or(E::ArithmeticOverflow)?;
    // The entry increment guarantees that the split is exact in lamports.
    let cut = (total / 100).checked_mul(3).ok_or(E::ArithmeticOverflow)?;
    let prize = total.checked_sub(cut).ok_or(E::ArithmeticOverflow)?;
    let [pot, a, b, judge, house, sys] = accounts else {
        return Err(E::NotEnoughAccountKeys);
    };
    if sys.address() != &system::ID || !sys.executable() || house.address() != &HOUSE {
        return Err(E::IncorrectProgramId);
    }
    if !pot.is_writable()
        || !a.is_writable()
        || !b.is_writable()
        || a.executable()
        || b.executable()
        || judge.executable()
        || house.executable()
    {
        return Err(E::InvalidAccountData);
    }
    let parties = [
        pot.address(),
        a.address(),
        b.address(),
        judge.address(),
        house.address(),
        sys.address(),
        program,
    ];
    for (i, key) in parties.iter().enumerate() {
        if parties[..i].contains(key) {
            return Err(E::InvalidArgument);
        }
    }
    let mut time = [0; 8];
    time.copy_from_slice(&data[13..21]);
    let expiry = i64::from_le_bytes(time);
    let now = Clock::get()?.unix_timestamp;
    let (expected, bump) = Address::try_find_program_address(
        &[
            b"duel",
            &data[1..],
            a.address().as_ref(),
            b.address().as_ref(),
            judge.address().as_ref(),
        ],
        program,
    )
    .ok_or(E::InvalidSeeds)?;
    if pot.address() != &expected {
        return Err(E::InvalidSeeds);
    }
    let mut record = [0u8; SIZE];
    record[..4].copy_from_slice(b"NCF2");
    record[4..32].copy_from_slice(&data[1..]);
    record[32..64].copy_from_slice(a.address().as_ref());
    record[64..96].copy_from_slice(b.address().as_ref());
    record[96..].copy_from_slice(judge.address().as_ref());
    if data[0] == 0 {
        if !pot.owned_by(&system::ID) || !pot.is_data_empty() {
            return Err(E::AccountAlreadyInitialized);
        }
        let window = expiry.checked_sub(now).ok_or(E::ArithmeticOverflow)?;
        if !(85800..=87000).contains(&window) {
            return Err(E::InvalidArgument);
        }
        deposit(a, pot, stake)?;
        deposit(b, pot, stake)?;
        initialize(
            pot,
            program,
            &[
                Seed::from(b"duel"),
                Seed::from(&data[1..]),
                Seed::from(a.address().as_ref()),
                Seed::from(b.address().as_ref()),
                Seed::from(judge.address().as_ref()),
                Seed::from(&[bump]),
            ],
        )?;
        pot.try_borrow_mut()?.copy_from_slice(&record);
        return Ok(());
    }
    if !pot.owned_by(program) || pot.data_len() != SIZE || *pot.try_borrow()? != record {
        return Err(E::InvalidAccountData);
    }
    let extra = pot
        .lamports()
        .checked_sub(total)
        .ok_or(E::InsufficientFunds)?;
    if data[0] == 3 {
        if now < expiry {
            return Err(E::InvalidArgument);
        }
        credit(a, stake)?;
        credit(b, stake)?;
    } else {
        if now >= expiry || !house.is_writable() {
            return Err(E::InvalidArgument);
        }
        let winner = if data[0] == 1 { &mut *a } else { &mut *b };
        if !judge.is_signer() || !winner.is_signer() {
            return Err(E::MissingRequiredSignature);
        }
        credit(winner, prize)?;
        credit(house, cut)?;
    }
    if extra > 0 {
        credit(a, extra)?
    }
    pot.set_lamports(0);
    pot.try_borrow_mut()?.fill(0);
    pot.close()
}
