#!/bin/sh
# Build only a local candidate. The production client still pins the Rust binary.
set -eu
cd "$(dirname "$0")"
root=$(pwd)
out="$root/../target/lean"
rev=abbdd199f20c6680c1a6fc7edda2536b58c20fc8
svm=${LEAN_SVM_DIR:-"$out/lean-svm"}
mkdir -p "$out"
if [ ! -d "$svm" ]; then
  git init -q "$svm"
  git -C "$svm" fetch --depth=1 https://github.com/aeyakovenko/lean-svm.git "$rev"
  git -C "$svm" checkout -q --detach "$rev"
fi
svm=$(cd "$svm" && pwd)
if [ "$(git -C "$svm" rev-parse HEAD)" != "$rev" ] ||
   [ -n "$(git -C "$svm" status --porcelain)" ]; then
  echo "Use a clean lean-svm checkout at $rev" >&2
  exit 1
fi
cmp lean-toolchain "$svm/lean-toolchain"
(cd "$svm" && lake build lean-svm)
export LEAN_PATH="$out:$svm/.lake/build/lib/lean"
lean -DwarningAsError=true -R ../../proofs ../../proofs/Rules.lean -o "$out/Rules.olean"
lean -DwarningAsError=true Policy.lean -o "$out/Policy.olean"
lean -DwarningAsError=true Proofs.lean
lean -DwarningAsError=true Escrow.lean -o "$out/Escrow.olean"
compiler="$svm/.lake/build/bin/lean-svm"
"$compiler" build Escrow Duel.entrypoint --certify -o "$out/escrow.tmp.so"
"$compiler" certify Escrow Duel.entrypoint --check-spill "$out/escrow.tmp.so"
mv "$out/escrow.tmp.so" "$out/escrow.so"

# Separate, stateless scoring program. No escrow instructions or transfers.
lean -DwarningAsError=true Scoring.lean -o "$out/Scoring.olean"
lean -DwarningAsError=true Verifier.lean -o "$out/Verifier.olean"
"$compiler" build Verifier Duel.V3.verify --certify -o "$out/verifier.tmp.so"
"$compiler" certify Verifier Duel.V3.verify --check-spill "$out/verifier.tmp.so"
mv "$out/verifier.tmp.so" "$out/verifier.so"

# This candidate has no production integration. Its secondary spill certificate
# is unresolved. Opt into building it strictly for local transaction tests.
if [ "${1:-}" = "--candidate" ]; then
  lean -DwarningAsError=true GameV3.lean -o "$out/GameV3.olean"
  "$compiler" build GameV3 Duel.V3.entrypoint --certify -o "$out/v3.so"
  "$compiler" certify GameV3 Duel.V3.entrypoint --check-frame-layout "$out/v3.so"
fi
