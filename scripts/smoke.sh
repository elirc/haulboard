#!/usr/bin/env bash
# Checks a running stack from the outside.
set -euo pipefail
api="${API_URL:-http://localhost:3400}"
web="${WEB_URL:-http://localhost:5400}"
pronghorn="${PRONGHORN_URL:-http://localhost:4701}"
tidewater="${TIDEWATER_URL:-http://localhost:4702}"
kestrel="${KESTREL_URL:-http://localhost:4703}"

curl --fail --silent --show-error "$api/health/ready"
echo

jar="$(mktemp)"
trap 'rm -f "$jar"' EXIT
curl --fail --silent --show-error --cookie-jar "$jar" --header 'Content-Type: application/json' \
  --data '{"email":"admin@haulboard.example","password":"haulboard-dev"}' "$api/api/auth/login"
echo
curl --fail --silent --show-error --cookie "$jar" "$api/internal/queues"
echo

# The web app answers on any page address and passes API calls on.
curl --fail --silent --show-error "$web/shipments/some-page" | grep '<div id="root">'
curl --fail --silent --show-error --cookie "$jar" "$web/api/auth/me"
echo

curl --fail --silent --show-error --header 'X-Pronghorn-Key: dev-pronghorn-key' \
  --data '{"from":{"postalCode":"60607","country":"US"},"to":{"postalCode":"80202","country":"US"},
    "parcels":[{"weightGrams":2400,"lengthMm":300,"widthMm":200,"heightMm":150}]}' \
  "$pronghorn/v2/rates"
echo

# Tidewater answers 200 for faults too, so look at the answer.
rates="$(curl --fail --silent --show-error --user haulboard:dev-tidewater-password \
  --data '<RateRequest><Origin zip="60607" country="US"/><Destination zip="80202" country="US"/>
    <Handling><Unit weightKg="240.5" lengthCm="120" widthCm="80" heightCm="100"/></Handling></RateRequest>' \
  "$tidewater/gateway")"
echo "$rates"
grep --quiet '<RateResponse>' <<<"$rates"

curl --fail --silent --show-error --data grant_type=client_credentials --data client_id=haulboard \
  --data client_secret=dev-kestrel-secret "$kestrel/oauth/token" >/dev/null
echo 'Kestrel gives out tokens'
