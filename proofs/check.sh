#!/bin/sh
# Run from any directory. No dependencies beyond the pinned Lean release.
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
lean -DwarningAsError=true Rules.lean -o "$tmp/Rules.olean"
LEAN_PATH="$tmp" lean -DwarningAsError=true --run Vectors.lean > "$tmp/vectors.csv" || {
  cat "$tmp/vectors.csv" >&2
  exit 1
}
LEAN_PATH="$tmp" lean -DwarningAsError=true --run Results.lean > "$tmp/results.csv" || {
  cat "$tmp/results.csv" >&2
  exit 1
}
case "${1-}" in
  --write) cp "$tmp/vectors.csv" "$tmp/results.csv" . ;;
  '') diff -u vectors.csv "$tmp/vectors.csv" && diff -u results.csv "$tmp/results.csv" || exit 1 ;;
  *) echo 'Usage: ./check.sh [--write]' >&2; exit 2 ;;
esac
echo "Checked Lean rules and $(($(wc -l < vectors.csv) - 1)) parity vectors plus $(($(wc -l < results.csv) - 1)) histories"
