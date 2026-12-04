#!/usr/bin/env bash
# Restores the newest backup of gdrive:backups/twenty (or the one named) into a
# scratch Postgres on oci-arm, and checks it holds a workspace and users.
# Decrypted here, where the identity stays; restored in a container with no
# network, in memory, removed when it ends.
#   AGE_IDENTITY=~/.config/age/twenty.txt infra/prod/restore-test.sh [twenty-<time>.dump.age]
# Needs rclone with the remote gdrive (RCLONE_CONFIG may name its config), age,
# and SSH to oci-arm (their own key, or SSH_PRIVATE_KEY).
set -euo pipefail
cd "$(dirname "$0")"
. ../lib.sh
need AGE_IDENTITY
ssh_ready
postgres=$(sed -n 's/^ *image: \(docker.io\/library\/postgres:.*\)$/\1/p' oci-arm/compose.yaml)

object=${1:-$(rclone lsf --include 'twenty-*.dump.age' "$backup_remote" | sort | tail -n 1)}
[[ -n $object ]] || {
  echo "FAIL  $backup_remote has no backup" >&2
  exit 1
}
echo "      restoring $backup_remote/$object"

# In the container: a database of its own, the dump restored, what it holds.
restore='
initdb -D /scratch/data -U twenty --auth=trust >/dev/null
pg_ctl -D /scratch/data -o "-c listen_addresses= -k /scratch" -l /scratch/log -w start >/dev/null
pg_restore -h /scratch -U twenty -d postgres --create --exit-on-error
echo "workspaces $(psql -h /scratch -U twenty -d twenty -tAc "SELECT count(*) FROM core.workspace")"
echo "users $(psql -h /scratch -U twenty -d twenty -tAc "SELECT count(*) FROM core.\"user\"")"
'
rclone cat "$backup_remote/$object" | age -d -i "$AGE_IDENTITY" |
  on_host "sudo -n docker run --rm -i --network none --tmpfs /scratch:uid=999,gid=999 --user postgres $postgres sh -ec $(printf '%q' "$restore")" |
  tee /dev/stderr | awk '$2 < 1 { bad = 1 } END { exit bad }' || {
  echo "FAIL  $object did not restore into a database with a workspace and its users" >&2
  exit 1
}
echo "ok    $object restores: a workspace and its users are in it"
