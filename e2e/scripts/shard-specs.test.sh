#!/usr/bin/env bash
# Tests of shard-specs.sh. Usage: shard-specs.test.sh
set -euo pipefail

split="$(dirname "$0")/shard-specs.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export DURATIONS_FILE="$tmp/durations.txt" DEFAULT_SECONDS=3
printf '%s\n' '# comment' '10 a.cy.ts' '6 b.cy.ts' '5 c.cy.ts' '4 d.cy.ts' '99 removed.cy.ts' >"$DURATIONS_FILE"

check() {
  if [[ "$2" != "$3" ]]; then
    printf 'FAIL %s\nexpected:\n%s\ngot:\n%s\n' "$1" "$2" "$3" >&2
    exit 1
  fi
  echo "ok $1"
}

# e is unknown: it takes the default duration.
specs=$(printf 'x/%s.cy.ts\n' a b c d e)
check "shard 1 balances by duration" $'x/a.cy.ts\nx/d.cy.ts' "$("$split" 1 2 <<<"$specs" 2>/dev/null)"
check "shard 2 gets the rest, unknown spec included" $'x/b.cy.ts\nx/c.cy.ts\nx/e.cy.ts' \
  "$("$split" 2 2 <<<"$specs" 2>/dev/null)"

if "$split" 1 2 <<<"$specs"$'\nx/a.cy.ts' >/dev/null 2>&1; then
  echo "FAIL a spec listed twice must fail the split" >&2
  exit 1
fi
echo "ok a spec listed twice fails the split"
