#!/usr/bin/env bash
# Prepares a new Ubuntu 24.04 server: sudo infra/install.sh erp.example.com
# Can be run again, for example after the files in this folder changed. Passwords that exist stay.
set -euo pipefail
umask 022

name=${1:-}
[[ $EUID -eq 0 ]] || { echo "Run this with sudo" >&2; exit 1; }
[[ $name =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ ]] || { echo "Give the name of the site, such as erp.example.com" >&2; exit 1; }
# shellcheck source=/dev/null
[[ $(. /etc/os-release && echo "$VERSION_ID") == 24.04 ]] || { echo "This is made for Ubuntu 24.04" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
export DEBIAN_FRONTEND=noninteractive
step() { printf '\n== %s\n' "$*"; }
secret() { openssl rand -hex 24; }

step "Programs"
apt-get update
apt-get install --yes ca-certificates curl gnupg openssl postgresql-common nginx redis-server unattended-upgrades
# The stores of PostgreSQL and Node.js themselves. Ubuntu's own versions are too old.
/usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
if [[ ! -f /etc/apt/keyrings/nodesource.gpg ]]; then
  install -d -m 755 /etc/apt/keyrings
  curl --fail --silent --show-error --location https://deb.nodesource.com/gpgkey/nodesource.gpg.key |
    gpg --dearmor --output /etc/apt/keyrings/nodesource.gpg
fi
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" \
  > /etc/apt/sources.list.d/nodesource.list
apt-get update
apt-get install --yes nodejs postgresql-18 pgbackrest
timedatectl set-timezone Asia/Kolkata || true

step "People and folders"
id keel > /dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin keel
id deploy > /dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/keel-deploy --shell /bin/bash deploy
install -d -m 755 /opt/keel /opt/keel/releases /opt/keel/static /opt/keel/bin /var/www/letsencrypt
install -d -m 750 -o root -g root /etc/keel
install -d -m 750 -o postgres -g postgres /var/lib/keel-restore /var/lib/pgbackrest /etc/pgbackrest
install -m 755 "$here"/bin/* /opt/keel/bin/
[[ -f /etc/keel/allowed_signers ]] || install -m 644 /dev/null /etc/keel/allowed_signers
echo 'deploy ALL=(root) NOPASSWD: /opt/keel/bin/keel-deploy /var/lib/keel-deploy/incoming/keel.tar.gz' > /etc/sudoers.d/keel-deploy
chmod 440 /etc/sudoers.d/keel-deploy
visudo --check --quiet --file=/etc/sudoers.d/keel-deploy

step "Backups"
if [[ ! -f /etc/pgbackrest/pgbackrest.conf ]]; then
  install -m 640 -o postgres -g postgres "$here/pgbackrest/pgbackrest.conf" /etc/pgbackrest/pgbackrest.conf
  sed -i "s/CIPHER_PASS/$(secret)/" /etc/pgbackrest/pgbackrest.conf
fi
# The package of Ubuntu brings a file of its own, which would be read instead.
[[ ! -f /etc/pgbackrest.conf ]] || mv /etc/pgbackrest.conf /etc/pgbackrest.conf.unused

step "PostgreSQL"
port=$(pg_lsclusters --no-header | awk '$1 == 18 && $2 == "main" { print $3 }')
memory=$(awk '/MemTotal/ { print int($2 / 1024) }' /proc/meminfo)
install -m 644 "$here/postgres/keel.conf" /etc/postgresql/18/main/conf.d/keel.conf
cat >> /etc/postgresql/18/main/conf.d/keel.conf <<CONF

shared_buffers = $((memory / 4))MB
effective_cache_size = $((memory / 2))MB
work_mem = 16MB
maintenance_work_mem = $((memory / 16))MB
CONF
systemctl restart postgresql@18-main
as_postgres() { runuser -u postgres -- "$@"; }
if [[ ! -f /etc/keel/keel.env ]]; then
  owner=$(secret) app=$(secret) auth=$(secret) redis=$(secret)
  as_postgres psql --port="$port" --quiet --set=ON_ERROR_STOP=1 --set=owner_password="$owner" \
    --set=app_password="$app" --set=auth_password="$auth" --file=- < "$here/postgres/roles.sql"
  (
    umask 077
    sed -e "s#^APP_URL=.*#APP_URL=https://$name#" \
      -e "s#keel_app:PASSWORD@127.0.0.1:5432#keel_app:$app@127.0.0.1:$port#" \
      -e "s#keel_auth:PASSWORD@127.0.0.1:5432#keel_auth:$auth@127.0.0.1:$port#" \
      -e "s#redis://keel:PASSWORD#redis://keel:$redis#" \
      -e "s#^ENCRYPTION_KEY=.*#ENCRYPTION_KEY=$(openssl rand -base64 32)#" \
      "$here/keel.env.example" > /etc/keel/keel.env
    echo "DATABASE_OWNER_URL=postgres://keel_owner:$owner@127.0.0.1:$port/keel" > /etc/keel/owner.env
  )
  install -m 640 -o redis -g redis /dev/null /etc/redis/keel-users.acl
  # Everything the app needs, and nothing that could empty or change the server.
  cat > /etc/redis/keel-users.acl <<ACL
user default off
user keel on #$(printf '%s' "$redis" | sha256sum | cut -d ' ' -f 1) ~* &* +@all -@admin -@dangerous +info
ACL
fi
as_postgres pgbackrest --stanza=keel stanza-create
as_postgres pgbackrest --stanza=keel check

step "Redis"
if ! grep --quiet 'keel-users.acl' /etc/redis/redis.conf; then
  printf '\n' >> /etc/redis/redis.conf
  cat "$here/redis/keel.conf" >> /etc/redis/redis.conf
fi
systemctl restart redis-server

step "Nginx"
if [[ ! -e /etc/keel/tls ]]; then
  # Only until there is a real certificate. The guide says how to get one.
  install -d -m 700 /etc/keel/tls
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 -subj "/CN=$name" \
    -addext "subjectAltName=DNS:$name" -keyout /etc/keel/tls/privkey.pem -out /etc/keel/tls/fullchain.pem 2> /dev/null
fi
sed "s/erp\.example\.com/$name/g" "$here/nginx/keel.conf" > /etc/nginx/conf.d/keel.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload-or-restart nginx

step "Services"
install -m 644 "$here"/systemd/* /etc/systemd/system/
systemctl daemon-reload
systemctl enable --quiet keel-web@3001 keel-web@3002 keel-jobs
systemctl enable --quiet --now keel-backup@full.timer keel-backup@diff.timer keel-restore-test.timer keel-watch.timer keel-daily.timer

step "Firewall and updates"
if [[ -f /etc/iptables/rules.v4 ]]; then
  # Oracle Cloud. Its own rules keep the disk of the server connected, and with ufw the server might
  # not start again. So its rules stay, and only the two ports for the site are added.
  for tool in iptables ip6tables; do
    site=(INPUT -p tcp -m multiport --dports "80,443" -j ACCEPT)
    "$tool" --check "${site[@]}" 2> /dev/null || "$tool" --insert "${site[@]}"
  done
  netfilter-persistent save
else
  apt-get install --yes ufw
  ufw allow OpenSSH
  ufw allow 80,443/tcp
  ufw --force enable
fi
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades

cat <<DONE

The server is ready. Still to do by hand, in this order (docs/RELEASE.md explains each):
  1. sudo /opt/keel/bin/keel-certificate you@example.com
  2. sudo /opt/keel/bin/keel-mail-setup
  3. sudo /opt/keel/bin/keel-backup-setup
  4. Copy ENCRYPTION_KEY and repo1-cipher-pass to a safe place outside this server
  5. Put the public key that signs releases into /etc/keel/allowed_signers
DONE
