#!/usr/bin/env bash
# Switches the method profiler to a new phase and waits until the backend has acknowledged it.
#
#   e2e/profile/phase.sh <control dir> <phase>
set -euo pipefail

control=$1
phase=$2
echo "$phase" > "$control/phase"
for _ in $(seq 100); do
  grep -qsx "$phase" "$control"/ack-* && exit 0
  sleep 0.2
done
echo "::error::the profiler did not acknowledge phase $phase"
exit 1
