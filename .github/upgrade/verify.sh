#!/usr/bin/env bash
# After the upgrade: the account created on the previous release still signs in, and no table that
# exists on both sides of the upgrade lost rows. A table the new release dropped or renamed is listed,
# not failed: its data moving elsewhere is the migration's business, and the e2e suite that follows
# exercises the result.
#
# Usage: verify.sh <base-url> <snapshot-file>    (DATABASE_URL, UPGRADE_EMAIL, UPGRADE_PASSWORD)
set -euo pipefail

base="${1:?base url}"
before="${2:?snapshot file}"

curl -fsS -H 'Content-Type: application/json' -H "Origin: $base" \
  -d "{\"email\":\"$UPGRADE_EMAIL\",\"password\":\"$UPGRADE_PASSWORD\"}" \
  "$base/api/auth/sign-in/email" > /dev/null
echo "the account created on the previous release signs in after the upgrade"

after=$(mktemp)
.github/upgrade/row-counts.sh > "$after"

lost=0
while read -r table rows; do
  now=$(awk -v t="$table" '$1 == t { print $2 }' "$after")
  if [ -z "$now" ]; then
    echo "  $table: $rows rows before, table gone after the upgrade"
  elif [ "$now" -lt "$rows" ]; then
    echo "::error::$table had $rows rows before the upgrade and has $now after"
    lost=1
  else
    echo "  $table: $rows -> $now"
  fi
done < "$before"
exit "$lost"
