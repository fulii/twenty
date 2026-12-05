# Twenty for diss: the environment `prod`

diss's CRM, deployed by CodingMonkey (codingmonkey-prod on zombie) after every
merge to `main`, to two places: this workspace's namespace on zombie's K3s,
which serves prod until the cutover, and a docker compose stack on oci-arm,
over SSH, which serves it after (Cutover, below). People reach it only through
famiglia, at <https://fam.fuli.dev/twenty>: famiglia's `apps.yaml` proxies
`/twenty` to the Service `twenty-server` here (after the cutover, to
`http://10.99.99.2:13000`, oci-arm's WireGuard address), and signs people in
with `X-Famiglia-User` and `X-Famiglia-Key`. Nothing is public on its own: no
tunnel, no ingress, no public port, no hostname of its own.

Which one serves prod is the cluster's state, not a setting: zombie does until
its `twenty-server` is at zero replicas (`lib.sh`, `zombie_live`). Until then a
deploy rolls zombie as it always has, then oci-arm; after, it leaves zombie as
it is, its last image and its data the way back.

| File | What |
| --- | --- |
| `prod/deploy.sh` | While zombie serves: builds the commit's image in the namespace (`k8s/builder.yaml`), writes the Secret `twenty`, dumps the database before a new image starts, rolls server and worker (`k8s/twenty.yaml`), stopping early and undoing the roll when a new pod crash-loops or cannot pull or create its container. Then oci-arm: cross-builds the commit's linux/arm64 image and the backup's, has oci-arm pull them, dumps its database before a new image starts and brings the stack up (`prod/oci-arm/compose.yaml`), going back to the image before when it does not come up healthy |
| `prod/validate.sh` | zombie (while it serves): the commit's image runs; `/twenty/healthz`, the web app and the GraphQL API answer at the Service. oci-arm: the stack runs the commit's image, publishes only the server and only at the WireGuard address, and the same three answer there. Whichever serves prod also signs a member in as famiglia does and reads through the GraphQL API (`lib.sh`, `signed_in_read`) |
| `prod/render.sh` | Prints the manifests a deploy applies, without a cluster |
| `prod/oci-arm/` | `host.env` (the host, its pinned key, where Twenty listens), `compose.yaml` (the stack), `backup.sh` and `backup.Dockerfile` (the daily backup) |
| `prod/cutover.sh` | The cutover's steps and the way back (Cutover) |
| `prod/restore-test.sh` | Restores a backup from Google Drive into a scratch Postgres on oci-arm (Backups) |
| `test.sh` | Tests `lib.sh` against fakes: the rollout wait, which side serves, the stack's `.env`, the registry's pruning, how an image reaches oci-arm, the signed-in read; the `infra` check runs it |

## What a step is handed

From the platform, under the Kubernetes runtime: `CM_SHA`, `KUBECONFIG`,
`CM_CLUSTER_NAMESPACE`, `CM_CLUSTER_REGISTRY`.

Workspace secrets, scope `deploy:prod` (and `validate:prod` where it says so):

| Name | |
| --- | --- |
| `TWENTY_APP_SECRET` | Twenty's `APP_SECRET`, also its at-rest encryption key: never change it on a database that has data. oci-arm gets the same one, or zombie's data is unreadable there |
| `TWENTY_DB_PASSWORD` | Postgres's password (URL-safe: it goes into the database URL) |
| `TWENTY_TRUSTED_PROXY_SECRET` | `AUTH_TRUSTED_PROXY_SECRET`, equal to famiglia's `APP_KEY_TWENTY`. Also `validate:prod`: the signed-in read signs in with it |
| `SSH_PRIVATE_KEY` | Also `validate:prod`. A key `ubuntu@10.99.99.2` (oci-arm) accepts; its host key is pinned in `prod/oci-arm/host.env` |
| `RCLONE_CONFIG` | The content of an `rclone.conf` with the remote `gdrive`, the owner's Google Drive, which the backup copies to |
| `TWENTY_BACKUP_AGE_RECIPIENT` | The age public key (`age1…`) the backups are encrypted to; its identity stays off oci-arm, with the owner |
| `TWENTY_VALIDATE_USER` | `validate:prod` only: the address of an existing member of the workspace the signed-in read signs in as. validate.sh asks Twenty first and signs no one in who is not a member (trusted-proxy would add them) |
| `ANTHROPIC_API_KEY` | optional: Twenty's AI (chat, agents, workflow steps) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional native Twenty OAuth client pair; when absent the Gmail provider stays off |
| `TWENTY_GOOGLE_MESSAGING_ONLY` | set `true` for shared Gmail only: no Google sign-in or Calendar and no change to password login. Unset retains the existing combined behavior with a client pair. |

## Company desk (optional native application)

The repository contains the app; deploying its image does **not** install it, connect a mailbox, grant a role, or send a ticket. In `packages/twenty-apps/internal/company-desk`, use Node 26 and `yarn install --immutable`. An authorized workspace admin runs `yarn bind-project <universalIdentifier>` with the existing **Project object metadata** UUID (not a project record ID); the local binding is ignored by git. `yarn typecheck`, `yarn test` and `yarn test:manifest` run offline. On the chosen Twenty CLI remote, review `yarn twenty app plan --no-prune`; the admin can register/install the application with `yarn twenty app apply --create --no-prune` on first use and `yarn twenty app apply --no-prune` on updates. Never use a fixture binding on a real workspace.

- **Roadmap first.** The **Company roadmap** sidebar board groups all brands by Now / Next / Later / Unscheduled. **Roadmap by project** groups the same records into project tabs. Move items and correct business fields on the native record: horizon, priority, outcome, existing project/company/opportunity, decision owner, blocker and next action. Review links, open technical work and last validated shipment are separate. The installed Company desk skill is for existing workspace agents/chat; it adds no model key or competing agent.
- **Google consent is separate from sign-in.** Enable the Gmail API on Twenty’s own Google OAuth web client and authorize `<public Twenty base>/auth/google-apis/get-access-token` as an exact redirect. Use the paired client settings above and Gmail-only mode. In Twenty → Settings → Accounts, connect **only the approved shared Google mailbox**, select that account at Google and complete consent. Configure the native channel’s sharing and sync **only the authorized folder/label**, not the whole inbox. Set the app variables `DESK_MAIL_CHANNEL_ID` and `DESK_MAIL_FOLDER_ID` to those native IDs. Until the channel is syncing, fully shared, and the folder is synced, the app reads no message bodies. The deployment check validates flags and redirect configuration, not consent or mailbox contents. Do not copy tokens from another client.
- **Source → draft.** Select a synced thread → **Draft proposal**. Set `DESK_AUTODRAFT_PROJECT_ID` only to opt into draft-only events for **new folder links**; leave it empty during initial sync to avoid importing history. The app asks the existing workspace model to propose the outcome, options and next action with no data tools. Repeated events use the same record; new evidence updates its source suggestion, not a partner’s corrections or decision. A reviewed native Note can be used without Gmail; give its Google provider thread ID, if known, to reconcile later. For manually selected Discord messages, `DESK_DISCORD_CHANNELS` is a comma-separated allowlist of `guild/channel` IDs. No DMs, scraping, outbound mail or financial assertion. Project/partner links not yet known remain for the partner to review.
- **Decision → delivery.** **Review roadmap item** accepts/rejects locally. Dispatch separately requires `DESK_CM_PROJECT_ID`, `DESK_CM_WORKSPACE_ID`, `DESK_CM_URL`, secret `DESK_CM_TOKEN`, and explicit `DESK_APPROVERS` member UUIDs. Until the owner sets the approval policy, no one dispatches. A partner writes a separate engineering title, outcome and acceptance criteria; only that brief, business priority and authenticating member/time go to CM. A timeout uses **Retry the frozen approved brief**. **Refresh delivery evidence** reads one approved item; hold/decision, PR, merge, deployed revision and validation remain distinct. No background CM/Gmail client outside Twenty is needed.
- **Selected transfers.** **Company desk actions** imports a reviewed `company-proposal.v1`. **Share selected reference** issues `company-reference.v1`. Only explicitly shared records can be read with the purpose-built **Shared reference reader** role at `GET <base>/rest/companyReferences/<item UUID>?fields=id,projection&depth=0`; the admin assigns a dedicated expiring credential if needed. Refreshing delivery updates the published technical facts, never unshared edits to business text. On a company record, **Review terms** previews that partner and one linked opportunity. Set `DESK_ACCOUNTANT_COMPANY` to the intended accounting company key, confirm known source fields and versions, and copy `accountant.company/v1`. Unknown prices, signer, tax and payment terms remain blank. No invoice or payment is issued.

## Data on zombie

Postgres (`twenty-db`, claim `data-twenty-db-0`) and the attachments (claim
`twenty-storage`). Before a new image starts, deploy.sh dumps the database to
`/var/lib/postgresql/data/before-<running sha>.dump` in `twenty-db-0` (the
newest three are kept); zombie's
nightly `gdrive-backup` copies a dump and the files to Google Drive. To go
back to the dump: scale `twenty-server` and `twenty-worker` to 0, then
`pg_restore --clean --if-exists -U twenty -d twenty` it in `twenty-db-0`.

## oci-arm

`ubuntu@10.99.99.2` over WireGuard (aarch64; it also runs Zitadel and
Vaultwarden). Needs Docker Engine with Compose v2, `sudo -n` for that user.
`/srv/twenty` (0700, root): `compose.yaml`,
`backup.sh`, `.env`, `ai.env`, `rclone.conf` (0600, from the secrets above),
`postgres/` (data), `storage/` (attachments), `backups/` (the daily dumps),
`before/` (the dump under the image before each new one, the newest three).

- **Nothing is built on oci-arm.** The builder pod on zombie cross-builds
  `twenty:<sha>-arm64`: the Dockerfile's build stages run on the builder's own
  platform (`node-build-base`), their output is JavaScript, and the production
  install fetches the target's native packages (`supportedArchitectures`; no
  install script runs, `enableScripts: false`). Only the runtime stage's few
  `RUN`s go through QEMU, which BuildKit's image carries. While zombie serves,
  that build reuses the cache of zombie's, minutes after it. The builder pod
  pulls the image from the cluster's registry and streams it over SSH into
  oci-arm's `docker load`, so neither the deploy runner nor oci-arm reaches
  the registry; oci-arm keeps the newest three.
