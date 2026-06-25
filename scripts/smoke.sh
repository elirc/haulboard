#!/usr/bin/env bash
# Checks a running stack from the outside.
set -euo pipefail
api="${API_URL:-http://localhost:3400}"
pronghorn="${PRONGHORN_URL:-http://localhost:4701}"

curl --fail --silent --show-error "$api/health/ready"
echo

jar="$(mktemp)"
trap 'rm -f "$jar"' EXIT
curl --fail --silent --show-error --cookie-jar "$jar" --header 'Content-Type: application/json' \
  --data '{"email":"admin@haulboard.example","password":"haulboard-dev"}' "$api/api/auth/login"
echo
curl --fail --silent --show-error --cookie "$jar" "$api/internal/queues"
echo

curl --fail --silent --show-error --header 'X-Pronghorn-Key: dev-pronghorn-key' \
  --data '{"from":{"postalCode":"60607","country":"US"},"to":{"postalCode":"80202","country":"US"},
    "parcels":[{"weightGrams":2400,"lengthMm":300,"widthMm":200,"heightMm":150}]}' \
  "$pronghorn/v2/rates"
echo
