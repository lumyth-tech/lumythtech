#!/usr/bin/env bash
# Restore Lumyth data from a backup archive.
#   sudo /opt/lumyth/deploy/restore.sh /var/backups/lumyth/lumyth-YYYYMMDD-HHMMSS.tgz [--with-env]
# The current data/ is kept as data.before-restore-<time> first, so a restore can be undone.
# .env is only restored with --with-env (for a rebuilt server).
set -euo pipefail
APP=/opt/lumyth
ARCHIVE=${1:?usage: restore.sh <archive.tgz> [--with-env]}
WITH_ENV=${2:-}
[ -f "$ARCHIVE" ] || { echo "no such archive: $ARCHIVE"; exit 1; }
tar -tzf "$ARCHIVE" >/dev/null

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
tar -xzf "$ARCHIVE" -C "$TMP"
[ -d "$TMP/data" ] || { echo "archive has no data/ folder"; exit 1; }

systemctl stop lumyth
STAMP=$(date -u +%Y%m%d-%H%M%S)
[ -d "$APP/data" ] && mv "$APP/data" "$APP/data.before-restore-$STAMP"
cp -a "$TMP/data" "$APP/data"
if [ "$WITH_ENV" = "--with-env" ] && [ -f "$TMP/.env" ]; then
  [ -f "$APP/.env" ] && cp -a "$APP/.env" "$APP/.env.before-restore-$STAMP"
  cp -a "$TMP/.env" "$APP/.env"; chmod 600 "$APP/.env"
fi
chown -R lumyth:lumyth "$APP/data" "$APP/.env" 2>/dev/null || true
systemctl start lumyth
echo "restored $ARCHIVE (previous data kept in $APP/data.before-restore-$STAMP)"
