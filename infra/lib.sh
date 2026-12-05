# What deploy.sh, validate.sh, render.sh and cutover.sh share. Sourced, never run.
infra=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=prod/oci-arm/host.env
. "$infra/prod/oci-arm/host.env"

# Stops unless every named variable is set. Every input comes from the
# environment: the ship stage hands a step what infra/README.md lists.
need() {
  local name
  for name in "$@"; do
    [[ -n ${!name:-} ]] || {
      echo "$name is not set (infra/README.md)" >&2
      exit 1
    }
  done
}

# Return feature flags only; the OAuth client pair stays on the deployer's stdin.
google_modes() {
  local gmail=false signin=false mode=${TWENTY_GOOGLE_MESSAGING_ONLY:-false}
  [[ $mode == true || $mode == false ]] || { echo 'invalid Google messaging mode' >&2; return 1; }
  if [[ -n ${GOOGLE_CLIENT_ID:-} || -n ${GOOGLE_CLIENT_SECRET:-} ]]; then
    [[ -n ${GOOGLE_CLIENT_ID:-} && -n ${GOOGLE_CLIENT_SECRET:-} ]] || { echo 'provide both Google OAuth client fields' >&2; return 1; }
    gmail=true
    [[ $mode == true ]] || signin=true
  fi
  printf 'gmail_enabled=%s\nauth_google_enabled=%s\nauth_password_enabled=%s\n' "$gmail" "$signin" "$([[ $signin == true ]] && echo false || echo true)"
}

# kubectl, in the one namespace the environment is given.
k() {
  kubectl --namespace "$CM_CLUSTER_NAMESPACE" "$@"
}

# The short-lived pods a run started, and its scratch files (an SSH key among
# them), are removed when it ends, however it ends.
started=
scratch=
finish() {
  local name
  for name in $started; do pod_down "$name"; done
  [[ -z $scratch ]] || rm -rf "$scratch"
}
trap finish EXIT

image() {
  printf '%s\n' "${CM_CLUSTER_REGISTRY:-}/twenty:${CM_SHA:-}"
}

# The commit's linux/arm64 image, for oci-arm: cross-built beside zombie's.
arm_image() {
  printf '%s\n' "${CM_CLUSTER_REGISTRY:-}/twenty:${CM_SHA:-}-arm64"
}

# One file of prod/k8s/ with the commit's image and the registry in it. No
# manifest names a namespace: `k` puts everything into the environment's.
manifest() {
  local registry=${CM_CLUSTER_REGISTRY:-}
  sed -e "s|\${IMAGE}|$(image)|g" -e "s|\${REGISTRY}|${registry%%/*}|g" "$infra/prod/k8s/$1.yaml"
}

# Starts a short-lived pod of prod/k8s/ and waits for it; one a stopped run
# left behind is replaced first.
pod_up() {
  manifest "$1" | k delete -f - --ignore-not-found >/dev/null
  started+=" $1"
  manifest "$1" | k apply -f - >/dev/null
  k wait --for=condition=Ready "pod/$1" --timeout=180s >/dev/null || {
    echo "The $1 pod did not start. What the namespace says:" >&2
    k get events --sort-by=.lastTimestamp 2>&1 | tail -n 15 >&2
    return 1
  }
}

