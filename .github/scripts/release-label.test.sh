#!/usr/bin/env bash
# Table test of release-label.sh, run by release-labels.yml.
set -euo pipefail

script="$(dirname "$0")/release-label.sh"
country='backend/src/modules/documents/countries/data/fr.json'
failed=0

check() {
  local expected="$1" title="$2" file="${3:-README.md}" actual
  actual=$("$script" "$title" <<<"$file")
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: '$title' ($file): expected '$expected', got '$actual'"
    failed=1
  fi
}

check feature 'feat(queue): configurable prefix'
check feature 'feat!: drop an option'
check bug 'fix: nightly quality and security'
check documentation 'docs(load): publish latencies'
check dependencies 'chore(deps): update github actions'
check dependencies 'fix(deps): update frontend dependencies'
check compliance 'feat(tax): state rates' "$country"
check compliance 'docs(pt): certified software' 'documentation/docs/developer-guide/countries/portugal.md'
check '' 'chore: reformat country files' "$country"
check '' 'ci(release): tweak a workflow'
check '' 'Remove a sidebar group'
check '' 'fixture: not a conventional type'

[[ "$failed" == 0 ]] && echo "release-label.sh: all cases pass"
exit "$failed"
