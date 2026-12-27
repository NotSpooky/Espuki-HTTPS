#!/bin/sh
# Runs every check and fails when one fails: tests/run.sh <espuki>
# It needs Node.js 24 or newer and OpenSSL 3.5 or newer. The servers of the tests only listen on this computer.
espuki=$1
cd "$(dirname "$0")/.." || exit 1
[ -x "$espuki" ] || { echo 'Give the path of espuki.'; exit 1; }
build=$(mktemp -d) || exit 1
trap 'rm -rf "$build"' EXIT
status=0
for file in https.espuki tests/https.espuki; do
  "$espuki" format "$file" | cmp -s - "$file" || { echo "Run espuki format on $file."; status=1; }
done
# The program of the README has to compile.
sed -n '/^```espuki/,/^```$/p' README.md | sed "1d;\$d; s|\"https:https.espuki\"|\"$PWD/https.espuki\"|" > "$build/readme.espuki"
"$espuki" check "$build/readme.espuki" > "$build/log" 2>&1 || { cat "$build/log"; status=1; }
"$espuki" build tests/https.espuki "$build/https" > "$build/log" 2>&1 || { cat "$build/log"; exit 1; }
node --test-reporter=dot tests/https.mjs "$build/https" || status=1
[ "$status" = 0 ] && echo 'Every check passed.'
exit "$status"