pod_down() {
  manifest "$1" | k delete -f - --ignore-not-found --wait=false >/dev/null 2>&1 || true
  started=${started// $1/}
}

# curl from a pod of the namespace (k8s/client.yaml), where the Services'
# names resolve and the registry answers.
inside() {
  k exec client -- "$@"
}

# ---- the registry -----------------------------------------------------------

registry_api() {
  printf 'http://%s/v2/%s/twenty\n' "${CM_CLUSTER_REGISTRY%%/*}" "${CM_CLUSTER_REGISTRY#*/}"
}

# The image tags of commits the registry has, one a line: <sha> for zombie,
# <sha>-arm64 for oci-arm.
image_tags() {
  inside curl -sS --max-time 30 "$(registry_api)/tags/list" | tr ',[]' '\n\n\n' |
    sed -nE 's/^[[:space:]]*"([0-9a-f]{40}(-arm64)?)"[[:space:]]*$/\1/p'
}

# What packages/twenty-docker/twenty/Dockerfile copies, and nothing else: the
# website, the docs and the e2e tests stay out of the build context.
CONTEXT=(package.json yarn.lock .yarnrc.yml tsconfig.base.json nx.json .yarn
  packages/twenty-docker packages/twenty-ui packages/twenty-shared packages/twenty-front
  packages/twenty-front-component-renderer packages/twenty-sdk packages/twenty-client-sdk
  packages/twenty-emails packages/twenty-server packages/twenty-oxlint-rules)

# Builds Twenty's image of a commit (target `twenty`: server and web app) for
# the builder's own platform (zombie's) or, cross-built, for another, and
# pushes it. An attempt is stopped after 40 minutes, about three times a cold
# build on zombie; there are two.
#   build <sha> <image> [<platform>]
build() {
  local sha=$1 ref=$2 platform=${3:-} version
  version=$(app_version "$sha")
  buildkit "$sha" "$ref" "$platform" packages/twenty-docker/twenty Dockerfile twenty "$version" "${CONTEXT[@]}"
}

# The backup service's image for oci-arm (prod/oci-arm/backup.Dockerfile).
#   build_backup <sha> <image>
build_backup() {
  buildkit "$1" "$2" linux/arm64 infra/prod/oci-arm backup.Dockerfile "" "" infra/prod/oci-arm/backup.Dockerfile
}

# One build in the builder of this run (k8s/builder.yaml), started by the
# first: a run's builds share its cache, so a cross-build after zombie's reuses
# every stage that runs on the builder's platform.
#   buildkit <sha> <image> <platform|""> <Dockerfile's directory> <its name> <target|""> <APP_VERSION|""> <paths of the commit>...
buildkit() {
  local sha=$1 ref=$2 platform=$3 directory=$4 file=$5 target=$6 version=$7
  shift 7
  [[ " $started " == *" builder "* ]] || pod_up builder
  git -C "$infra/.." archive --format=tar "$sha" -- "$@" |
    k exec -i builder -- sh -c '
      set -eu
      umask 022
      context=$(mktemp -d)
      trap "rm -rf \"$context\"" EXIT
      tar -x -f - -C "$context"
      opts=
      [ -z "$3" ] || opts="$opts --opt platform=$3"
      [ "$5" = Dockerfile ] || opts="$opts --opt filename=$5"
      [ -z "$6" ] || opts="$opts --opt target=$6"
      [ -z "$7" ] || opts="$opts --opt build-arg:APP_VERSION=$7"
      attempts=2 limit=2400 attempt=1
      while :; do
        echo "Build attempt $attempt of $attempts of $2, for at most $limit seconds"
        began=$(date +%s)
        # $opts is split on purpose: no value in it has a space.
        if timeout "$limit" buildctl build --progress=plain --frontend dockerfile.v0 \
          --local context="$context" --local dockerfile="$context/$4" $opts \
          --output type=image,name="$2",push=true; then
          echo "ok    build attempt $attempt of $attempts finished in $(($(date +%s) - began)) seconds"
          exit 0
        fi
        echo "FAIL  build attempt $attempt of $attempts stopped after $(($(date +%s) - began)) seconds" >&2
        [ "$attempt" -lt "$attempts" ] || break
        attempt=$((attempt + 1))
      done
      echo "The image $2 of $1 was not built in $attempts attempts" >&2
      exit 1
    ' build "$sha" "$ref" "$platform" "$directory" "$file" "$target" "$version"
  echo "ok    built and pushed $ref"
}

# What Twenty shows as its version at a commit: the SDK package's, the one
# package that carries the release's number (the server's has no version).
app_version() {
  local version
  version=$(git -C "$infra/.." show "$1:packages/twenty-sdk/package.json" |
    node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')
  [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+ ]] ||
    { echo "No release version in packages/twenty-sdk/package.json at $1: '$version'" >&2; return 1; }
  echo "$version"
}

# Removes the image tags (zombie's and oci-arm's) of all but the newest three
# commits of this commit's history that have one, and keeps <keep>, the tag
# zombie's server names, whatever its age: zombie's way back after the
# cutover. Run after the release is live; nothing is removed unless the commit
# just shipped is among the ones kept.
#   prune_images <sha> [<keep>]
prune_images() {
  local sha=$1 kept=${2:-} tags keep tag
  tags=$(image_tags) || return 1
  keep=$(git -C "$infra/.." rev-list --first-parent "$sha" | grep -Fx -f <(sed 's/-arm64$//' <<<"$tags" | sort -u) | sed -n '1,3p') ||
    return 1
  grep -Fqx "$sha" <<<"$keep" || return 1
  for tag in $tags; do
    grep -Fqx "${tag%-arm64}" <<<"$keep" && continue
    [[ $tag != "$kept" ]] || continue
    inside curl -fsS --max-time 30 -o /dev/null -X DELETE "$(registry_api)/manifests/$tag" ||
      return 1
    echo "ok    removed the image $tag"
  done
}

# ---- the rollout ------------------------------------------------------------

# Waits for each deployment's rollout for at most $1 seconds each, and stops as
# soon as a pod of its new release cannot start. When one does not become
# ready: says why, prints its pods' logs, undoes them all and returns 1.
roll() {
  local timeout=$1 deployment watcher stuck pod reason message
  shift
  for deployment in "$@"; do
    # kubectl itself, not `k`: killing a subshell would leave kubectl running.
    kubectl --namespace "$CM_CLUSTER_NAMESPACE" rollout status "deployment/$deployment" --timeout="${timeout}s" &
    watcher=$!
    stuck=
    while kill -0 "$watcher" 2>/dev/null; do
      stuck=$(stuck_pod "$deployment") || stuck=
      [[ -z $stuck ]] || break
      sleep 5
    done
    if [[ -n $stuck ]]; then
      kill "$watcher" 2>/dev/null || true
      wait "$watcher" 2>/dev/null || true
      IFS=$'\t' read -r pod reason message <<<"$stuck"
      echo "$deployment did not become ready: its new pod $pod is in $reason${message:+ ($message)}. Its last logs:" >&2
      k logs "pod/$pod" --all-containers --prefix --tail=40 --previous >&2 2>/dev/null ||
        k logs "pod/$pod" --all-containers --prefix --tail=40 >&2 || true
    elif wait "$watcher"; then
      continue
    else
      echo "$deployment did not become ready. What its pods said:" >&2
      k logs --selector "app.kubernetes.io/name=$deployment" --all-containers --tail=40 --prefix >&2 || true
    fi
    echo "Undoing $*." >&2
    k rollout undo "${@/#/deployment/}" >&2 || true
    return 1
  done
}

# The first pod of the deployment's newest ReplicaSet that cannot start, as
# "pod<TAB>reason<TAB>message"; nothing until the controller has seen the newest
# spec, so that pods of the previous release never count.
stuck_pod() {
  {
    k get deployment "$1" -o json
    k get replicasets,pods --selector "app.kubernetes.io/name=$1" -o json
  } | jq -rs '
    .[0] as $deployment
    | select($deployment.status.observedGeneration == $deployment.metadata.generation)
    | $deployment.metadata.annotations["deployment.kubernetes.io/revision"] as $revision
    | [.[1].items[]
        | select(.kind == "ReplicaSet"
            and .metadata.annotations["deployment.kubernetes.io/revision"] == $revision
            and any(.metadata.ownerReferences[]?; .kind == "Deployment" and .name == $deployment.metadata.name))
        | .metadata.labels["pod-template-hash"]] as $hashes
    | [.[1].items[]
        | select(.kind == "Pod" and (.metadata.labels["pod-template-hash"] | IN($hashes[])))
        | .metadata.name as $pod
        | (.status.initContainerStatuses // []) + (.status.containerStatuses // []) | .[]
        | .state.waiting as $waiting
        | select($waiting != null)
        | select(($waiting.reason == "CrashLoopBackOff" and .restartCount >= 2)
            or ($waiting.reason | IN("ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError", "CreateContainerError")))
        | [$pod, $waiting.reason, ($waiting.message // "" | gsub("[\t\n]"; " "))] | join("\t")]
    | .[0] // empty'
}

# ---- zombie or oci-arm ------------------------------------------------------

# Whether zombie serves prod: until the cutover puts its server at zero
# replicas (infra/README.md, Cutover), and before its first deploy. A cluster
# that does not answer stops the run: guessing "live" would scale zombie back up.
zombie_live() {
  local replicas
  replicas=$(k get deployment twenty-server --ignore-not-found -o jsonpath='{.spec.replicas}') || {
    echo "FAIL  the cluster does not say whether zombie serves prod" >&2
    exit 1
  }
  [[ $replicas != 0 ]]
}

# ---- oci-arm ----------------------------------------------------------------

# docker compose of the stack on oci-arm, as root: the directory is 0700.
compose="sudo -n docker compose --project-directory $dir --env-file $dir/.env -f $dir/compose.yaml"

# SSH to oci-arm with the workspace secret SSH_PRIVATE_KEY or, for a person
# running cutover.sh or restore-test.sh, their own key; always the pinned
# host key (oci-arm/host.env). Never asks, never learns a key.
ssh_opts=()
ssh_ready() {
  scratch=${scratch:-$(mktemp -d)}
  (
    umask 077
    printf '%s\n' "$ssh_known_hosts" >"$scratch/known_hosts"
    [[ -z ${SSH_PRIVATE_KEY:-} ]] || printf '%s\n' "$SSH_PRIVATE_KEY" >"$scratch/ssh.key"
  )
  ssh_opts=(-o BatchMode=yes -o UserKnownHostsFile="$scratch/known_hosts" -o StrictHostKeyChecking=yes
    -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o LogLevel=ERROR)
  [[ -z ${SSH_PRIVATE_KEY:-} ]] || ssh_opts+=(-i "$scratch/ssh.key" -o IdentitiesOnly=yes)
}

on_host() {
  ssh "${ssh_opts[@]}" "$ssh_user@$ssh_host" "$@"
}

# Runs the bash script on stdin on oci-arm as root, with arguments.
#   host_script <arg>... <<'SCRIPT'
host_script() {
  on_host "sudo -n bash -s -- $(printf '%q ' "$@")"
}

# The tag of the backup service's image: its Dockerfile's blob at the commit,
# so it is built again only when that changes.
backup_tag() {
  git -C "$infra/.." rev-parse --short=12 "$1:infra/prod/oci-arm/backup.Dockerfile"
}

# Whether the registry has <image>, asked from the namespace, where it answers.
#   registry_has <image>
registry_has() {
  local path=${1#*/}
  inside curl -fsS --max-time 30 -o /dev/null \
    -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' \
    "http://${1%%/*}/v2/${path%:*}/manifests/${path##*:}"
}

# Puts a linux/arm64 image of the cluster's registry onto oci-arm as <name>,
# unless it is there: the builder pulls it (a Dockerfile of one FROM) and
# streams it to oci-arm's `docker load`. Neither this run nor oci-arm needs
# to reach the registry.
#   ship_image <image> <name>
ship_image() {
  local ref=$1 name=$2 try
  if on_host "sudo -n docker image inspect $name >/dev/null 2>&1"; then
    echo "ok    oci-arm has $name"
    return 0
  fi
  registry_has "$ref" || {
    echo "FAIL  the registry does not answer for $ref from the namespace: nothing to put onto oci-arm" >&2
    return 1
  }
  [[ " $started " == *" builder "* ]] || pod_up builder || return 1
  for try in 1 2 3; do
    if k exec builder -- sh -c '
      set -eu
      context=$(mktemp -d)
      trap "rm -rf \"$context\"" EXIT
      printf "FROM %s\n" "$1" >"$context/Dockerfile"
      timeout 1800 buildctl build --progress=plain --frontend dockerfile.v0 \
        --local context="$context" --local dockerfile="$context" --opt platform=linux/arm64 \
        --output type=docker,name="$2",dest=-' ship "$ref" "$name" |
      on_host "sudo -n docker load --quiet >/dev/null && sudo -n docker image inspect $name >/dev/null"; then
      echo "ok    oci-arm loaded $name"
      return 0
    fi
    echo "Putting $ref onto oci-arm failed (attempt $try of 3)." >&2
    sleep 5
  done
  return 1
}

# One line of an env file compose reads: single quotes keep the value as it
# is ($ included), so a value must have no quote and no line break.
#   env_line <name> <value>
env_line() {
  [[ $2 != *[\'$'\n']* ]] || {
    echo "$1 has a quote or a line break, which an env file cannot hold" >&2
    return 1
  }
  printf "%s='%s'\n" "$1" "$2"
}

# The stack's .env (oci-arm/compose.yaml): the images, where it listens, and
# the workspace secrets with google_modes' flags.
#   stack_env <google flags> <Twenty's image> <the backup's image>
stack_env() {
  local flags=$1 i
  local -a pairs=(
    COMPOSE_PROJECT_NAME twenty
    TWENTY_IMAGE "$2"
    TWENTY_BACKUP_IMAGE "$3"
    TWENTY_LISTEN "$listen"
    APP_SECRET "$TWENTY_APP_SECRET"
    DB_PASSWORD "$TWENTY_DB_PASSWORD"
    TRUSTED_PROXY_SECRET "$TWENTY_TRUSTED_PROXY_SECRET"
    GOOGLE_CLIENT_ID "${GOOGLE_CLIENT_ID:-}"
    GOOGLE_CLIENT_SECRET "${GOOGLE_CLIENT_SECRET:-}"
    GMAIL_ENABLED "$(sed -n 's/^gmail_enabled=//p' <<<"$flags")"
    AUTH_GOOGLE_ENABLED "$(sed -n 's/^auth_google_enabled=//p' <<<"$flags")"
    AUTH_PASSWORD_ENABLED "$(sed -n 's/^auth_password_enabled=//p' <<<"$flags")"
    BACKUP_AGE_RECIPIENT "$TWENTY_BACKUP_AGE_RECIPIENT"
    BACKUP_REMOTE "$backup_remote"
  )
  # Each line checked: a command substitution does not inherit `set -e`.
  for ((i = 0; i < ${#pairs[@]}; i += 2)); do
    env_line "${pairs[i]}" "${pairs[i + 1]}" || return 1
  done
}

# ai.env, which only the server and the worker read: the key only when set,
# since Twenty treats an empty key as a configured one.
ai_env() {
  [[ -z ${ANTHROPIC_API_KEY:-} ]] || env_line ANTHROPIC_API_KEY "$ANTHROPIC_API_KEY"
}

# Writes stdin to <file> of the stack's directory, 0600, all at once.
put_file() {
  on_host "sudo -n sh -c 'umask 077 && cat >$dir/$1.new && mv $dir/$1.new $dir/$1'"
}

# The image the stack's server runs; fails while it runs none.
host_running() {
  on_host "$compose ps --format '{{.Image}}' server 2>/dev/null" | grep .
}

# ---- a signed-in read -------------------------------------------------------

# Signs TWENTY_VALIDATE_USER in as famiglia does (X-Famiglia-User and
# X-Famiglia-Key at /auth/trusted-proxy), turns the login token into a session
# as the web app does, reads the workspace's members through the GraphQL API
# and signs out. Only a member: trusted-proxy adds anyone else to the
# workspace, so checkUserExists asks first. Credentials go on curl's stdin.
#   signed_in_read <base URL> <curl command>...
signed_in_read() {
  local base=$1 origin answer location login cookie count
  shift
  origin=$(sed -E 's|^(https?://[^/]+).*|\1|' <<<"$base")
  answer=$(jq -nc --arg email "$TWENTY_VALIDATE_USER" \
    '{query: "query($email: String!) { checkUserExists(email: $email) { exists availableWorkspacesCount } }", variables: {email: $email}}' |
    "$@" -sS --max-time 20 -H 'content-type: application/json' --data-binary @- "$base/metadata") || answer=
  jq -e '.data.checkUserExists | .exists and .availableWorkspacesCount > 0' <<<"$answer" >/dev/null 2>&1 || {
    echo "FAIL  TWENTY_VALIDATE_USER is no member of the workspace at $base: no sign-in, which would add them" >&2
    return 1
  }

  location=$(printf 'X-Famiglia-User: %s\nX-Famiglia-Key: %s\n' "$TWENTY_VALIDATE_USER" "$TWENTY_TRUSTED_PROXY_SECRET" |
    "$@" -sS --max-time 20 -o /dev/null -w '%{redirect_url}' -H @- "$base/auth/trusted-proxy") || location=
  login=$(sed -nE 's/.*[?&]loginToken=([^&#]+).*/\1/p' <<<"$location")
  [[ -n $login ]] || {
    echo "FAIL  $base/auth/trusted-proxy signs no one in: it sends to ${location%%\?*}" >&2
    return 1
  }
  echo "ok    $base/auth/trusted-proxy signs a member in with X-Famiglia-User and X-Famiglia-Key"

  answer=$(jq -nc --arg token "$login" \
    '{query: "mutation($token: String!) { getAuthTokensFromLoginToken(loginToken: $token, origin: \"https://fam.fuli.dev\") { __typename } }", variables: {token: $token}}' |
    "$@" -sS --max-time 20 -D - -H 'content-type: application/json' -H 'x-twenty-session-cookie: 1' --data-binary @- "$base/metadata") || answer=
  cookie=$(tr -d '\r' <<<"$answer" | sed -nE 's/^[Ss]et-[Cc]ookie: *((__Host-)?twenty-session=[^;]+).*/\1/p' | sed -n 1p)
  [[ -n $cookie ]] || {
    echo "FAIL  $base/metadata gave the login token no session: $(tr -d '\r' <<<"$answer" | sed '1,/^$/d' | jq -r '[.errors[]?.message] | join("; ")' 2>/dev/null)" >&2
    return 1
  }

  # A cookie-signed POST names its origin (cookie-session-csrf.middleware.ts).
  answer=$(printf 'Cookie: %s\nOrigin: %s\nx-twenty-session-cookie: 1\n' "$cookie" "$origin" |
    "$@" -sS --max-time 20 -H 'content-type: application/json' -H @- \
      -d '{"query":"{ workspaceMembers(first: 1) { totalCount } }"}' "$base/graphql") || answer=
  count=$(jq -r '.data.workspaceMembers.totalCount // empty' <<<"$answer" 2>/dev/null) || count=
  if [[ $count =~ ^[1-9][0-9]*$ ]]; then
    echo "ok    $base/graphql answers a signed-in read: the workspace has $count members"
  else
    echo "FAIL  $base/graphql does not answer a signed-in read: $(jq -r '[.errors[]?.message] | join("; ")' <<<"$answer" 2>/dev/null || echo "${answer:0:200}")" >&2
  fi

  answer=$(printf 'Cookie: %s\nOrigin: %s\nx-twenty-session-cookie: 1\n' "$cookie" "$origin" |
    "$@" -sS --max-time 20 -H 'content-type: application/json' -H @- -d '{"query":"mutation { signOut }"}' "$base/metadata") || answer=
  jq -e '.data.signOut == true' <<<"$answer" >/dev/null 2>&1 ||
    echo "note  the validate session was not signed out; it expires on its own" >&2
  [[ $count =~ ^[1-9][0-9]*$ ]]
}