- **Listening.** Only the server is published, on `10.99.99.2:13000`
  (`host.env`, `listen`); Postgres and Redis are on the stack's network alone.
  validate.sh checks both, and asks Twenty at that address the way famiglia does.
- **Logs:** `sudo docker compose --project-directory /srv/twenty --env-file /srv/twenty/.env -f /srv/twenty/compose.yaml logs server worker` (10 MB × 3 per container).
- **Going back to a dump:** stop `server` and `worker`, then
  `pg_restore --clean --if-exists -U twenty -d twenty` it in `db`.

### Backups

The `backup` service (`backup.sh`) dumps the database every day at 01:30 UTC
into `backups/` (the newest 7 kept), encrypts it with age to
`TWENTY_BACKUP_AGE_RECIPIENT` and copies it to `gdrive:backups/twenty`
(`twenty-<UTC time>.dump.age`), where 30 days are kept. A database with no
workspace (oci-arm before the cutover) is not backed up. One now:
`… exec backup sh /backup.sh once`. The attachments in `storage/` are not in
it.

The restore test, by a person who holds the age identity, with rclone (the
`gdrive` remote) and age installed and SSH to oci-arm:

```bash
AGE_IDENTITY=~/.config/age/twenty.txt infra/prod/restore-test.sh [twenty-<time>.dump.age]
```

