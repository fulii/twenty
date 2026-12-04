#!/usr/bin/env bash
# Is prod running this commit, and does it answer where famiglia asks: zombie's
# Service while it serves prod, oci-arm's WireGuard address always. Whichever
# serves also takes a signed-in GraphQL read; oci-arm holds no workspace before
# the cutover. CodingMonkey's ship stage runs it with CM_SHA, after deploy.sh.
set -euo pipefail
cd "$(dirname "$0")"
. ../lib.sh
need CM_SHA KUBECONFIG CM_CLUSTER_NAMESPACE TWENTY_TRUSTED_PROXY_SECRET TWENTY_VALIDATE_USER
fail() {
  echo "FAIL  $*" >&2
  exit 1
}

# Each checks the instance at <base> answers: health, the web app and what it
# loads, the API refusing a request without a key.
#   answers <base> <curl command>...
answers() {
  local base=$1 page script answer
  shift
  "$@" -fsS --max-time 20 -o /dev/null "$base/healthz" || fail "$base/healthz does not answer"
  echo "ok    $base/healthz answers"

  # The web app is served under /twenty/, and so is what it loads.
  page=$("$@" -fsS --max-time 20 "$base/") || fail "$base/ does not answer"
  # No pipe into head: under pipefail grep's SIGPIPE would fail the match.
  script=
  [[ $page =~ (/twenty/assets/[^\"]*\.js) ]] && script=${BASH_REMATCH[1]}
  [[ -n $script ]] || fail "$base/ names no script under /twenty/assets/"
  "$@" -fsS --max-time 20 -o /dev/null "${base%/twenty}$script" || fail "$script does not load"
  echo "ok    $base/ serves the web app, and $script loads"

  # Without a key the API answers, and refuses.
  answer=$("$@" -sS --max-time 20 -H 'content-type: application/json' -d '{"query":"{ currentUser { id } }"}' "$base/graphql") || answer=
  grep -q 'UNAUTHENTICATED' <<<"$answer" || fail "$base/graphql does not answer as an API without a key: ${answer:0:200}"
  echo "ok    $base/graphql answers, and refuses a request without a key"
}

# The Gmail settings a container runs with agree with each other.
gmail_consistent='
  case "$MESSAGING_PROVIDER_GMAIL_ENABLED" in
    true) test -n "$AUTH_GOOGLE_CLIENT_ID" && test -n "$AUTH_GOOGLE_CLIENT_SECRET" &&
      test "$AUTH_GOOGLE_APIS_CALLBACK_URL" = "${SERVER_URL%/}/auth/google-apis/get-access-token" || exit 1 ;;
    false) test -z "$AUTH_GOOGLE_CLIENT_ID" && test -z "$AUTH_GOOGLE_CLIENT_SECRET" || exit 1 ;;
    *) exit 1 ;;
  esac
'

if zombie_live; then
  live=zombie
  need CM_CLUSTER_REGISTRY
  for deployment in twenty-server twenty-worker; do
    running=$(k get deployment "$deployment" -o jsonpath='{.spec.template.spec.containers[0].image} {.status.updatedReplicas}/{.status.availableReplicas}')
    [[ $running == "$(image) 1/1" ]] || fail "$deployment runs ${running:-nothing}, not $(image) available"
    k exec "deployment/$deployment" -- sh -ec "$gmail_consistent" || fail "$deployment Gmail configuration is inconsistent"
    echo "ok    $deployment runs $(image); Gmail settings consistent (no mailbox access)"
  done
  pod_up client
  answers http://twenty-server:3000/twenty k exec client -- curl
  signed_in_read http://twenty-server:3000/twenty k exec -i client -- curl || fail "zombie: no signed-in read"
else
  live=oci-arm
  echo "ok    zombie's twenty-server is at zero replicas: oci-arm serves prod"
fi

# ---- oci-arm ----------------------------------------------------------------

# SSH_PRIVATE_KEY in a ship; a person's own key in the cutover.
ssh_ready
on_host true || fail "no SSH to $ssh_user@$ssh_host (SSH_PRIVATE_KEY, infra/README.md)"
services=$(on_host "$compose ps --all --format json") || fail "oci-arm runs no Twenty stack in $dir"
services=$(jq -cs 'flatten' <<<"$services")
for service in server worker db redis backup; do
  state=$(jq -r --arg s "$service" '.[] | select(.Service == $s) | "\(.Image) \(.State) \(.Health)"' <<<"$services")
  case $service in
    server) want="twenty:$CM_SHA running healthy" ;;
    worker) want="twenty:$CM_SHA running " ;;
    *) want=" running" ;;
  esac
  [[ $state == *"$want"* ]] || fail "oci-arm's $service is ${state:-not there}, not ${want# }"
done
echo "ok    oci-arm's server (healthy) and worker run twenty:$CM_SHA; Postgres, Redis and the backup run"
for service in server worker; do
  on_host "$compose exec -T $service sh -ec '$gmail_consistent'" || fail "oci-arm's $service Gmail configuration is inconsistent"
done
echo "ok    oci-arm's Gmail settings are consistent (no mailbox access)"

# Nothing is published but the server, and it on the WireGuard address alone.
published=$(jq -r '[.[] | .Service as $s | (.Publishers // [])[] | select(.PublishedPort != 0) | "\($s) \(.URL):\(.PublishedPort)"] | unique | join(", ")' <<<"$services")
[[ $published == "server $listen" ]] || fail "oci-arm publishes ${published:-nothing}, not server $listen alone"
echo "ok    oci-arm publishes the server at $listen (WireGuard) and nothing else"

answers "http://$listen/twenty" curl
if [[ $live == oci-arm ]]; then
  signed_in_read "http://$listen/twenty" curl || fail "oci-arm: no signed-in read"
else
  echo "ok    zombie serves prod until the cutover: the signed-in read ran there"
fi
