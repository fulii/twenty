# Twenty for diss: the environment `prod`

diss's CRM, deployed by CodingMonkey (codingmonkey-prod on zombie) after every
merge to `main`, into this workspace's namespace on zombie's K3s. People reach
it only through famiglia, at <https://fam.fuli.dev/twenty>: famiglia's
`apps.yaml` proxies `/twenty` to the Service `twenty-server` here, and signs
people in with `X-Famiglia-User` and `X-Famiglia-Key`. Nothing here is public
on its own: no tunnel, no ingress.

| File | What |
| --- | --- |
| `prod/deploy.sh` | Builds the commit's image in the namespace (`k8s/builder.yaml`), writes the Secret `twenty`, dumps the database before a new image starts, rolls server and worker (`k8s/twenty.yaml`), stopping early and undoing the roll when a new pod crash-loops or cannot pull or create its container |
| `prod/validate.sh` | The commit's image runs; `/twenty/healthz`, the web app and the GraphQL API answer at the Service |
| `prod/render.sh` | Prints what a deploy applies, without a cluster |
| `test.sh` | Tests `lib.sh`'s rollout wait against a fake kubectl; the `infra` check runs it |

## What a step is handed

From the platform, under the Kubernetes runtime: `CM_SHA`, `KUBECONFIG`,
`CM_CLUSTER_NAMESPACE`, `CM_CLUSTER_REGISTRY`.

Workspace secrets, scope `deploy:prod`:

| Name | |
| --- | --- |
| `TWENTY_APP_SECRET` | Twenty's `APP_SECRET`, also its at-rest encryption key: never change it on a database that has data |
| `TWENTY_DB_PASSWORD` | Postgres's password (URL-safe: it goes into the database URL) |
| `TWENTY_TRUSTED_PROXY_SECRET` | `AUTH_TRUSTED_PROXY_SECRET`, equal to famiglia's `APP_KEY_TWENTY` |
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

## Data

Postgres (`twenty-db`, claim `data-twenty-db-0`) and the attachments (claim
`twenty-storage`). Before a new image starts, deploy.sh dumps the database to
`/var/lib/postgresql/data/before-<running sha>.dump` in `twenty-db-0` (the
newest three are kept); zombie's
nightly `gdrive-backup` copies a dump and the files to Google Drive. To go
back to the dump: scale `twenty-server` and `twenty-worker` to 0, then
`pg_restore --clean --if-exists -U twenty -d twenty` it in `twenty-db-0`.
