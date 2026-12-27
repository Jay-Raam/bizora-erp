#!/usr/bin/env bash
# Tries the whole server setup on an empty Ubuntu 24.04, as GitHub does for every change here:
# install, deploy, a second version while people are working, going back, backup and restore.
# It changes the computer it runs on, so never run it on a server that is in use.
set -euo pipefail
[[ ${CI:-} == true ]] || { echo "Only for an empty test computer. Set CI=true to go on." >&2; exit 1; }
site=erp.keel.test
local=(--insecure --resolve "$site:443:127.0.0.1")
step() { printf '\n==== %s\n' "$*"; }
must_fail() { if "$@"; then echo "This had to fail: $*" >&2; exit 1; fi; }

if [[ $(uname -m) == aarch64 ]]; then
  step "A firewall like the one of Oracle Cloud"
  sudo apt-get update --quiet=2
  sudo DEBIAN_FRONTEND=noninteractive apt-get install --yes --quiet=2 iptables-persistent
  sudo tee /etc/iptables/rules.v4 > /dev/null <<'RULES'
*filter
:INPUT ACCEPT [0:0]
:FORWARD ACCEPT [0:0]
:OUTPUT ACCEPT [0:0]
:InstanceServices - [0:0]
-A INPUT -m state --state RELATED,ESTABLISHED -j ACCEPT
-A INPUT -p icmp -j ACCEPT
-A INPUT -i lo -j ACCEPT
-A INPUT -p tcp -m state --state NEW -m tcp --dport 22 -j ACCEPT
-A INPUT -j REJECT --reject-with icmp-host-prohibited
-A OUTPUT -d 169.254.0.0/16 -j InstanceServices
-A InstanceServices -d 169.254.0.2/32 -p tcp -m owner --uid-owner 0 -m tcp --dport 3260 -j ACCEPT
COMMIT
RULES
  sudo netfilter-persistent start
fi

step "Install"
sudo bash infra/install.sh "$site"
sudo bash infra/install.sh "$site"
if [[ $(uname -m) == aarch64 ]]; then
  # The rules of Oracle are still there, also after a restart, and the site is open.
  sudo grep --quiet "InstanceServices.*3260" /etc/iptables/rules.v4
  sudo grep --quiet -- "--dports 80,443 -j ACCEPT" /etc/iptables/rules.v4
  must_fail sudo grep --quiet "ufw" /etc/iptables/rules.v4
  must_fail command -v ufw
fi
ssh-keygen -q -t ed25519 -N '' -f signing
echo "release $(cat signing.pub)" | sudo tee /etc/keel/allowed_signers > /dev/null
sudo sed -i 's#^SMTP_URL=.*#SMTP_URL=smtps://user:password@127.0.0.1#' /etc/keel/keel.env

pack() {
  echo "$1" > dist/keel/VERSION
  tar --create --gzip --file=keel.tar.gz --directory=dist keel
  rm -f keel.tar.gz.sig
  ssh-keygen -Y sign -q -f signing -n keel-release keel.tar.gz
}
step "First version"
pack 1.0.0
sudo /opt/keel/bin/keel-deploy "$PWD/keel.tar.gz"
bash infra/smoke.sh "https://$site" "${local[@]}"
must_fail curl --silent --insecure --max-time 5 --output /dev/null https://127.0.0.1/

step "Refuses a changed, an unsigned and an old package"
echo changed >> keel.tar.gz
must_fail sudo /opt/keel/bin/keel-deploy "$PWD/keel.tar.gz"
processor=$(cat dist/keel/PROCESSOR)
echo "linux other" > dist/keel/PROCESSOR
pack 1.0.1
must_fail sudo /opt/keel/bin/keel-deploy "$PWD/keel.tar.gz"
echo "$processor" > dist/keel/PROCESSOR
pack 0.9.0
must_fail sudo /opt/keel/bin/keel-deploy "$PWD/keel.tar.gz"
mv keel.tar.gz.sig unsigned.sig
must_fail sudo /opt/keel/bin/keel-deploy "$PWD/keel.tar.gz"

step "Second version while people are working"
pack 1.0.1
: > failures
(
  while [[ ! -f stop ]]; do
    curl --silent --fail --max-time 10 --output /dev/null "${local[@]}" "https://$site/login" || echo failed >> failures
    sleep 0.05
  done
) &
sudo /opt/keel/bin/keel-deploy "$PWD/keel.tar.gz"
sudo /opt/keel/bin/keel-rollback
sudo /opt/keel/bin/keel-rollback 1.0.1
touch stop
wait
[[ ! -s failures ]] || { echo "$(wc -l < failures) requests failed during the change" >&2; exit 1; }
if sudo journalctl --unit='keel-alert@keel-web*' --unit='keel-alert@keel-jobs*' --no-pager --output=cat | grep "^Starting"; then
  echo "A normal change must not send an alarm" >&2
  exit 1
fi

step "Sent by the release workflow, over SSH"
sudo systemctl start ssh
ssh-keygen -q -t ed25519 -N '' -f sending
sudo install -d -m 700 -o deploy -g deploy /var/lib/keel-deploy/.ssh
echo "restrict,command=\"/opt/keel/bin/keel-receive\" $(cat sending.pub)" |
  sudo tee /var/lib/keel-deploy/.ssh/authorized_keys > /dev/null
sudo chown deploy:deploy /var/lib/keel-deploy/.ssh/authorized_keys
pack 1.1.0
DEPLOY_HOST=127.0.0.1 DEPLOY_SSH_KEY=$(cat sending) DEPLOY_KNOWN_HOSTS=$(ssh-keyscan 127.0.0.1 2> /dev/null) bash infra/send.sh
[[ $(cat /opt/keel/current/VERSION) == 1.1.0 ]]
# This login can do nothing else.
must_fail ssh -i sending -o StrictHostKeyChecking=no deploy@127.0.0.1 cat /etc/passwd < /dev/null

step "Goes back by itself when a version does not start"
cp dist/keel/server.js server.js.good
echo 'process.exit(1)' > dist/keel/server.js
pack 1.1.1
must_fail sudo /opt/keel/bin/keel-deploy "$PWD/keel.tar.gz"
[[ $(cat /opt/keel/current/VERSION) == 1.1.0 ]]
mv server.js.good dist/keel/server.js
bash infra/smoke.sh "https://$site" "${local[@]}"

step "Backup and restore"
sudo systemctl start keel-backup@full.service
sudo systemctl start keel-backup@diff.service
sudo systemctl start keel-restore-test.service
sudo journalctl --unit=keel-restore-test --no-pager --output=cat | tail -n 15

step "The watcher"
watch_with_limit() {
  sudo mkdir -p /etc/systemd/system/keel-watch.service.d
  printf '[Service]\nEnvironment=KEEL_DISK_LIMIT=%s\n' "$1" |
    sudo tee /etc/systemd/system/keel-watch.service.d/limit.conf > /dev/null
  sudo systemctl daemon-reload
  sudo systemctl start keel-watch.service
}
must_fail watch_with_limit 1
sudo journalctl --unit=keel-watch --no-pager --output=cat | grep "^The disk of"
# The disks of GitHub are nearly full, which is no fault of ours.
watch_with_limit 100

step "The nightly check"
sudo sed -i 's/^ALERT_EMAIL=.*/ALERT_EMAIL=/' /etc/keel/keel.env
sudo systemctl start keel-daily.service
sudo systemctl is-active keel-web@3001 keel-web@3002 keel-jobs
systemd-analyze security --no-pager keel-web@3001.service | tail -n 1
echo "Everything works"
