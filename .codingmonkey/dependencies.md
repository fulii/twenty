# Dependencies

This repository is diss's fork of Twenty (twentyhq/twenty). Its one dependency
is **Twenty itself**: the monorepo lockfile, `.nvmrc` and the Dockerfile's pins move with upstream. Fork-owned pins are the images in `infra/prod/k8s/` and `infra/prod/oci-arm/` and the isolated native company desk's SDK/CLI in `packages/twenty-apps/internal/company-desk/`.

## Ecosystems

| Ecosystem | What | Update with |
| --- | --- | --- |
| Twenty upstream (git) | `packages/`, `package.json`, `yarn.lock`, `.yarn/`, `.nvmrc`, `nx.json`, `packages/twenty-docker/twenty/Dockerfile` | a merge of upstream's newest release tag (below) |
| npm (Yarn 4 workspaces) | the monorepo's packages | only through the release merge, then `.codingmonkey/bin/yarn install --immutable` |
| Container images | `infra/prod/k8s/*.yaml` and `infra/prod/oci-arm/compose.yaml` `image:` pins, `infra/prod/oci-arm/backup.Dockerfile` `FROM`s and its age release | edit the tag and digest (below) |
| npm (company desk, own Yarn lock) | `packages/twenty-apps/internal/company-desk/package.json` and `yarn.lock` | in that directory, with `.codingmonkey/bin` on `PATH`: `yarn up <pkg>@<version>` for the SDK pins, `yarn up -R <pkg>` within ranges |

## Twenty's releases

- Source: `https://github.com/twentyhq/twenty.git`, tags `twenty/v<x.y.z>`.
  No `package.json` carries the version; `main` is at the newest such tag
  that is its ancestor (`git describe --match 'twenty/v*' --abbrev=0` after
  fetching the tags) — but `describe` picks the nearest tag by commit count
  and can name an old one, so confirm with `git merge-base --is-ancestor
  twenty/v<x.y.z> HEAD` on the candidates. The newest release is the highest
  tag: `git ls-remote --tags https://github.com/twentyhq/twenty.git 'twenty/v*'
  | sort -V`. Ignore `sdk/v*` and the old `v*` tags. Fetch a tag with
  `git fetch --no-tags https://github.com/twentyhq/twenty.git
  'refs/tags/twenty/v<x.y.z>:refs/tags/twenty/v<x.y.z>'`.
- Which release: the newest whose `twenty`, `twenty-sdk` and
  `twenty-client-sdk` are on npm (the `version` of `packages/twenty-cli`,
  `twenty-sdk`, `twenty-client-sdk` at the tag; `npm view twenty-sdk@<v>
  version`) and, for `twenty`, older than `.yarnrc.yml`'s `npmMinimalAgeGate`
  (`npm view twenty time`; Yarn quarantines it otherwise — only the two SDKs
  are preapproved). Upstream publishes them after tagging, and the company
  desk's manifest check fails until its pins equal the merged packages.
- Update: fetch the newest tag and **merge** it into `main`
  (`git merge --no-ff twenty/v<x.y.z>`). Never rebase and never cherry-pick:
  `main` is shared, and a merge keeps our commits as they are. One release per
  pull request, the newest; the ones between come with it. Then
  `.codingmonkey/bin/yarn install --immutable`.
- Resolve conflicts by keeping upstream's code and re-applying ours on top.
  These are ours and must survive every merge:
  - **Serving under a sub-path**: Twenty under `/twenty` of famiglia's host
    (`SERVER_URL=https://fam.fuli.dev/twenty`) — the server's routes, the web
    app's base path and its assets. A clean merge is not enough: grep what the
    release adds for `window.location.pathname`, `window.location.origin` and
    absolute public-file paths in `twenty-front`, and route them through
    `~/utils/getAppPathname`, `~/utils/buildAbsoluteAppUrl` or `BASE_PATH`.
    `location.pathname` from the router's `useLocation()` is already relative.
    `public/service-worker.js` is static: it resolves app paths against
    `self.registration.scope`, and is registered at
    `${BASE_PATH}/service-worker.js`.
  - **Sign-in from famiglia**: `AUTH_TRUSTED_PROXY_SECRET`; a request carrying
    `X-Famiglia-User` and a matching `X-Famiglia-Key` signs that person in
    (`trusted-proxy-auth` in `packages/twenty-server`), including before any
    workspace exists.
  - Where both meet upstream: `renderFrontendHtml` (server) takes our
    `basePath` and `extraEnv` (`REACT_APP_BASE_PATH`,
    `REACT_APP_TRUSTED_PROXY_AUTH`) next to upstream's arguments, and
    `FrontendService` passes them; CSS matching app links by `href` uses
    `*=`, not `^=`, since links carry the base path. Workspace URLs:
    `buildWorkspaceUrl` (`domain-manager/utils`) joins the pathname onto the
    workspace URL's own path, `useRedirectToDefaultDomain` onto `BASE_PATH`,
    redirect callers pass `getAppPathname()`, and a workspace URL is compared
    with the current page by `new URL(url).origin`, never by slicing it.
  - **Native company roadmap and intake**: preserve `packages/twenty-apps/internal/company-desk/`, the metadata resolver `isSharedGoogleMessageFolder`, its tests, and server/worker Gmail-only flags and private API routing. Keep installed object/field/role IDs and provider-thread identity stable. On every release merge, match the app's `twenty`, `twenty-sdk` and `twenty-client-sdk` pins to the merged packages, update its own Yarn lock, then run the `company-desk` check. Its offline native build checks both linked roadmap views, scope/role declarations and commands; synthetic intake/approval/replay/status/partner-export exercises the connector contracts. No real records, schema writes or mailbox access in this gate.
  - **Cross-building the image for oci-arm** in
    `packages/twenty-docker/twenty/Dockerfile` (the lines marked
    `fulii/twenty`): the build stages start from `node-build-base`
    (`--platform=$BUILDPLATFORM`), `node-base` copies its `yarn` shim, and the
    production `yarn workspaces focus` sets `supportedArchitectures` to the
    target's when it differs from the builder's. A stage upstream adds that
    builds or installs belongs on `node-build-base`.
  - `infra/` and `.codingmonkey/`, which upstream does not have.
