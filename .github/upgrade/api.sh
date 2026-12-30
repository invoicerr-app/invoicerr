# Sourced by seed.sh and verify.sh. Every call is strict: a non-2xx answer fails the job.
jar=$(mktemp)

api() { # api <METHOD> <path> [json-body]; prints the response body
  local out code
  out=$(mktemp)
  code=$(curl -sS -o "$out" -w '%{http_code}' -X "$1" -b "$jar" -c "$jar" \
    -H 'Content-Type: application/json' -H "Origin: $base" ${3:+-d "$3"} "$base$2")
  if [[ $code != 2* ]]; then
    echo "::error::$1 $2 answered $code: $(head -c 1500 "$out")" >&2
    return 1
  fi
  cat "$out"
}

sign_in() {
  api POST /api/auth/sign-in/email \
    "{\"email\":\"$UPGRADE_EMAIL\",\"password\":\"$UPGRADE_PASSWORD\"}" > /dev/null
}

# What must read back identically: number, status, totals, and the invoice's payments.
read_documents() { # read_documents <quote-id> <invoice-id>
  local type id doc totals
  for type in quote invoice; do
    id=$1
    [ "$type" = invoice ] && id=$2
    doc=$(api GET "/api/documents/$id?typeId=$type")
    totals=$(api GET "/api/documents/$id/totals?typeId=$type")
    jq -cn --arg type "$type" --argjson d "$doc" --argjson t "$totals" \
      '{type: $type, id: $d.id, number: $d.number, displayNumber: $d.displayNumber, status: $d.status,
        netMinor: $t.netMinor, vatMinor: $t.vatMinor, grossMinor: $t.grossMinor}'
  done
  api GET "/api/documents/$2/settlement?typeId=invoice" |
    jq -c '{type: "settlement", paidMinor: .settlement.paidMinor, outstandingMinor: .settlement.outstandingMinor,
            payments: [.payments[] | {amountMinor, currency, method}]}'
}
