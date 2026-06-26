#!/usr/bin/env bash
# Checks a running stack from the outside.
set -euo pipefail
api="${API_URL:-http://localhost:3400}"

curl --fail --silent --show-error "$api/health/ready"
echo

jar="$(mktemp)"
trap 'rm -f "$jar"' EXIT
curl --fail --silent --show-error --cookie-jar "$jar" --header 'Content-Type: application/json' \
  --data '{"email":"admin@haulboard.example","password":"haulboard-dev"}' "$api/api/auth/login"
echo
curl --fail --silent --show-error --cookie "$jar" "$api/internal/queues"
echo
