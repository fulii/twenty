#!/usr/bin/env bash
# Deploys one commit to prod: to zombie while it serves prod (lib.sh,
# zombie_live), then to oci-arm's compose stack over SSH, each after a dump of
# its database under the image before. Safe to run again (infra/README.md).
# CodingMonkey's ship stage runs it with CM_SHA after every merge to main.
set -euo pipefail
cd "$(dirname "$0")"
. ../lib.sh
need CM_SHA KUBECONFIG CM_CLUSTER_NAMESPACE CM_CLUSTER_REGISTRY
need TWENTY_APP_SECRET TWENTY_DB_PASSWORD TWENTY_TRUSTED_PROXY_SECRET
google_flags=$(google_modes)
pod_up client
tags=$(image_tags)

if zombie_live; then
  if grep -Fqx "$CM_SHA" <<<"$tags"; then
    echo "ok    the registry has $(image)"
  else
    build "$CM_SHA" "$(image)"
  fi

  # Workspace secrets into the Secret, on stdin and never on a command line.
  written=$({
    printf 'app_secret=%s\n' "$TWENTY_APP_SECRET"
    printf 'db_password=%s\n' "$TWENTY_DB_PASSWORD"
    printf 'db_url=postgres://twenty:%s@twenty-db:5432/twenty\n' "$TWENTY_DB_PASSWORD"
    printf 'trusted_proxy_secret=%s\n' "$TWENTY_TRUSTED_PROXY_SECRET"
    printf 'google_client_id=%s\ngoogle_client_secret=%s\n' "${GOOGLE_CLIENT_ID:-}" "${GOOGLE_CLIENT_SECRET:-}"
    printf '%s\n' "$google_flags"
    # Only when set: Twenty treats an empty key as a configured one.
    [[ -z ${ANTHROPIC_API_KEY:-} ]] || printf 'anthropic_api_key=%s\n' "$ANTHROPIC_API_KEY"
  } | k create secret generic twenty --from-env-file=/dev/stdin --dry-run=client -o yaml | k apply -f -)

  # The server migrates the database as it starts, and a migration is not undone
  # by rolling back: a new image starts only after a dump named after the running
  # one. Never overwritten: a retry finds a database the failed roll migrated.
  running=$(k get deployment twenty-server -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null) || running=
  if [[ -n $running && $running != "$(image)" ]]; then
    k exec twenty-db-0 -c postgres -- sh -c '
      set -e
      cd /var/lib/postgresql/data
      if [ ! -f "before-$1.dump" ]; then
        pg_dump -U twenty -Fc twenty > "before-$1.dump.part" || { rm -f "before-$1.dump.part"; exit 1; }
        mv "before-$1.dump.part" "before-$1.dump"
      fi
      ls -1t before-*.dump | tail -n +4 | xargs -r rm -- || echo "Older dumps were not removed." >&2' sh "${running##*:}"
    echo "ok    the database of $running is in before-${running##*:}.dump"
  fi

  manifest twenty | k apply -f - >/dev/null
  # A pod reads the Secret as it starts.
  [[ $written != *configured* || $running != "$(image)" ]] ||
    k rollout restart deployment/twenty-server deployment/twenty-worker >/dev/null

  # Migrations run before the server listens: its startup probe allows 10 minutes.
  roll 900 twenty-server twenty-worker
  echo "ok    $(image) is live on zombie"
  zombie_image=$(image)
else
  # Zombie keeps its last image and its data as the way back: nothing here
  # touches it, and its image is never pruned.
  zombie_image=$(k get deployment twenty-server -o jsonpath='{.spec.template.spec.containers[0].image}')
  echo "ok    zombie's twenty-server is at zero replicas: oci-arm serves prod, zombie stays at ${zombie_image##*:}"
fi

# ---- oci-arm ----------------------------------------------------------------

need SSH_PRIVATE_KEY RCLONE_CONFIG TWENTY_BACKUP_AGE_RECIPIENT
ssh_ready
on_host "sudo -n docker compose version >/dev/null" || {
  echo "FAIL  $ssh_user@$ssh_host does not answer over SSH, or has no Docker Compose for sudo -n" >&2
  exit 1
}
if on_host "sudo -n test -e $dir/cutover.lock"; then
  echo "FAIL  a cutover holds $dir/cutover.lock on oci-arm (infra/README.md, Cutover): nothing is deployed there until it ends" >&2
  exit 1
fi

