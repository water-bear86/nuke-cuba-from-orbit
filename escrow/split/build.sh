#!/bin/sh
set -eu
cd "$(dirname "$0")"
tools=${SBF_TOOLS:-"$HOME/.cache/solana/v1.54/platform-tools"}
export PATH="$tools/rust/bin:$tools/llvm/bin:$PATH"
export RUSTC="$tools/rust/bin/rustc"
export CARGO_TARGET_SBPFV3_SOLANA_SOLANA_LINKER="$tools/llvm/bin/ld.lld"
"$tools/rust/bin/cargo" build --locked --release --target sbpfv3-solana-solana "$@"
