#!/usr/bin/env bash
# lib.sh against fakes of kubectl, the registry and Twenty, asking no cluster
# and no host.
set -euo pipefail
infra=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# OAuth modes are checked without contacting Google or running a deployment.
check_google() (
  unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET TWENTY_GOOGLE_MESSAGING_ONLY
  . "$infra/lib.sh"
  [[ $(google_modes) == $'gmail_enabled=false\nauth_google_enabled=false\nauth_password_enabled=true' ]]
  GOOGLE_CLIENT_ID=fixture
  ! google_modes >/dev/null 2>&1 || exit 1
  GOOGLE_CLIENT_SECRET=fixture
  [[ $(google_modes) == $'gmail_enabled=true\nauth_google_enabled=true\nauth_password_enabled=false' ]]
  TWENTY_GOOGLE_MESSAGING_ONLY=true
  [[ $(google_modes) == $'gmail_enabled=true\nauth_google_enabled=false\nauth_password_enabled=true' ]]
)
check_google

# The fake answers from the files of $FAKE and writes every call to $FAKE/calls.
mkdir "$work/bin"
cat >"$work/bin/kubectl" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 != --namespace ]] || shift 2
echo "$*" >>"$FAKE/calls"
case "$1 $2" in
"rollout status")
  name=${3#deployment/}
  for _ in $(seq "$(cat "$FAKE/timeout")"); do
    [[ ! -f $FAKE/$name.ready ]] || { echo "deployment \"$name\" successfully rolled out"; exit 0; }
    sleep 0.1
  done
  echo "error: timed out waiting for the condition on deployments/$name" >&2
  exit 1 ;;
"rollout undo") ;;
"get deployment") cat "$FAKE/$3.deployment" ;;
"get replicasets,pods") jq -s '{kind: "List", items: .}' "$FAKE/${4#app.kubernetes.io/name=}.items" ;;
"logs "*) echo "the logs of $2" ;;
*) echo "unexpected: kubectl $*" >&2; exit 1 ;;
esac
FAKE
chmod +x "$work/bin/kubectl"

# deployment <name> <generation> <observed generation> <revision>
deployment() {
  jq -n --arg name "$1" --argjson generation "$2" --argjson observed "$3" --arg revision "$4" '{
    kind: "Deployment",
    metadata: {name: $name, generation: $generation, annotations: {"deployment.kubernetes.io/revision": $revision}},
    status: {observedGeneration: $observed}}' >"$FAKE/$1.deployment"
}

# replicaset <deployment> <revision> <pod-template-hash>
replicaset() {
  jq -n --arg deployment "$1" --arg revision "$2" --arg hash "$3" '{
    kind: "ReplicaSet",
    metadata: {name: "\($deployment)-\($hash)", labels: {"pod-template-hash": $hash},
      annotations: {"deployment.kubernetes.io/revision": $revision},
      ownerReferences: [{kind: "Deployment", name: $deployment}]}}' >>"$FAKE/$1.items"
}

# pod <deployment> <pod-template-hash> <restarts> [waiting reason] [init]: one
# container, running unless a reason is given, an init container's with "init".
pod() {
  jq -n --arg deployment "$1" --arg hash "$2" --argjson restarts "$3" --arg reason "${4:-}" --arg init "${5:-}" '
    {restartCount: $restarts, state: (if $reason == "" then {running: {}} else {waiting: {reason: $reason, message: "back-off"}} end)} as $status
    | {kind: "Pod",
      metadata: {name: "\($deployment)-\($hash)-abcde", labels: {"pod-template-hash": $hash}},
      status: (if $init == "" then {containerStatuses: [$status]} else {initContainerStatuses: [$status]} end)}' \
    >>"$FAKE/$1.items"
}

# A release: twenty-server and twenty-worker at revision 2 (hash new), seen by
# the controller, with revision 1 (hash old) still around; both become ready.
scenario() {
  FAKE=$work/$1
  mkdir "$FAKE"
  : >"$FAKE/calls"
  echo 300 >"$FAKE/timeout"
  for name in twenty-server twenty-worker; do
    deployment "$name" 2 2 2
    replicaset "$name" 1 old
    replicaset "$name" 2 new
    touch "$FAKE/$name.ready"
  done
}

