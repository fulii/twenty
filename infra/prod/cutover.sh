#!/usr/bin/env bash
# The steps of moving prod from zombie to oci-arm, and back; the runbook is
# infra/README.md, Cutover. A person runs it, with KUBECONFIG and
# CM_CLUSTER_NAMESPACE for zombie's namespace and SSH to oci-arm (their own key,
# or SSH_PRIVATE_KEY).
#   infra/prod/cutover.sh check     both run the same image and answer; nothing changes
#   infra/prod/cutover.sh freeze    deploys to oci-arm held; zombie's server and worker to zero
#   infra/prod/cutover.sh copy      zombie's database (a dump kept here) and attachments into oci-arm, which starts on them
#   infra/prod/cutover.sh standby   zombie's database and Redis to zero too; deploys to oci-arm go on
#   infra/prod/cutover.sh back      oci-arm's data set aside (a dump kept here), zombie's four parts back up
set -euo pipefail
cd "$(dirname "$0")"
. ../lib.sh
need KUBECONFIG CM_CLUSTER_NAMESPACE
ssh_ready
lock=$dir/cutover.lock
fail() {
  echo "FAIL  $*" >&2
  exit 1
}

replicas() {
  k get "$1" -o jsonpath='{.spec.replicas}'
}

zombie_image() {
  k get deployment twenty-server -o jsonpath='{.spec.template.spec.containers[0].image}'
}

case ${1:-} in
check)
  zombie=$(zombie_image)
  oci=$(host_running) || fail "oci-arm's server does not run"
  echo "      zombie's server: ${zombie##*/} at $(replicas deployment/twenty-server) replicas"
  echo "      oci-arm's server: $oci"
  [[ ${zombie##*:} == "${oci#twenty:}" ]] ||
    fail "they run different commits: let the newest merge ship to both before the cutover"
  curl -fsS --max-time 20 -o /dev/null "http://$listen/twenty/healthz" || fail "http://$listen/twenty/healthz does not answer here"
  echo "ok    both run ${oci#twenty:}, and oci-arm answers at http://$listen/twenty"
  ;;
freeze)
  on_host "sudo -n touch $lock"
  echo "ok    $lock holds deploys to oci-arm"
  k scale deployment/twenty-server deployment/twenty-worker --replicas=0 >/dev/null
  selector='app.kubernetes.io/name in (twenty-server,twenty-worker)'
  # kubectl wait fails when no pod is left to wait for.
  k wait --for=delete pod --selector "$selector" --timeout=300s >/dev/null 2>&1 ||
    [[ -z $(k get pods --selector "$selector" -o name) ]] || fail "zombie's server or worker pods did not stop"
  echo "ok    zombie's server and worker are at zero replicas: nothing writes to its database"
  ;;
copy)
  on_host "sudo -n test -e $lock" || fail "no $lock on oci-arm: run freeze first"
  [[ $(replicas deployment/twenty-server) == 0 && $(replicas deployment/twenty-worker) == 0 ]] ||
    fail "zombie's server or worker is not at zero replicas: run freeze first"
  on_host "$compose stop server worker backup" >/dev/null
  echo "ok    oci-arm's server, worker and backup are stopped"

  dump=$PWD/twenty-zombie-$(date -u +%Y%m%dT%H%M%SZ).dump
  k exec twenty-db-0 -c postgres -- pg_dump -U twenty -Fc twenty >"$dump"
  [[ -s $dump ]] || fail "zombie's database gave an empty dump"
  echo "ok    zombie's database is in $dump ($(wc -c <"$dump") bytes)"

  # A new database, not --clean: oci-arm's own before the cutover had other objects.
  on_host "$compose exec -T db psql -v ON_ERROR_STOP=1 -U twenty -d postgres -c 'DROP DATABASE IF EXISTS twenty WITH (FORCE)' -c 'CREATE DATABASE twenty OWNER twenty'" >/dev/null
  on_host "$compose exec -T db pg_restore -U twenty -d twenty --exit-on-error" <"$dump"
  echo "ok    oci-arm's database is zombie's"

  pod_up storage
  host_script "$dir" <<'SCRIPT'
find "$1/storage" -mindepth 1 -delete
SCRIPT
  k exec storage -- tar -C /storage -cf - . | on_host "sudo -n tar -C $dir/storage -xf - && sudo -n chown -R 1000:1000 $dir/storage"
  pod_down storage
  echo "ok    oci-arm's attachments are zombie's ($(on_host "sudo -n du -sh $dir/storage" | cut -f1))"

  on_host "$compose up --detach --wait --wait-timeout 900" >/dev/null || {
    on_host "$compose ps --all; $compose logs --no-color --tail 40 server worker" >&2
    fail "oci-arm's stack did not come up on zombie's data"
  }
  echo "ok    oci-arm runs on zombie's data. Next: validate.sh, then famiglia's upstream (infra/README.md, Cutover)"
  ;;
standby)
  [[ $(replicas deployment/twenty-server) == 0 ]] || fail "zombie's server is not at zero replicas"
  k scale statefulset/twenty-db deployment/twenty-redis --replicas=0 >/dev/null
  echo "ok    zombie's database and Redis are at zero replicas; their claims keep the data"
  on_host "sudo -n rm -f $lock"
  echo "ok    deploys to oci-arm go on: oci-arm serves prod"
  ;;
back)
  on_host "sudo -n touch $lock"
  dump=$PWD/twenty-oci-arm-$(date -u +%Y%m%dT%H%M%SZ).dump
  on_host "$compose stop server worker backup" >/dev/null
  on_host "$compose exec -T db pg_dump -U twenty -Fc twenty" >"$dump"
  echo "ok    oci-arm's database is in $dump: what changed there since the cutover, restored by hand if wanted"
  # Set aside, not deleted: the next deploy starts oci-arm on an empty database.
  host_script "$dir" "$compose" <<'SCRIPT'
set -e
$2 down
aside=$1/set-aside-$(date -u +%Y%m%dT%H%M%SZ)
mkdir "$aside"
mv "$1/postgres" "$1/storage" "$aside/"
echo "ok    oci-arm's data is in $aside"
SCRIPT
  k scale statefulset/twenty-db deployment/twenty-redis --replicas=1 >/dev/null
  k rollout status statefulset/twenty-db --timeout=300s >/dev/null
  k rollout status deployment/twenty-redis --timeout=300s >/dev/null
  k scale deployment/twenty-server deployment/twenty-worker --replicas=1 >/dev/null
  k rollout status deployment/twenty-server --timeout=900s >/dev/null
  k rollout status deployment/twenty-worker --timeout=300s >/dev/null
  echo "ok    zombie serves again at $(zombie_image). Next: famiglia's upstream back to zombie's Service"
  on_host "sudo -n rm -f $lock"
  ;;
*)
  sed -n '6,10p' "$0" >&2
  exit 2
  ;;
esac
