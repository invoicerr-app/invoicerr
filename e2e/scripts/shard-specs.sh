#!/usr/bin/env bash
# Prints the specs of one shard. Reads the spec paths on stdin, one per line.
#
# Longest first, each onto the least loaded shard, with the durations of e2e/spec-durations.txt
# (DEFAULT_SECONDS for a spec missing there). Every shard computes the whole split from the same
# input, so the shards agree without talking to each other.
#
# Usage: shard-specs.sh <shard> <shard count> < spec-list
set -euo pipefail
export LC_ALL=C

shard="${1:?usage: shard-specs.sh <shard> <shard count>}"
total="${2:?usage: shard-specs.sh <shard> <shard count>}"
durations="${DURATIONS_FILE:-$(dirname "$0")/../spec-durations.txt}"
default_seconds="${DEFAULT_SECONDS:-40}"
specs=$(cat)

# "<shard> <seconds> <spec>" for every spec of the input.
split=$(
  awk -v def="$default_seconds" '
    FILENAME != "-" { if ($1 !~ /^#/) known[$2] = $1; next }
    NF { name = $0; sub(/.*\//, "", name); print ((name in known) ? known[name] : def), $0 }
  ' "$durations" - <<<"$specs" |
    sort -k1,1nr -k2,2 |
    awk -v total="$total" '
      {
        best = 1
        for (i = 2; i <= total; i++) if (load[i] + 0 < load[best] + 0) best = i
        load[best] += $1
        print best, $1, $2
      }
    '
)

# The split must hold every spec of the input exactly once.
if ! diff <(sort -u <<<"$specs") <(awk '{print $3}' <<<"$split" | sort) >&2; then
  echo "::error::the shard split does not run every spec exactly once (see the diff above)" >&2
  exit 1
fi

awk '{load[$1] += $2} END {for (i in load) printf "expected spec time, shard %d: %.1f min\n", i, load[i] / 60}' \
  <<<"$split" | sort >&2
awk -v shard="$shard" '$1 == shard {print $3}' <<<"$split" | sort
