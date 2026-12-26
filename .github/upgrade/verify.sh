#!/usr/bin/env bash
# After the upgrade: no table lost a row, and the quote, invoice and payment read back identically.
#
# Usage: verify.sh <base-url> <snapshot-file>    (DATABASE_URL, UPGRADE_EMAIL, UPGRADE_PASSWORD)
set -euo pipefail
shopt -s inherit_errexit

base="${1:?base url}"
before="${2:?snapshot file}"
. "$(dirname "$0")/api.sh"

# Counted before signing in, so the new session does not hide a lost one.
after=$(mktemp)
.github/upgrade/row-counts.sh > "$after"

lost=0
echo "table: before -> after"
while read -r table rows; do
  now=$(awk -v t="$table" '$1 == t { print $2 }' "$after")
  if [ -z "$now" ]; then
    echo "  $table: $rows -> table gone"
    [ "$rows" -eq 0 ] || lost=1
  else
    echo "  $table: $rows -> $now"
    if [ "$now" -lt "$rows" ]; then
      echo "::error::$table had $rows rows before the upgrade and has $now after"
      lost=1
    fi
  fi
done < "$before"

sign_in
echo "the account signs in after the upgrade"
quote=$(jq -r 'select(.type == "quote") | .id' "$before.documents")
invoice=$(jq -r 'select(.type == "invoice") | .id' "$before.documents")
read_documents "$quote" "$invoice" > "$before.after"
echo "read back after the upgrade:"
cat "$before.after"
if ! diff <(jq -cS . "$before.documents") <(jq -cS . "$before.after"); then
  echo "::error::the documents do not read back identically after the upgrade"
  lost=1
fi
exit "$lost"