- After resolving, check that every file the fork changed since the last
  release (`git diff --name-status twenty/v<old> HEAD -- packages/`, taken
  before the merge) still exists and still differs from the new release. A
  file upstream deletes or renames past git's rename detection loses our edit
  silently (v2.60.0 renamed `AgentChat*` to `AiChat*` and `Inbox*`): carry the
  edit, and its test, to the new file.
- Release tags sit on upstream's release branches, so the last release is
  not an ancestor of the next (`git merge-base --is-ancestor twenty/v<old>
  twenty/v<new>` fails) and the merge base is an older upstream `main`
  commit. The old release's patch commits then merge a second time: v2.63.0
  conflicted in server files the fork never touched, and auto-merged a
  duplicate `requestedRoleId` column into `application.entity.ts`. After
  resolving, every file outside the fork's own list must equal the new tag:
  `git diff --cached --name-status twenty/v<new>` lists only fork files
  (carried renames included), `infra/` and `.codingmonkey/`; check out
  anything else from the tag, and delete what the tag does not have.
- `main`'s history holds a merge of `twenty/v2.66.2` (9115f160c8) and its
  revert (8ac998e65c), so `--is-ancestor` reports v2.66.2 as merged while
  the code is v2.65.1. Merge v2.66.x by `git revert 8ac998e65c` first, then
  merge the newest v2.66 tag, then run the `git diff --cached` check above.
- Node: upstream's `.nvmrc`, `engines.node` and the Dockerfile's `node` base
  image move together with the release. The checks run on the worker's Node,
  which must satisfy `engines.node`.
