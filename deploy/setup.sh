#!/usr/bin/env bash
# Lumyth server setup for Ubuntu. Run as root (or with sudo) from the unpacked release folder:
#   sudo bash deploy/setup.sh
# Safe to re-run for updates: code is replaced, .env and data/ are kept.
set -euo pipefail
DOMAIN=lumyth.tech
APP=/opt/lumyth
SRC="$(cd "$(dirname "$0")/.." && pwd)"

echo "== packages"
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx curl rsync ca-certificates
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "== app user and files"
id lumyth >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin lumyth
mkdir -p "$APP/data"
rsync -a --delete --exclude node_modules --exclude data --exclude .env --exclude .claude --exclude .git --exclude "data.before-restore-*" --exclude ".env.before-restore-*" "$SRC"/ "$APP"/
cd "$APP"
npm ci --omit=dev --no-audit --no-fund
if [ ! -f .env ]; then
  cp .env.example .env
  # random salt for session cookies (not a password; nobody needs to know it)
  sed -i "s/^SESSION_SALT=.*/SESSION_SALT=$(head -c 24 /dev/urandom | base64 | tr -d '/+=')/" .env
fi
chown -R lumyth:lumyth "$APP"
chmod 600 .env

echo "== service"
cp deploy/lumyth.service /etc/systemd/system/lumyth.service
systemctl daemon-reload
systemctl enable lumyth >/dev/null
systemctl restart lumyth

echo "== nightly backup"
chmod 755 deploy/backup.sh deploy/restore.sh
cp deploy/lumyth-backup.service deploy/lumyth-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now lumyth-backup.timer >/dev/null

echo "== nginx"
cp deploy/nginx-lumyth.conf /etc/nginx/sites-available/lumyth
ln -sf /etc/nginx/sites-available/lumyth /etc/nginx/sites-enabled/lumyth
nginx -t && systemctl reload nginx

echo "== https"
if [ ! -d "/etc/letsencrypt/live/$DOMAIN" ]; then
  certbot --nginx -d "$DOMAIN" -d "www.$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect
else
  certbot install --nginx --cert-name "$DOMAIN" --redirect --non-interactive || true
  systemctl reload nginx
fi

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 'Nginx Full' >/dev/null; fi

sleep 2
systemctl --no-pager --lines=5 status lumyth || true
echo
grep -q '^DESK_PASSWORD=[^[:space:]]' .env || echo "NEXT: set DESK_PASSWORD in $APP/.env (sudo nano $APP/.env), then: sudo systemctl restart lumyth"
echo "Done: https://$DOMAIN"
