#!/bin/sh
# compose.yaml's backup: daily at 01:30 UTC a pg_dump into /backups (the newest
# 7 kept), named once pg_restore reads it back, age-encrypted to AGE_RECIPIENT
# and copied to BACKUP_REMOTE (30 days kept). No workspace yet: no backup.
#   backup.sh          the daily loop
#   backup.sh once     one backup now: docker compose exec backup sh /backup.sh once
set -eu

if [ "${1:-}" != once ]; then
  while :; do
    # Until the next 01:30 UTC (5400 s into the day).
    sleep $(((5400 - $(date +%s) % 86400 + 86400) % 86400 + 1))
    # Its own process: `set -e` does not hold in the left side of `||`.
    sh "$0" once || echo "$(date -u +%FT%TZ) FAIL  the backup did not finish; the next is tomorrow" >&2
  done
fi

if [ "$(psql -tAc 'SELECT count(*) FROM core.workspace')" = 0 ]; then
  echo "$(date -u +%FT%TZ) no workspace yet: nothing to back up"
  exit 0
fi
# rclone writes a renewed Drive token back into its config, which is read-only.
RCLONE_CONFIG=$(mktemp)
export RCLONE_CONFIG
trap 'rm -f "$RCLONE_CONFIG" /backups/*.partial' EXIT
cat /rclone.conf >"$RCLONE_CONFIG"

stamp=$(date -u +%Y%m%dT%H%M%SZ)
f=/backups/twenty-$stamp.dump
pg_dump -Fc -f "$f.partial"
pg_restore -l "$f.partial" >/dev/null
mv "$f.partial" "$f"
ls -1 /backups/twenty-*.dump | head -n -7 | xargs -r rm -f

age -r "$AGE_RECIPIENT" -o "$f.age.partial" "$f"
rclone copyto "$f.age.partial" "$BACKUP_REMOTE/twenty-$stamp.dump.age"
rclone delete --min-age 30d --include 'twenty-*.dump.age' "$BACKUP_REMOTE"
echo "$(date -u +%FT%TZ) ok    $BACKUP_REMOTE/twenty-$stamp.dump.age, $(stat -c %s "$f") bytes before encryption"
