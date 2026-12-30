#!/bin/sh
# Lean 4.36 on PATH. No Solana connection, wallet or deployed binary needed.
set -eu
cd "$(dirname "$0")/../escrow/lean"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM

lean -DwarningAsError=true Scoring.lean -o "$tmp/Scoring.olean"
LEAN_PATH="$tmp" lean -DwarningAsError=true --run ../../tests/ScoringVectors.lean > "$tmp/vectors.txt"
cd ../..
# A missing Rust module would otherwise let cargo test report zero tests as success.
grep -q 'mod ranked_v3;' rust/src/game.rs
DUEL_SCORING_VECTORS="$tmp/vectors.txt" cargo test --manifest-path rust/Cargo.toml \
  --locked --lib game::ranked_v3::tests:: -- --include-ignored
