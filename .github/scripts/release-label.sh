#!/usr/bin/env bash
# Prints the release notes label of a pull request, or nothing when none applies.
# The title is the first argument; the changed file paths are read from stdin, one per line.
set -euo pipefail

title="${1:?pull request title is required}"
files=$(cat)

[[ "$title" =~ ^(feat|fix|docs|chore|build)(\(([^\)]*)\))?!?: ]] || exit 0
type="${BASH_REMATCH[1]}"
scope="${BASH_REMATCH[3]}"

if [[ "$scope" == "deps" ]]; then
  echo dependencies
elif [[ "$type" == "chore" || "$type" == "build" ]]; then
  exit 0
elif grep -qE '^(backend/src/modules/documents/countries/data|documentation/docs/developer-guide/countries)/' <<<"$files"; then
  echo compliance
elif [[ "$type" == "feat" ]]; then
  echo feature
elif [[ "$type" == "fix" ]]; then
  echo bug
else
  echo documentation
fi
