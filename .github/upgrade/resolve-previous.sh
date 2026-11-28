#!/usr/bin/env bash
# Prints the release an upgrade to <candidate> starts from: the newest published GitHub release that
# is neither a draft nor a pre-release, other than the candidate itself. A pre-release candidate is
# measured against the same stable release, because that is what self-hosters on `latest` run.
# Fails when there is none, or when its image is not on the registry.
#
# Usage: resolve-previous.sh <candidate-tag> <registry-image>
set -euo pipefail

candidate="${1:?candidate tag}"
image="${2:?registry image}"

previous=$(gh release list --repo "$GITHUB_REPOSITORY" --limit 100 --exclude-drafts --exclude-pre-releases \
  --json tagName,publishedAt --jq "[.[] | select(.tagName != \"$candidate\")] | sort_by(.publishedAt) | last | .tagName // empty")

if [ -z "$previous" ]; then
  echo "::error::No stable release precedes '${candidate}': there is nothing to upgrade from, so the upgrade test cannot run. Publish a stable release first, or pass 'previous' explicitly."
  exit 1
fi

if ! docker manifest inspect "${image}:${previous}" > /dev/null; then
  echo "::error::The previous stable release is '${previous}', but ${image}:${previous} is not on the registry."
  exit 1
fi

echo "$previous"
