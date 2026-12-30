#!/bin/sh
# Run once after changing the Rust core. No Rust toolchain needed on Vercel.
set -eu
cd "$(dirname "$0")"
cargo build --target wasm32-unknown-unknown --release --locked
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/orbital.wasm" ../dist/orbital.wasm
chmod 644 ../dist/orbital.wasm
