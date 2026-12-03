#!/bin/sh
# Headless Chrome run of the asker page against the REAL 11 origins (S5's driver, S6's launcher), in a
# private network namespace. Writes screenshots, the JSON report and run.txt under evidence/e2e/browser-<UTC stamp>/.
cd "$(dirname "$0")/../.." || exit 1
STAMP=$(date -u +%Y-%m-%d-%H-%M-%SZ)
OUT="evidence/e2e/browser-$STAMP"
mkdir -p "$OUT"
unshare -rn sh -c "ip link set lo up && node asker/test/browser/run.mjs --real --out '$OUT'" > "$OUT/run.txt" 2>&1
STATUS=$?
cat "$OUT/run.txt"
echo "recorded $(TZ=America/Chicago date '+%Y-%m-%d %H:%M:%S') CT (folder name is UTC), commit $(git rev-parse --short HEAD)" >> "$OUT/run.txt"
exit $STATUS