if grep -Fqx "$CM_SHA-arm64" <<<"$tags"; then
  echo "ok    the registry has $(arm_image)"
else
  build "$CM_SHA" "$(arm_image)" linux/arm64
fi
backup_image=$CM_CLUSTER_REGISTRY/twenty-backup:$(backup_tag "$CM_SHA")
if inside curl -fsS --max-time 30 -o /dev/null \
  -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' \
  "http://${CM_CLUSTER_REGISTRY%%/*}/v2/${CM_CLUSTER_REGISTRY#*/}/twenty-backup/manifests/$(backup_tag "$CM_SHA")"; then
  echo "ok    the registry has $backup_image"
else
  build_backup "$CM_SHA" "$backup_image"
fi
pod_down builder

ship_image "$(arm_image)" "twenty:$CM_SHA"
ship_image "$backup_image" "twenty-backup:$(backup_tag "$CM_SHA")"

# The stack's directories, 0700.
host_script "$dir" <<'SCRIPT'
set -e
umask 077
mkdir -p "$1/postgres" "$1/backups" "$1/before" "$1/storage"
chmod 0700 "$1"
# The server and the worker run as 1000 (the image's USER).
chown 1000:1000 "$1/storage"
SCRIPT
# The image the server runs, read under the files that started it.
before=$(host_running) || before=

# As on zombie: a new image starts only after a dump of the database under the
# running one, in before/ (the newest three kept).
if [[ -n $before && $before != "twenty:$CM_SHA" ]]; then
  host_script "$dir" "${before##*:}" "$compose" <<'SCRIPT'
set -e
cd "$1/before"
if [ ! -f "before-$2.dump" ]; then
  $3 exec -T db pg_dump -U twenty -Fc twenty >"before-$2.dump.part" || { rm -f "before-$2.dump.part"; exit 1; }
  mv "before-$2.dump.part" "before-$2.dump"
fi
ls -1t before-*.dump | tail -n +4 | xargs -r rm --
SCRIPT
  echo "ok    oci-arm's database under $before is in $dir/before/before-${before##*:}.dump"
fi

# The stack's files: compose.yaml and backup.sh as committed; .env, ai.env and
# rclone.conf from the workspace secrets, on stdin, 0600. Made in full before a
# file is written: a refused value leaves the old files.
env=$(stack_env "$google_flags" "twenty:$CM_SHA" "twenty-backup:$(backup_tag "$CM_SHA")")
ai=$(ai_env)
on_host "sudo -n tee $dir/compose.yaml >/dev/null" <oci-arm/compose.yaml
on_host "sudo -n tee $dir/backup.sh >/dev/null" <oci-arm/backup.sh
printf '%s\n' "$ai" | put_file ai.env
printf '%s\n' "$RCLONE_CONFIG" | put_file rclone.conf
printf '%s\n' "$env" | put_file .env
# Migrations run before the server listens: its healthcheck allows 10 minutes.
if ! on_host "$compose up --detach --wait --wait-timeout 900 --remove-orphans"; then
  echo "The stack on oci-arm did not come up at twenty:$CM_SHA. What it says:" >&2
  on_host "$compose ps --all; $compose logs --no-color --tail 40 server worker" >&2 || echo "(oci-arm did not answer)" >&2
  if [[ -n $before && $before != "twenty:$CM_SHA" ]]; then
    echo "Going back to $before." >&2
    stack_env "$google_flags" "$before" "twenty-backup:$(backup_tag "$CM_SHA")" | put_file .env
    on_host "$compose up --detach --wait --wait-timeout 900" >&2 || echo "$before did not come up either." >&2
  fi
  exit 1
fi
echo "ok    twenty:$CM_SHA is live on oci-arm, at $listen"

# The newest three of Twenty's images stay on oci-arm, and the backup's in use.
host_script "twenty:$CM_SHA" "twenty-backup:$(backup_tag "$CM_SHA")" <<'SCRIPT' || echo "Not every older image was removed from oci-arm." >&2
set -eo pipefail
docker image ls twenty --format '{{.Repository}}:{{.Tag}}' | { grep -Fvx "$1" || :; } | tail -n +3 | xargs -r docker image rm >/dev/null
docker image ls twenty-backup --format '{{.Repository}}:{{.Tag}}' | { grep -Fvx "$2" || :; } | xargs -r docker image rm >/dev/null
SCRIPT

prune_images "$CM_SHA" "${zombie_image##*:}" || echo "Not every image beyond the newest three was removed." >&2
