#!/usr/bin/env bash
# Creates a company, a client, a sent quote, a sent invoice and a payment through the previous
# release's public API, then snapshots row counts and what the API reads back.
#
# Usage: seed.sh <base-url> <snapshot-file>    (DATABASE_URL, UPGRADE_EMAIL, UPGRADE_PASSWORD)
set -euo pipefail
shopt -s inherit_errexit

base="${1:?base url}"
snapshot="${2:?snapshot file}"
. "$(dirname "$0")/api.sh"

api POST /api/auth/sign-up/email \
  "{\"email\":\"$UPGRADE_EMAIL\",\"password\":\"$UPGRADE_PASSWORD\",\"name\":\"Upgrade Test\",\"firstname\":\"Upgrade\",\"lastname\":\"Test\"}" > /dev/null
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE \"user\" SET \"emailVerified\" = true WHERE email = '$UPGRADE_EMAIL';"
sign_in
echo "created: account"

api POST /api/companies '{"name":"Upgrade Corp","description":"Upgrade test","phone":"+33123456789","email":"contact@example.com","address":"123 Main St","city":"Paris","postalCode":"75001","country":"France","countryCode":"FR","currency":"EUR","identifiers":[{"scheme":"LEGAL_ID","value":"73282932000074"},{"scheme":"VAT","value":"FR44732829320"}],"companyLaw":{"legalForm":"FR_SAS","values":{"shareCapital":{"amount":"1000","currency":"EUR"},"registerCity":"Paris"}}}' > /dev/null
echo "created: company"
api POST /api/company/info '{"invoiceTransportId":"email"}' > /dev/null

client=$(api POST /api/clients '{"name":"Upgrade Client","contactEmail":"client@example.com","currency":"EUR","country":"FR","address":"1 rue de la Paix","city":"Paris","postalCode":"75002","isActive":true,"type":"COMPANY","identifiers":[{"scheme":"LEGAL_ID","value":"732829320"}]}' | jq -er .id)
echo "created: client"

send_document() { # send_document <type> <unit-price>; prints the id
  local data id status
  data=$(jq -cn --arg client "$client" --argjson price "$2" \
    '{client: $client, issueDate: "2026-08-30", dueDate: "2026-09-30", currency: "EUR",
      lines: [{description: "Consulting", quantity: 2, unit: "unit", unitPrice: $price, vatRate: "20"}]}')
  id=$(api POST "/api/documents/types/$1/actions/save-draft" "{\"data\":$data}" | jq -er .document.id)
  api POST "/api/documents/types/$1/actions/send" \
    "{\"documentId\":\"$id\",\"data\":$data,\"params\":{\"recipient\":\"client@example.com\"}}" > /dev/null
  for _ in $(seq 1 60); do
    status=$(api GET "/api/documents/$id?typeId=$1" | jq -r .status)
    [ "$status" != sending ] && break
    sleep 2
  done
  if [ "$status" != sent ]; then
    echo "::error::$1 ended in '$status': $(api GET "/api/documents/$id?typeId=$1" | jq -r .lastActionError)" >&2
    return 1
  fi
  echo "$id"
}

# More than two decimals: the totals must survive the line rounding migration.
quote=$(send_document quote 250.126)
echo "created: quote (sent)"
invoice=$(send_document invoice 100.126)
echo "created: invoice (sent)"

data=$(api GET "/api/documents/$invoice?typeId=invoice" | jq -ce .data)
api POST /api/documents/types/invoice/actions/record-payment \
  "{\"documentId\":\"$invoice\",\"data\":$data,\"params\":{\"amount\":60,\"currency\":\"EUR\",\"paidAt\":\"2026-09-01\",\"method\":\"bank_transfer\"}}" > /dev/null
echo "created: payment"

read_documents "$quote" "$invoice" > "$snapshot.documents"
echo "read back before the upgrade:"
cat "$snapshot.documents"
jq -es 'all(.[] | select(.type != "settlement"); .status == "sent" and .displayNumber != null and .grossMinor > 0)
        and any(.[]; .type == "settlement" and .paidMinor == 6000 and (.payments | length) == 1)' \
  "$snapshot.documents" > /dev/null || { echo "::error::the seeded documents are not in the expected state"; exit 1; }

.github/upgrade/row-counts.sh > "$snapshot"
echo "row counts before the upgrade:"
cat "$snapshot"
