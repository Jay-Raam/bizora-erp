#!/usr/bin/env bash
# Looks at a site from outside: infra/smoke.sh https://erp.example.com [more options for curl]
set -euo pipefail
site=$1
shift
get() { curl --silent --show-error --fail --max-time 20 "$@"; }

get "$@" "$site/api/health" | grep --quiet '"ok":true'
headers=$(get "$@" --dump-header - --output /dev/null "$site/login")
for wanted in 'strict-transport-security: max-age=' 'content-security-policy: default-src' \
  'x-content-type-options: nosniff' 'x-frame-options: DENY'; do
  grep --quiet --ignore-case "^$wanted" <<< "$headers" || { echo "Missing: $wanted" >&2; exit 1; }
done
if grep --quiet --ignore-case '^x-powered-by\|^server: nginx/' <<< "$headers"; then
  echo "The headers tell which programs run here" >&2
  exit 1
fi
# A signed-out visitor sees nothing of a company, and the API answers no other site.
[[ $(curl --silent "$@" --output /dev/null --write-out '%{http_code}' "$site/organisations") == 307 ]]
[[ $(curl --silent "$@" --output /dev/null --write-out '%{http_code}' --request POST \
  --header 'content-type: application/json' --data '{}' "$site/api/graphql") == 403 ]]
echo "$site works"
