#!/usr/bin/env bash
# Daily Lumyth backup: data/ (sign-ups, accounts, workspaces, rules, session key) and .env (the keys).
# Archives go to /var/backups/lumyth, readable by root only; the last KEEP_DAYS days are kept.
# Run by lumyth-backup.timer every night; run by hand with: sudo /opt/lumyth/deploy/backup.sh
set -euo pipefail
APP=/opt/lumyth
DEST=/var/backups/lumyth
KEEP_DAYS=${KEEP_DAYS:-14}

umask 077
mkdir -p "$DEST" && chmod 700 "$DEST"
STAMP=$(date -u +%Y%m%d-%H%M%S)
OUT="$DEST/lumyth-$STAMP.tgz"
FILES=(data); [ -f "$APP/.env" ] && FILES+=(.env)

tar -czf "$OUT.tmp" -C "$APP" "${FILES[@]}"
tar -tzf "$OUT.tmp" >/dev/null          # refuse to keep an archive that does not read back
mv "$OUT.tmp" "$OUT"
ln -sfn "$OUT" "$DEST/latest.tgz"
find "$DEST" -maxdepth 1 -name 'lumyth-*.tgz' -mtime +"$KEEP_DAYS" -delete
echo "backup ok: $OUT ($(du -h "$OUT" | cut -f1))"