- Validated by: the checks (`.codingmonkey/check.sh`: typecheck of every
  affected package, one at a time and with `--noEmit` to stay in the shared
  host's memory; lint, format and related tests of the changed files, a Jest
  suite that fails rerun once on its own (upstream's wall-time-bound suites
  time out when the shared host is loaded); not
  `twenty-zapier`'s tests, which need a running server, nor the format of
  packages whose own `fmt` is Prettier, which upstream's CI never runs), then
  ship's build of the image and `infra/prod/validate.sh`. The server runs
  upstream's upgrade commands as it starts; deploy.sh dumps the database before
  a new image starts.

## Image pins (`infra/prod/k8s/`, `infra/prod/oci-arm/`)

Each is `<image>:<tag>@sha256:<digest>`, the digest of the tag's multi-arch
index. Each moves to the newest tag of its line (same major; for BuildKit the
`v0.x` line), with that tag's digest.

| Pin | File | Line | Newest tag |
| --- | --- | --- | --- |
| `docker.io/library/postgres:<16.x>-trixie` | `twenty.yaml` (twice: the database and the server's wait-for-db) | 16 | `curl -s 'https://hub.docker.com/v2/repositories/library/postgres/tags?page_size=100&name=16.'` |
| `docker.io/library/redis:<8.x.y>-alpine` | `twenty.yaml` | 8 | same, `library/redis`, `name=alpine`, following `next` through every page |
| `docker.io/library/busybox:<1.x.y>-musl` | `twenty.yaml` (storage init) | 1 | same, `library/busybox`, `name=musl` |
| `curlimages/curl:<8.x.y>` | `client.yaml` | 8 | same, `curlimages/curl`, `name=8.` |
| `moby/buildkit:<v0.x.y>-rootless` | `builder.yaml` | v0 | same, `moby/buildkit`, `name=rootless` |
| postgres, redis, busybox as above | `oci-arm/compose.yaml`, `oci-arm/backup.Dockerfile`: the same tag and digest as `twenty.yaml`'s | | |
| `rclone/rclone:<1.x.y>` | `oci-arm/backup.Dockerfile` | 1 | same, `rclone/rclone`, `name=1.` |
| age `v1.x.y` (release tarball, `--checksum`) | `oci-arm/backup.Dockerfile` | 1 | `gh api repos/FiloSottile/age/releases/latest`; `sha256sum` of its `linux-arm64.tar.gz` |

Docker Hub's `name=` filter matches substrings (`name=9.` lists `8.19.0`):
filter the result with an anchored pattern, e.g. `grep -E '^16\.[0-9]+-trixie$'
| sort -V`. Release candidates (`19rc1-trixie`) are not releases.

Official images are rebuilt under the same tag (base-image fixes): an
unchanged tag can still take a new digest.

Digest, for `<repo>` (`library/postgres`, `curlimages/curl`, …) and `<tag>`:

```bash
token=$(curl -s "https://auth.docker.io/token?service=registry.docker.io&scope=repository:<repo>:pull" | python3 -I -c 'import json,sys;print(json.load(sys.stdin)["token"])')
curl -sI -H "Authorization: Bearer $token" \
  -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' \
  "https://registry-1.docker.io/v2/<repo>/manifests/<tag>" | grep -i docker-content-digest
```

Validated by: the `infra` check (`render.sh` renders the manifests), then
ship's `infra/prod/deploy.sh` (the builder pod builds the image, the client
pod reaches the registry, the database, Redis and the storage init start) and
`infra/prod/validate.sh`.

Outside the update: `packages/twenty-docker/` other than
`twenty/Dockerfile` (upstream's docker-compose, Helm, k8s and Podman
examples) — nothing here builds or deploys them; they move with the release.

## Version groups

- **Twenty release**: every npm package, the lockfile, Node (`.nvmrc`,
  `engines`, the Dockerfile's base), the Dockerfile's pins and the company
  desk's `twenty`, `twenty-sdk` and `twenty-client-sdk` (equal to the merged
  packages' versions, so published on npm). One group, moved only by merging
  a release.
- **Company desk tooling**: its `typescript`, `graphql`, `uuid` and `react`
  stay within the dependency ranges of the SDK pins (`npm view
  <twenty|twenty-sdk|twenty-client-sdk>@<v> dependencies`); `@types/node`
  follows the logic function runtime of the merged release
  (`LogicFunctionRuntime` in `logic-function.entity.ts`). Validated by the `company-desk` check.
- **Postgres 16**: both `postgres` pins in `twenty.yaml`, together.
- **Redis 8**, **BusyBox 1**, **curl 8**, **BuildKit v0**: one group each.
- A new major of any pin is a group of its own (see Held).

## Held

- **Every npm package, Node and the Dockerfile's pins, on their own**: held
  by upstream; they move only with a Twenty release. Lift: never — merge the
  release that carries them.
- **Twenty v2.66.0 to v2.66.2** (newest: `twenty/v2.66.2`): it carries
  `twenty`, `twenty-sdk` and `twenty-client-sdk` 2.66.0, published
  2026-12-03T10:43Z; Yarn quarantines `twenty@2.66.0` under the 3-day
  `npmMinimalAgeGate`, so the company desk cannot pin the merged release.
  Lift: from 2026-12-06T10:43Z, merge the newest release.
- **Company desk `typescript` 6 and 7** (newest: 7.0.2): the `twenty` CLI
  2.65.0 depends on `typescript` `^5.9.3`. Lift: a merged release whose SDK
  accepts the major.
- **Company desk `graphql` 17** (newest: 17.1.0): `twenty-client-sdk`
  depends on `graphql` `^16.8.1`. Lift: as above.
- **Company desk `uuid` 14** (newest: 14.0.3): `twenty-sdk` depends on
  `uuid` `^13.0.2`. Lift: as above.
- **Company desk `@types/node` 25 and 26** (newest: 26.6.11): logic
  functions run on the release's runtime, `nodejs22.x` at v2.65.1 (types stay
  on `^24`, the oldest Node `twenty-sdk` supports). Lift: the release merge
  that moves the runtime to `nodejs26.x` (v2.66.0), checked by the
  `company-desk` typecheck.
- **Postgres 17, 18 and 19** (newest: `19.0-trixie`): a new major needs the data
  directory upgraded (dump and restore, or `pg_upgrade`) — deploy.sh does
  neither — and upstream's own deployments are on Postgres 16. Needs its own
  ticket. Lift: a migration path for `twenty-db` and upstream supporting the
  major.

## Held by a person

- `serve-under-a-sub-path`, `trusted-proxy-auth` and `diss/v2.52.0` are
  branches kept as they are (the first is the change offered upstream); never
  rebase, push to or delete them.
