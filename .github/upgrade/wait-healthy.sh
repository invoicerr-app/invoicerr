#!/usr/bin/env bash
# Waits for <url> to answer 2xx while <container> is still running; prints the container's logs and
# fails when it stops or after five minutes.
#
# Usage: wait-healthy.sh <container> <url>
set -uo pipefail

container="${1:?container}"
url="${2:?url}"

for _ in $(seq 1 150); do
  if body=$(curl -fsS "$url" 2>/dev/null); then
    echo "$container healthy: $body"
    exit 0
  fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$container")" != "true" ]; then
    echo "::error::$container exited before answering $url"
    break
  fi
  sleep 2
done
[ -n "${body:-}" ] || echo "::error::$container did not answer $url"
docker logs "$container" 2>&1 | tail -n 200
exit 1