failures=0
# expect <exit status> <at most seconds> <text the output has>...
expect() {
  local status=0 began=$SECONDS want=$1 seconds=$2 text
  shift 2
  # Short polls: sleep is lib.sh's own, the fake's runs as it is.
  FAKE=$FAKE PATH="$work/bin:$PATH" CM_CLUSTER_NAMESPACE=test bash -c '
    sleep() { command sleep 0.1; }
    . "$1/lib.sh"
    roll 900 twenty-server twenty-worker' roll "$infra" >"$FAKE/output" 2>&1 || status=$?
  cat "$FAKE/calls" >>"$FAKE/output"
  local problem=
  [[ $status == "$want" ]] || problem+=" exited $status, not $want;"
  ((SECONDS - began <= seconds)) || problem+=" took $((SECONDS - began)) s, more than $seconds;"
  for text in "$@"; do
    grep -Fq -- "$text" "$FAKE/output" || problem+=" no '$text';"
  done
  if [[ -n $problem ]]; then
    failures=$((failures + 1))
    echo "FAIL  $(basename "$FAKE"):$problem" >&2
    sed 's/^/      /' "$FAKE/output" >&2
  else
    echo "ok    $(basename "$FAKE")"
  fi
}

# refute <text the output of the last expect does not have>
refute() {
  ! grep -Fq -- "$1" "$FAKE/output" || {
    failures=$((failures + 1))
    echo "FAIL  $(basename "$FAKE"): '$1'" >&2
  }
}

scenario healthy
pod twenty-server new 0
pod twenty-worker new 0
expect 0 10 'deployment "twenty-server" successfully rolled out' 'deployment "twenty-worker" successfully rolled out'
refute 'rollout undo'

scenario crash-loop
rm "$FAKE/twenty-server.ready"
pod twenty-server new 2 CrashLoopBackOff
expect 1 10 'twenty-server-new-abcde is in CrashLoopBackOff' 'the logs of pod/twenty-server-new-abcde' \
  'rollout undo deployment/twenty-server deployment/twenty-worker'

scenario image-pull
rm "$FAKE/twenty-worker.ready"
pod twenty-server new 0
pod twenty-worker new 0 ImagePullBackOff
expect 1 10 'deployment "twenty-server" successfully rolled out' 'twenty-worker-new-abcde is in ImagePullBackOff' \
  'rollout undo deployment/twenty-server deployment/twenty-worker'

scenario container-config
rm "$FAKE/twenty-server.ready"
pod twenty-server new 0 CreateContainerConfigError init
expect 1 10 'twenty-server-new-abcde is in CreateContainerConfigError'

# One restart is not yet a crash loop: the rollout times out as it would.
scenario one-restart
rm "$FAKE/twenty-server.ready"
echo 10 >"$FAKE/timeout"
pod twenty-server new 1 CrashLoopBackOff
expect 1 10 'twenty-server did not become ready. What its pods said' 'rollout undo deployment/twenty-server'
refute 'is in CrashLoopBackOff'

# A crash-looping pod of the previous release does not stop the new one.
scenario previous-release
pod twenty-server old 5 CrashLoopBackOff
pod twenty-server new 0
expect 0 10 'deployment "twenty-server" successfully rolled out'

# Before the controller sees the new spec, the revision is the previous one's.
scenario not-yet-observed
deployment twenty-server 3 2 1
pod twenty-server old 5 CrashLoopBackOff
expect 0 10 'deployment "twenty-server" successfully rolled out'


# ---- oci-arm and the cutover -------------------------------------------------

# check <name> <bash run with lib.sh sourced, the fakes first on PATH>
check() {
  local name=$1 output=$work/$1.output
  if FAKE=$work/$1 PATH="$work/bin:$PATH" CM_CLUSTER_NAMESPACE=test bash -c 'set -euo pipefail; . "$1/lib.sh"; eval "$2"' check "$infra" "$2" >"$output" 2>&1; then
    echo "ok    $name"
  else
    failures=$((failures + 1))
    echo "FAIL  $name" >&2
    sed 's/^/      /' "$output" >&2
  fi
}

# Zombie serves prod until its server is at zero replicas; a cluster that does
# not answer stops the run rather than guessing.
cat >"$work/bin/kubectl" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 != --namespace ]] || shift 2
[[ -f $FAKE/replicas ]] || { echo "The connection to the server was refused" >&2; exit 1; }
cat "$FAKE/replicas"
FAKE
mkdir "$work/live" "$work/standby" "$work/first" "$work/no-cluster"
echo 1 >"$work/live/replicas"
echo 0 >"$work/standby/replicas"
: >"$work/first/replicas"
check live 'zombie_live'
check standby '! zombie_live'
check first 'zombie_live'
check no-cluster '! (zombie_live) && [[ $( (zombie_live) 2>&1) == *"FAIL  the cluster does not say"* ]]'