It decrypts the newest (or the named) backup on that machine, restores it over
SSH into a scratch Postgres on oci-arm (no network, in memory, removed after)
and fails unless it holds a workspace and users.

## Cutover

From zombie to oci-arm; the owner's operator runs it, from a machine with
`KUBECONFIG` for zombie's namespace (`CM_CLUSTER_NAMESPACE`, rights to scale
and exec there), SSH to oci-arm, and for the validate step the secrets
validate.sh needs. Plan a quiet hour: people cannot use Twenty from step 3
to step 6.

1. **Ready.** The secrets above are set, and the newest merge shipped to both
   (its deploy and validate passed). `infra/prod/cutover.sh check`: both run
   the same commit, and oci-arm answers at its WireGuard address. From
   famiglia's pod, `wget -qO- http://10.99.99.2:13000/twenty/healthz` answers:
   famiglia's node reaches oci-arm over WireGuard.
2. **Hold merges** to `main` for the hour; `/srv/twenty/cutover.lock` (step 3)
   makes a deploy fail rather than touch oci-arm meanwhile.
3. **Freeze zombie:** `infra/prod/cutover.sh freeze` takes the lock and scales
   zombie's `twenty-server` and `twenty-worker` to zero. From here deploys
   leave zombie alone.
4. **Dump and restore:** `infra/prod/cutover.sh copy` stops oci-arm's server,
   worker and backup, dumps zombie's database into
   `./twenty-zombie-<time>.dump` (keep it), restores it into a new database on
   oci-arm, copies the attachments (a read-only pod on the claim,
   `k8s/storage.yaml`), and starts oci-arm's stack on them.
5. **Validate:** `CM_SHA=<the commit> infra/prod/validate.sh`, with
   `KUBECONFIG`, `CM_CLUSTER_NAMESPACE`, `TWENTY_TRUSTED_PROXY_SECRET` and
   `TWENTY_VALIDATE_USER` set: zombie at zero replicas, it checks oci-arm in
   full, the signed-in GraphQL read included, from this machine.
6. **Switch famiglia's upstream:** in fulii/famiglia's `app/apps.yaml`, the
   `twenty` app's `upstream` becomes `http://10.99.99.2:13000` and nothing
   else; ship it. Sign in at <https://fam.fuli.dev/twenty> and open a record
   and an attachment.
7. **Standby:** `infra/prod/cutover.sh standby` scales zombie's database and
   Redis to zero (their claims keep the data) and removes the lock. Release
   the merge hold: the next deploy ships to oci-arm alone and validates there.

**The way back**, any time after step 3: `infra/prod/cutover.sh back` takes
the lock, dumps oci-arm's database into `./twenty-oci-arm-<time>.dump` (what
changed since the cutover, to restore into zombie by hand if wanted), sets
oci-arm's data aside in `/srv/twenty/set-aside-<time>/`, scales zombie's four
parts back to one replica and removes the lock; then famiglia's `upstream`
goes back to `http://twenty-server.codingmonkey-prod-env-fulii-twenty-431436.svc.cluster.local:3000`.
The registry never prunes the image zombie's server names, so it can start
again whatever has merged since. The next deploy starts oci-arm again on an
empty database.
