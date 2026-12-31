#!/usr/bin/env bash
# Runs a test command that can only reach the runner itself (loopback: the Postgres, Redis, Mailpit
# and NATS containers), so a dependency that calls out fails the tests. CI runners only: needs sudo.
# Usage: no-internet.sh <command> [args...]
set -euo pipefail

group=nonet
probe=(curl -s -o /dev/null --max-time 10 https://github.com)

getent group "$group" >/dev/null || sudo groupadd --system "$group"
gid=$(getent group "$group" | cut -d: -f3)
rule=(OUTPUT ! -o lo -m owner --gid-owner "$gid" -j REJECT)
for ipt in iptables ip6tables; do
  sudo "$ipt" -C "${rule[@]}" 2>/dev/null || sudo "$ipt" -I "${rule[@]}"
done

# Same user and environment as the calling step, with the blocked group as primary group. The variables
# are listed one by one: the runner's sudo ignores -E.
export NO_INTERNET=1
sandbox=(sudo "--preserve-env=$(compgen -e | paste -sd,)"
  setpriv --reuid="$(id -u)" --regid="$gid" --init-groups env "PATH=$PATH" "HOME=$HOME")

# Without its variables, the gated suites skip themselves and the step stays green.
"${sandbox[@]}" printenv NO_INTERNET >/dev/null ||
  { echo "::error::no-internet: the environment does not reach the command"; exit 1; }

# A guard that blocks nothing looks exactly like a passing one, so prove both sides first.
"${probe[@]}" || { echo "::error::no-internet: the probe fails even without the block, it proves nothing"; exit 1; }
if "${sandbox[@]}" "${probe[@]}"; then
  echo "::error::no-internet: outbound traffic is not blocked"
  exit 1
fi
sudo iptables -Z OUTPUT
sudo ip6tables -Z OUTPUT

status=0
"${sandbox[@]}" "$@" || status=$?

# A call the code catches and ignores leaves the tests green: show how many packets were refused.
for ipt in iptables ip6tables; do
  echo "no-internet: $ipt refused $(sudo "$ipt" -L OUTPUT -v -n -x | awk -v g="$gid" '/owner GID match/ && $0 ~ g { n += $1 } END { print n + 0 }') outbound packets"
done
exit "$status"
