#!/bin/bash
# Rebuild index.html, then run every test suite in turn and print one line per suite, with the failed checks under it.
# Logs go to test-results/<suite>.log (or to the folder given as the first argument).
# Exits non-zero if the build or any suite fails.
cd "$(dirname "$0")/.." || exit 1
OUT=${1:-test-results}
mkdir -p "$OUT"
node build.js > "$OUT/build.log" 2>&1 || { echo "build FAILED (see $OUT/build.log)"; exit 1; }
fail=0
for t in test-engine.js tests/edge-engine.js tests/modes-engine.js tests/puzzles-engine.js tests/story-engine.js tests/playtest-engine.js tests/fuzz-engine.js tests/bot-engine.js tests/smoke.js tests/visual.js tests/playtest-page.js tests/release-page.js tests/a11y-page.js tests/back-page.js tests/hint-page.js tests/intro-page.js tests/modes-page.js tests/puzzles-page.js tests/story-page.js tests/perf-page.js tests/online.js tests/online-join.js tests/review-online.js tests/online-relay.js tests/online-modes.js; do
  n=$(basename "$t" .js)
  s=$(date +%s)
  node "$t" > "$OUT/$n.log" 2>&1; code=$?
  [ $code -ne 0 ] && fail=1
  e=$(( $(date +%s) - s ))
  sum=$(grep -E "passed|PASS:|^PASS$|FAIL" "$OUT/$n.log" | tail -1)
  echo "$t: exit $code (${e}s) | $sum"
  [ $code -ne 0 ] && grep "FAIL" "$OUT/$n.log" | head -20 | cut -c1-1500 # what failed, right under it
done
exit $fail