# The stack's .env holds every variable compose.yaml requires, each quoted as
# it is; a value an env file cannot hold stops it.
check stack-env '
  TWENTY_APP_SECRET=app TWENTY_DB_PASSWORD=db TWENTY_TRUSTED_PROXY_SECRET='\''p$x'\'' TWENTY_BACKUP_AGE_RECIPIENT=age1x
  unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET ANTHROPIC_API_KEY
  env=$(stack_env "$(google_modes)" twenty:abc twenty-backup:def)
  grep -Fqx "TRUSTED_PROXY_SECRET='\''p\$x'\''" <<<"$env"
  grep -Fqx "TWENTY_LISTEN='\''$listen'\''" <<<"$env"
  grep -Fqx "GMAIL_ENABLED='\''false'\''" <<<"$env"
  grep -Fqx "AUTH_PASSWORD_ENABLED='\''true'\''" <<<"$env"
  for name in $(grep -oE "\\$\\{[A-Z_]+:\\?" "$infra/prod/oci-arm/compose.yaml" | tr -d "\${:?" | sort -u); do
    grep -q "^$name=" <<<"$env" || { echo "compose.yaml requires $name, which .env lacks"; exit 1; }
  done
  [[ -z $(ai_env) ]]
  ANTHROPIC_API_KEY=key
  [[ $(ai_env) == "ANTHROPIC_API_KEY='\''key'\''" ]]
  TWENTY_APP_SECRET="a'\''b"
  ! stack_env "$(google_modes)" twenty:abc twenty-backup:def >/dev/null 2>&1'

# Of the registry's images, zombie's and oci-arm's of the newest three commits
# stay, and the one zombie's server names after the cutover.
mkdir "$work/prune"
check prune '
  c() { printf "%040d" "$1"; }
  git() { for n in 6 5 4 3 2 1; do c $n; echo; done; }
  inside() {
    case "$*" in
      *tags/list*) printf "{\"name\":\"x/twenty\",\"tags\":[\"%s\",\"%s-arm64\",\"%s-arm64\",\"%s-arm64\",\"%s-arm64\",\"%s\",\"%s-arm64\",\"buildcache\"]}" \
        "$(c 1)" "$(c 1)" "$(c 2)" "$(c 3)" "$(c 4)" "$(c 5)" "$(c 6)" ;;
      *DELETE*) echo "${*: -1}" | sed "s|.*/||" >>"$FAKE/deleted" ;;
    esac
  }
  CM_CLUSTER_REGISTRY=registry.invalid/x
  : >"$FAKE/deleted"
  prune_images "$(c 6)" "$(c 1)" >/dev/null
  [[ $(sort "$FAKE/deleted") == "$(printf "%s\n" "$(c 1)-arm64" "$(c 2)-arm64" "$(c 3)-arm64")" ]] || { cat "$FAKE/deleted"; exit 1; }
  : >"$FAKE/deleted"
  ! prune_images "$(c 9)" && [[ ! -s $FAKE/deleted ]]'

# Zombie's images are pruned as soon as its release is live, before anything
# on oci-arm can stop the run.
check prune-before-oci-arm '
  deploy=$infra/prod/deploy.sh
  first_prune=$(grep -n "^ *prune_images " "$deploy" | head -n 1 | cut -d: -f1)
  oci_arm=$(grep -n "^need SSH_PRIVATE_KEY" "$deploy" | cut -d: -f1)
  live=$(grep -n "is live on zombie" "$deploy" | cut -d: -f1)
  [[ -n $first_prune && -n $oci_arm && $live -lt $first_prune && $first_prune -lt $oci_arm ]]'

# An image reaches oci-arm from the builder, streamed into docker load: neither
# this run nor oci-arm asks the registry, and a registry that does not answer
# stops it before anything is streamed.
mkdir "$work/ship" "$work/ship-no-registry"
ship_fakes='
  started=" builder"
  sleep() { :; }
  on_host() {
    echo "on_host $*" >>"$FAKE/calls"
    case "$*" in
      *"docker image inspect twenty:abc >/dev/null 2>&1") return 1 ;;
      *"docker load"*) [[ $(cat) == "image of registry.invalid/x/twenty:abc-arm64 as twenty:abc" ]] ;;
    esac
  }
  k() {
    echo "k $*" >>"$FAKE/calls"
    [[ $1 == exec && $2 == builder ]] && printf "image of %s as %s" "${*: -2:1}" "${*: -1}"
  }
  inside() { echo "inside $*" >>"$FAKE/calls"; [[ ! -f $FAKE/no-registry ]]; }
  ssh() { echo "ssh $*" >>"$FAKE/calls"; return 1; }
  : >"$FAKE/calls"'
