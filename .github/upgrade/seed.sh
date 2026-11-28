#!/usr/bin/env bash
# Puts data into the previous release through its own public API, then snapshots row counts.
# Only the sign-up is required: it is the one endpoint every release since 1.4 shares. The client is
# best effort, because its shape differs between releases; whatever was created ends up in the
# row-count snapshot that verify.sh compares after the upgrade.
#
# Usage: seed.sh <base-url> <snapshot-file>    (DATABASE_URL, UPGRADE_EMAIL, UPGRADE_PASSWORD)
set -euo pipefail

base="${1:?base url}"
snapshot="${2:?snapshot file}"
jar=$(mktemp)

curl -fsS -c "$jar" -H 'Content-Type: application/json' -H "Origin: $base" \
  -d "{\"email\":\"$UPGRADE_EMAIL\",\"password\":\"$UPGRADE_PASSWORD\",\"name\":\"Upgrade Test\",\"firstname\":\"Upgrade\",\"lastname\":\"Test\"}" \
  "$base/api/auth/sign-up/email" > /dev/null
echo "signed up $UPGRADE_EMAIL on the previous release"

# A user who confirmed their address before the upgrade, so sign-in afterwards cannot be refused for
# an unverified email instead of for a broken upgrade.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE \"user\" SET \"emailVerified\" = true WHERE email = '$UPGRADE_EMAIL';"

client='{"name":"Upgrade Client SA","legalId":"73282932000074","address":"1 rue de la Paix","postalCode":"75002","city":"Paris","country":"France","currency":"EUR","type":"COMPANY","isActive":true}'
if curl -fsS -b "$jar" -H 'Content-Type: application/json' -H "Origin: $base" -d "$client" "$base/api/clients" > /dev/null; then
  echo "created a client on the previous release"
else
  echo "::notice::The previous release refused the client payload; only the account is seeded."
fi

.github/upgrade/row-counts.sh > "$snapshot"
cat "$snapshot"
