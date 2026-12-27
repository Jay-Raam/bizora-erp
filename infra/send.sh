#!/usr/bin/env bash
# Used by the release workflow: sends a signed package to the server.
# Needs DEPLOY_HOST, DEPLOY_KNOWN_HOSTS and DEPLOY_SSH_KEY from the settings of the repository.
set -euo pipefail
umask 077
folder=$(mktemp --directory)
trap 'rm -rf "$folder"' EXIT
printf '%s\n' "$DEPLOY_SSH_KEY" > "$folder/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$folder/known_hosts"

tar --create --file=- keel.tar.gz keel.tar.gz.sig |
  ssh -i "$folder/key" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
    -o UserKnownHostsFile="$folder/known_hosts" "deploy@$DEPLOY_HOST" receive