touch "$work/ship-no-registry/no-registry"
check ship "$ship_fakes"'
  ship_image registry.invalid/x/twenty:abc-arm64 twenty:abc
  grep -q "^inside curl .*http://registry.invalid/v2/x/twenty/manifests/abc-arm64$" "$FAKE/calls"
  grep -q "^k exec builder " "$FAKE/calls" && grep -Fq -- "--opt platform=linux/arm64" "$FAKE/calls"
  ! grep -q "^ssh " "$FAKE/calls"'
check ship-no-registry "$ship_fakes"'
  ! ship_image registry.invalid/x/twenty:abc-arm64 twenty:abc 2>"$FAKE/err"
  grep -Fq "the registry does not answer for registry.invalid/x/twenty:abc-arm64" "$FAKE/err"
  ! grep -q "^k exec builder" "$FAKE/calls"'

# A signed-in read against a fake Twenty that answers as the real one would,
# and checks what it is sent. Credentials never reach a command line.
cat >"$work/bin/curl" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
echo "$*" >>"$FAKE/calls"
in=$( [[ " $* " == *" @- "* ]] && cat || true)
url=${*: -1}
case $url in
*/metadata)
  case $in in
  *checkUserExists*) jq -nc --argjson member "$(cat "$FAKE/member")" '{data: {checkUserExists: {exists: $member, availableWorkspacesCount: (if $member then 1 else 0 end)}}}' ;;
  *'"token":"login-token"'*) printf 'HTTP/1.1 200 OK\r\nSet-Cookie: __Host-twenty-session=session; Path=/; HttpOnly; Secure\r\n\r\n{"data":{"getAuthTokensFromLoginToken":{"__typename":"AuthTokens"}}}' ;;
  *) [[ $in == *'Cookie: __Host-twenty-session=session'* && $* == *signOut* ]] && echo '{"data":{"signOut":true}}' ;;
  esac ;;
*/auth/trusted-proxy)
  [[ $in == *$'X-Famiglia-User: member@example.invalid\nX-Famiglia-Key: proxy-secret'* ]] || exit 0
  echo "member" >>"$FAKE/signed-in"
  printf 'https://fam.fuli.dev/twenty/verify?loginToken=login-token' ;;
*/graphql)
  [[ $in == *$'Cookie: __Host-twenty-session=session\nOrigin: http://twenty.invalid:3000\n'* ]] && echo '{"data":{"workspaceMembers":{"totalCount":4}}}' ;;
esac
FAKE
chmod +x "$work/bin/curl"
mkdir "$work/member" "$work/stranger"
echo true >"$work/member/member"
echo false >"$work/stranger/member"
read_as_validate='TWENTY_VALIDATE_USER=member@example.invalid TWENTY_TRUSTED_PROXY_SECRET=proxy-secret signed_in_read http://twenty.invalid:3000/twenty curl'
check member "
  out=\$($read_as_validate 2>&1)
  grep -Fq 'the workspace has 4 members' <<<\"\$out\"
  if grep -Fq 'not signed out' <<<\"\$out\"; then exit 1; fi
  if grep -Eq 'proxy-secret|login-token|session=' \"\$FAKE/calls\"; then exit 1; fi"
check stranger "
  if $read_as_validate >/dev/null 2>&1; then exit 1; fi
  [[ ! -e \$FAKE/signed-in ]]"

# oci-arm runs the Postgres and Redis zombie runs, and backs up with that Postgres.
check pins '
  for repo in postgres redis; do
    zombie=$(grep -oE "docker.io/library/$repo:[^ ]+" "$infra/prod/k8s/twenty.yaml" | sort -u)
    [[ -n $zombie && $(grep -oE "docker.io/library/$repo:[^ ]+" "$infra/prod/oci-arm/compose.yaml") == "$zombie" ]]
  done
  grep -Fqx "FROM $(grep -oE "docker.io/library/postgres:[^ ]+" "$infra/prod/oci-arm/compose.yaml")" "$infra/prod/oci-arm/backup.Dockerfile"'

if sh -n "$infra/prod/oci-arm/backup.sh"; then echo "ok    sh -n backup.sh"; else failures=$((failures + 1)); fi

((failures == 0)) || { echo "$failures of lib.sh's tests failed" >&2; exit 1; }
