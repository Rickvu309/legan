# Deploying the Legan backend

This runbook is the only source you need to set up, deploy, roll back, back up and restore the Legan backend. `node ci/ops.mjs status`, `deploy` and `restart` run the deploy steps of section 2, and `node ci/ops.mjs rollback` runs section 3; the manual steps stay below them as the fallback. Run every command from the repository root of a clean checkout of `rickvu309/legan` unless a step says otherwise. Never paste a secret value into a command line, a file, a PR or a chat. Commands below read secrets from your shell or from stdin.

## What runs where

```text
browser ──► legan.app (Cloudflare Worker legan-web, site/worker/index.js)
              │  /api/* + x-legan-edge: <EDGE_SECRET> + x-legan-client-ip
              ▼
            Railway project legan, environment production
              api       server/Dockerfile, node src/main.ts, volume api-files at /data
              postgres  Railway's Postgres 18 template, private network only
```

| Fact | Value |
| --- | --- |
| Railway project | `legan`, id `47929477-d4e1-42a9-98ef-73442ccab8e7`, environment `production`, workspace on the Hobby plan |
| Railway services | `api` (the backend), `postgres` (database), volume `api-files` mounted on `api` at `/data` |
| Backend address | `https://api-production-cd61333c.up.railway.app`, set as `BACKEND_ORIGIN` in `site/wrangler.jsonc`. Region `asia-southeast1` (Singapore) |
| Settings as code | `.railway/railway.ts`, applied with `railway config apply`. Railway does not read it during a deploy. |
| Image | `server/Dockerfile`: Node 24.24.0, production dependencies only, runs as user `node` |
| Health check | `GET /api/health` answers `{ ok, version, db }`. `version` is the deployed commit. |
| Variables | `server/src/platform/config.ts` on `main` is the source of truth for every variable name and format |
| CI proof | The `image` lane (`ci/image.mjs`) builds the image and checks it against Railway's Postgres image on every PR that touches `server/` or `.railway/` |

## Tools

1. Railway CLI 5.90 or newer: `npm install -g @railway/cli` or `bash <(curl -fsSL railway.com/install.sh)`. Check with `railway --version`.
2. Sign in with `railway login` (it prints a pairing code when no browser opens), or export an account token as `RAILWAY_API_TOKEN`. Check with `railway whoami`.
3. Link the checkout once: `railway link --project 47929477-d4e1-42a9-98ef-73442ccab8e7 --environment production --service api`. The CLI keeps the link in `~/.railway/config.json`, outside the repository. Run `git status` afterwards. It must show nothing new.
4. Node 24.24.0 (`.node-version`), `openssl`, `gh` signed in to GitHub, and `jq`.
5. Wrangler runs through `npx --yes wrangler@4.173.1` inside `site/`. Sign in once with `npx --yes wrangler@4.173.1 login`.

## 1. First setup

Run these steps once, in order.

### 1.1 Create Postgres, the volume and the api service

```sh
npm ci --prefix .railway
railway config plan
```

The plan must say `Plan: 3 to add, 1 to change, 0 to destroy`: `+ Create database postgres`, `~ Set postgres source during creation`, `+ Create volume api-files`, `+ Create service api`. Warnings that an ignore pattern "matches no variable" are expected until the secrets below exist. Then apply:

```sh
railway config apply --yes
railway service status --service postgres
```

Wait until `postgres` shows a successful deployment. `api` has no deployment yet.

`railway config apply` sets on `api`: the Dockerfile builder, the pre-deploy command `node src/migrate.ts`, the health check `/api/health` with a 120 second timeout, one replica, the restart policy `ON_FAILURE` with 10 retries, 30 seconds of draining after SIGTERM, a 300 second pre-deploy limit, the volume at `/data`, and these variables: `DATABASE_URL` (a reference to `postgres`), `SITE_ORIGIN=https://legan.app`, `HOST=0.0.0.0`, `FILES_DIR=/data/files`, `LOG_LEVEL=info` and `RAILWAY_RUN_UID=0`.

`RAILWAY_RUN_UID=0` is the fix Railway names for images that run as a non-root user: Railway mounts volumes owned by root. The image's entrypoint (`server/docker-entrypoint.sh`) starts as root, makes `/data/files` belong to `node`, then runs Node as `node`.

### 1.2 Set the secrets on the backend

The edge secret, generated in your shell and never printed:

```sh
EDGE_SECRET=$(openssl rand -hex 32)
printf %s "$EDGE_SECRET" | railway variable set EDGE_SECRET --stdin --service api --skip-deploys
```

Keep this shell open. Step 1.5 puts the same value on the Worker.

Set each other variable the same way, with `printf %s "$VALUE" | railway variable set NAME --stdin --service api --skip-deploys`. Set only the variables that `server/src/platform/config.ts` on `main` reads today. A variable the code does not read yet does no harm, but a wrong format in one it does read stops the server at start. The table lists every variable `config.ts` reads, including the ones you never set by hand.

| Variable | Where the value comes from | Secret |
| --- | --- | --- |
| `DATABASE_URL` | Set by `railway config apply` as a reference to `postgres`. Never set it by hand | yes |
| `SITE_ORIGIN` | Set by `railway config apply` to `https://legan.app` | no |
| `HOST` | Set by `railway config apply` to `0.0.0.0` | no |
| `FILES_DIR` | Set by `railway config apply` to `/data/files`, on the volume | no |
| `LOG_LEVEL` | Set by `railway config apply` to `info` | no |
| `PORT` | Railway sets it. The image defaults it to 8787. Never set it by hand | no |
| `RAILWAY_GIT_COMMIT_SHA` | Railway sets it when it builds from a GitHub commit. Never set it by hand | no |
| `LEGAN_VERSION` | Set to the deployed commit at every deploy, in section 2 | no |
| `EDGE_SECRET` | `openssl rand -hex 32`, set above. The same value goes on the `legan-web` Worker in step 1.5 | yes |
| `RESEND_API_KEY` | Resend dashboard, API Keys, Create API key, Permission Sending access, Domain `legan.app` only. It sends sign-in mail and every other mail not sent from `TASK_EMAIL_DOMAIN`. Set it with `MAIL_FROM` or neither: one without the other stops the server at start. Without both, sign-in answers `mail_failed` | yes |
| `TASK_RESEND_API_KEY` | Resend dashboard, API Keys, Create API key, Permission Sending access, Domain `in.legan.app` only. It sends replies to task email, the mail from `TASK_EMAIL_FROM`, and nothing else. It needs `TASK_EMAIL_FROM`: one without it stops the server at start. Unset, replies use `RESEND_API_KEY`, which Resend refuses with 403 when that key is limited to `legan.app` | yes |
| `MAIL_FROM` | The sender on the Resend-verified domain, for example `Legan <sign-in@legan.app>` | no |
| `CHANNELS_EMAIL_SECRET` | `openssl rand -hex 32`, kept in the shell like `EDGE_SECRET`. The same value goes on the `legan-web` Worker in step 1.5, which signs task email from `in.legan.app` with it | yes |
| `CHANNELS_TOKEN_KEY` | `openssl rand -base64 32`, kept in the shell like `EDGE_SECRET` and saved in the password manager. It seals the Telegram bot tokens people connect (AES-256-GCM), so a database backup holds them only sealed. Unset, Telegram is not available: settings show it off and connecting a bot answers `channel_unavailable`. Anything but 32 bytes of base64 stops the server at start. A lost or changed key cannot be recovered: every person connects their bot again | yes |
| `TASK_EMAIL_DOMAIN` | Leave unset. It defaults to `in.legan.app` | no |
| `TASK_EMAIL_FROM` | The sender of replies to task email, an address on `TASK_EMAIL_DOMAIN` that Resend has verified, for example `Legan <task@in.legan.app>`. It needs `RESEND_API_KEY` and `MAIL_FROM`, and its replies go out with `TASK_RESEND_API_KEY`; an address on another domain stops the server at start. Without it, task email still becomes work but gets no email reply | no |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | Leave all unset while files live on the volume: with none set the server uses the disk store at `FILES_DIR`. Setting some but not all stops the server at start. See section 7 | yes |

`.railway/railway.ts` sets the five `railway config apply` rows under `env` and lists every name set by hand under `variables.ignore`, so `railway config apply` never changes or deletes them. When a module adds a variable to `config.ts`, add its name to that list and a row to this table in the same PR. `node ci/checks.mjs` fails when a name is missing from either place, or when either names a variable `config.ts` does not read.

Check the names, never the values: `railway variable list --service api --json | jq -r 'keys[]'`. Without the `jq`, that command prints the values.

### 1.3 Deploy for the first time

Follow section 2. The first deploy creates every table through the pre-deploy step.

### 1.4 Give the api service a public address

```sh
railway domain --service api --json
```

Note the `*.up.railway.app` host it prints. That is the backend origin, `BACKEND=https://<host>`. It is public but refuses every `/api/*` request that lacks the edge secret, except `GET /api/health`.

### 1.5 Connect the Worker

In the shell that still holds `EDGE_SECRET` and `CHANNELS_EMAIL_SECRET` (skip the second line if you did not set it):

```sh
cd site
printf %s "$EDGE_SECRET" | npx --yes wrangler@4.173.1 secret put EDGE_SECRET
printf %s "$CHANNELS_EMAIL_SECRET" | npx --yes wrangler@4.173.1 secret put CHANNELS_EMAIL_SECRET
cd ..
unset EDGE_SECRET CHANNELS_EMAIL_SECRET
```

`BACKEND_ORIGIN` is a plain variable in `site/wrangler.jsonc`, so it lives in the repository. Open a PR that sets `"BACKEND_ORIGIN": "https://<host>"` there, let it merge, then publish the Worker from a clean checkout of green `main`:

```sh
npm ci --prefix app && npm ci --prefix site && npm --prefix site run deploy
```

### 1.6 Check it

```sh
node ci/smoke.mjs https://legan.app --backend "$BACKEND" --version "$(git rev-parse origin/main)"
```

Every line must start with `pass`. Section 5 says what each check means.

### 1.7 Run the restore drill once

Follow section 4.3 and write the result in the drill log at the end of this file through a PR.

## 2. Deploy

Deploy with `node ci/ops.mjs`, from a clean checkout of `main`, after `git switch main && git pull --ff-only`. The site address defaults to `https://legan.app`; `--site-url <origin>` points it elsewhere.

```sh
node ci/ops.mjs status                 # what is live, read-only
node ci/ops.mjs deploy --dry-run       # the plan and every refusal, changes nothing
node ci/ops.mjs deploy                 # put origin/main live
node ci/ops.mjs deploy --commit <sha>  # put a green commit behind the tip live
```

`status` needs no credential for its basic view. It reads `/version.json` and `/api/health` from the site, and uses `git` and `gh`. It prints the commit the site and the backend each run, how many commits each is behind `origin/main`, which of `server/`, `runner/`, `site/` and `app/` those commits touch, any new migration in the backend's range, and the `ci` state of `origin/main`. Its `newest green` line names the newest commit on `main` whose `ci` run passed, how far it is behind the tip, which live parts it is ahead of, and the exact `git switch --detach <sha> && node ci/ops.mjs deploy --commit <sha>` line that deploys it. When a part serves a commit older than one it served before, it prints a `rolled back` line naming both, so nobody deploys over a rollback without noticing. For the site it reads that from the `history` in `/version.json`; for the backend from `railway deployment list` when `railway` is signed in, and otherwise it says the backend's state is unknown. It exits 0 when nothing needs deploying and 1 when something does.

`deploy` works out what to deploy from the same answers. The site is deployed when the commits since its live one touch `site/`, `app/`, `runner/` or the address rules, when its version answer is missing, or when it was built from a checkout with uncommitted changes. The backend is deployed when they change a file the backend image runs. `server/.dockerignore` is the one list of those files: a file under `server/` is a runtime file when the ignore file lets it into the image, and `server/Dockerfile` and `server/.dockerignore` always are. Test files (`*.test.ts`), `testing/` and `fixtures/` folders, markdown, pack metadata (`pack.yml`, `pack_todo.yml`), `tsconfig.json`, the lint config and `server/scripts/` are not, so a diff of only those leaves the live backend alone. Everything else under `server/` still counts, including an edit that only changes types: deploy does not read TypeScript, so a type-only edit to a runtime file restarts the backend. `deploy` prints the server files it judged, under `runtime` and `not runtime`, so you can see why. When a new kind of file goes into `server/` that the server never loads, add it to `server/.dockerignore`, which keeps it out of the image too. When nothing needs deploying it says so and exits 0, so a second run right after a successful one does nothing. `--site` or `--backend` limits it to one part, and deploys that part even when nothing it runs changed, as long as it is behind.

With many PRs merging, the tip of `main` is often still in CI. `--commit <sha>` deploys an earlier commit instead: it must be on `origin/main`, its own `ci` run must be green, and the checkout must be clean and at that commit (`git switch --detach <sha>`). When the tip's `ci` is not green, the refusal names the newest green commit and that command. `--commit` never rolls a part back: a part already running a newer commit is skipped, and asking for it with `--site` or `--backend` is refused with the `node ci/ops.mjs rollback --to <sha> --<part>` line that does it (section 3). When a part was rolled back, `deploy` prints one `note` line saying it moves that part forward past the commit it was rolled back from.

It refuses, and changes nothing, when:

- the checkout has uncommitted or untracked files, or `HEAD` is not `origin/main` (or the `--commit` commit);
- the newest `ci` run for that commit is not green;
- the backend release adds a migration and `--backup-taken <dump name>` does not name a dump from the last 24 hours (`node ci/ops.mjs backup db` prints the name, see section 4.2);
- only the backend is asked for while the runner changed and the Worker does not serve `origin/main` yet;
- `railway` or wrangler is missing or not signed in (exit 2).

Order: when the runner changed, the Worker goes first and the backend second (see "A release that changes the runner" below). Otherwise the backend goes first, so the new app never calls an endpoint the backend lacks. For the backend it sets `LEGAN_VERSION` with `--skip-deploys`, uploads `server/` with `railway up --detach`, and waits until `/api/health` answers the new full commit. For the site it runs `npm ci` for `app/` and `site/` and the site's `deploy` script, then waits until the site has settled, and, when the runner changed, until `/runner/manifest.json` answers the version in `runner/package.json`. Only then does the backend go. It waits instead of sleeping because the first loads after a publish are slow for 15 to 60 seconds. Every Railway call names the project, environment and service, so a different linked project cannot be hit. Each wait gives up after `--wait <seconds>` (600 by default). It ends with the smoke check (section 5), passing the commit each part runs, and prints its last line.

The site has settled when `/version.json` answers the new commit, the landing page loads, and a sample of the new release's hashed files answer 200, on `--settle-answers` checks in a row (24 by default) spaced `--settle-gap` seconds apart (5 by default), so the run covers about two minutes. The sample is up to `--settle-files` files (6 by default) with the newest stamp in the `files` map of `/version.json`, which are the files this release added. Every request opens a new connection. Any old commit, failed page or missing file starts the run again. The `ok` line says how long settling took, when the first new answer came, how many old answers it saw in all and after the first new one, and how many missing-file answers. If the site does not settle within `--wait`, the deploy fails at the site and prints the old commits, missing files and other answers it saw, with counts; smoke does not run.

Why one new answer is not enough. A deploy "take[s] up to a few seconds to reach every location", and until it has, "locations can use different deployment configurations"; a page from the new version can ask for a hashed file at a location still on the old version, whose asset manifest lacks it, and the Worker answers 404 ([Version skew and static assets](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/), [Deployment management](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/)). Each version carries its own asset manifest, and uploading a file does not add it to earlier versions. On 18 Dec the gap lasted longer than "a few seconds": `/version.json` answered the new commit after 1 s, smoke then saw the old commit, and a page loaded about a minute after a deploy got three 404s for files that release had published. Another deploy that day passed the old one-answer wait after 1 s and smoke 6/6, yet about 40 s later eight reads of `/version.json` from one machine gave seven new answers and one from the previous release, and a random query string did not change that. So old and new answers interleave from one client for at least tens of seconds after a publish. At one old answer in eight, 12 new answers in a row would still pass by luck about one time in five; 24 in a row passes by luck about one time in twenty-five, and the two-minute run matches the case where smoke passed two minutes after a failed one. Raise `--settle-answers` when the `ok` line keeps reporting old answers after the first new one. The check runs from one machine, so it reaches the Cloudflare location nearest to it and proves that location only; other locations settle on their own schedule. `site/scripts/carry.mjs` covers the other direction: old pages asking for old files at an updated location. The output of each platform command goes to a log file under the system temporary folder, and only its path is printed. The site deploy script's `Carried N files` line from `site/scripts/carry.mjs` is the exception: it is printed, because it holds only counts.

### Restart the backend

```sh
node ci/ops.mjs restart [--limit <seconds>]
```

`railway restart` never returns, although the restart happens. This command starts it, watches `/api/health` go away and come back with the same commit, then stops waiting for the CLI and prints the seconds of downtime. It exits 1 when the backend comes back with another commit, or when it has not gone away and come back within the limit (180 seconds by default).

### By hand

These are the steps the commands run. Use them when a command cannot run.

Deploys are manual, from a clean checkout of a `main` whose newest `ci` run is green.

```sh
git switch main && git pull --ff-only
test -z "$(git status --porcelain)" || echo "STOP: the checkout is not clean"
gh run list --workflow ci --branch main --limit 1 --json headSha,conclusion --jq '.[0]'
SHA=$(git rev-parse HEAD)
```

The `gh run list` line must show `"conclusion":"success"` and `headSha` equal to `$SHA`. Then:

```sh
railway variable set "LEGAN_VERSION=$SHA" --service api --skip-deploys
railway up server --path-as-root --service api --message "$SHA"
```

`railway up` uploads `server/` as the build root (it skips paths in `.gitignore`, and `server/.dockerignore` keeps tests and dev tools out of the image), builds `server/Dockerfile`, and streams the logs. Railway then:

1. Builds the image. `LEGAN_VERSION` reaches the build as a build argument and is baked into the image.
2. Runs `node src/migrate.ts` in a separate container (the pre-deploy step). The old deployment keeps serving meanwhile. If a migration fails, the deploy stops here and the old deployment keeps running.
3. Stops the old deployment: SIGTERM, then up to 30 seconds. The server stops taking connections, ends open streams, lets requests in flight finish for up to 25 seconds and exits 0.
4. Starts the new deployment. `main.ts` migrates again, which finds nothing to do, then listens.
5. Marks it Active once `GET /api/health` answers 200.

### A release that changes the runner

The Worker serves the installer and the runner files from `site/dist`, built from `runner/`. The backend tells each computer whether it is behind `LATEST_RUNNER_VERSION`. Publish the Worker first, then deploy the backend, so a computer is never told to update to a runner that `legan.app` does not serve yet, and the command the backend hands out always points at a script that exists:

```sh
npm ci --prefix app && npm ci --prefix site && npm --prefix site run deploy
curl -fsSI https://legan.app/install.sh | grep -i -E '^(content-type|cache-control)'
curl -fsSI https://legan.app/install.ps1 | grep -i -E '^(content-type|cache-control)'
curl -fsSL https://legan.app/runner/manifest.json | jq -r .version
```

The first two `curl`s show `text/plain; charset=utf-8` and `public, max-age=0, must-revalidate`. The second prints the version in `runner/package.json`. Then deploy the backend as above. Installed runners read the manifest within six hours (or when their service next starts) and move to the new version as soon as no run is in flight. Until then a computer that is behind shows it in Settings, and running its command again (no new code needed) updates it at once. A release that changes `runner/install/node.json` reaches computers only when the person runs the command again; their runner logs that.

### What a deploy looks like to a connected browser

Because `api` has a volume, Railway never runs two of its deployments at once, so a deploy has a short gap between steps 3 and 5 (Railway's volume docs say "there will be a small amount of downtime when re-deploying a service that has a volume attached"). Expect roughly 5 to 40 seconds during which `legan.app/api/*` answers 502 or 503 from Railway's edge. An open event stream ends when the old process stops. The browser reconnects with its cursor and replays what it missed. A request sent inside the gap fails and must be retried by the client. Runners keep long-polling and retry on their own. Deploy when few people are working.

Migrations run before the old deployment stops, so each migration must work with the code that is still running: add columns and tables, never rename or drop in the same release that stops using them.

### What a site deploy looks like to a browser

`npm --prefix site run deploy` makes a new Worker version, and each version serves only its own files. Cloudflare takes a few seconds to move every location to the new version (see [Version skew and static assets](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/)). Meanwhile a page can come from one version and its script from the other. The app's file names carry a content hash, so the other version answers that script with a 404. Before LEG-65 this left the app blank until the person reloaded by hand.

On the deploy of 5c10fd8 on 18 Dec, fresh loads of `/login` saw the two versions mixed for about 22 seconds. Successive loads went from the new version back to the old one and forward again. One load in that window failed twice and ended on an error panel.

Every app page first loads `/assets/app/recover.js`, a small script that is not hashed and that every version serves. When an app script, stylesheet or lazily loaded chunk fails to load, it asks `/version.json` (not cached) whether legan.app answers:

- **It answers.** The file is missing because a deploy is under way. The page says "Updating Legan…" and reloads after 1, 2, 3, 4, 5, 6 and 9 seconds, about 30 seconds in all. It stops as soon as a load draws. If the last try fails, it shows "Legan didn’t finish updating" with a Reload button and makes no automatic reload for ten minutes.
- **It does not answer.** The network is down. The page shows "Legan can’t be reached. Check your connection, then reload." with a Reload button. It does not reload on its own until the browser reports it is back online.

A reload runs the app's normal `pagehide` handling, as a manual reload does. `recover.js` always reloads the whole page rather than retrying one file. A fresh page also fixes an old page whose files the new version no longer has. A missing file is never treated as a connection problem. So during and just after a site deploy:

- A person who opens Legan gets the new app at once, or after a few automatic reloads, with "Updating Legan…" on screen meanwhile.
- A person with Legan open keeps working. If they open a part of the app whose file is gone, the page reloads.
- Nobody sees a blank page, and no page reloads without limit.

`npm --prefix site run deploy` also runs `site/scripts/carry.mjs` between the check and `wrangler deploy`, so the new version serves the previous release's files too. The step reads legan.app without cookies and collects:

- every hashed file reachable from `/`, `/login`, the app shell and a missing page, following imports and stylesheet fonts;
- the files that the live `/version.json` lists as first deployed less than 24 hours ago.

It copies the ones this build lacks into `site/dist`, never overwriting a file or copying HTML. It then writes the full list with first-deployed times into the new `/version.json`, adds the live commit to the front of its `history` list (section 3 reads it), and prints `Carried N files (… KB) from <commit>`. If legan.app cannot be read, it says so and the deploy goes on without them. An old page that asks the new version for its files then gets them with no 404 and no reload. The reverse, a new page whose file reaches a location still on the old version, cannot be fixed this way, because an old version never has newer files. `recover.js` covers that case.

`npm --prefix site run check` proves this in Chromium. It hides the sign-in script for eight seconds and expects "Updating Legan…", then the sign-in form with no click, after 3 to 7 loads. It hides the script for good and expects eight loads, then the panel, then no more requests. It drops the connection and expects the "can’t be reached" panel with no reload. It makes an open page import a missing chunk and expects one reload. The build also fails when an app page loads its module script before `recover.js`.

After a site deploy, check from a shell with no cookies:

```sh
curl -fsS https://legan.app/version.json
curl -fsS https://legan.app/login | grep -o '<script[^>]*>' | head -2
for page in login acme; do curl -fsS "https://legan.app/$page" | grep -oE '/assets/app/[^"]+' | sort -u | while read -r file; do echo "$(curl -s -o /dev/null -w '%{http_code}' "https://legan.app$file") $file"; done; done
```

The first prints the commit you deployed and, under `files`, every hashed file this release serves with the time it was first deployed. The previous release's files are listed there too. The second prints the `recover.js` tag before the module script. The loop prints `200` for every file. Then open `https://legan.app/<your workspace>` in a fresh window. The app draws. In the first 30 seconds after a deploy it may first say "Updating Legan…" and reload a few times. A watcher that loads pages during a deploy should wait 35 seconds for a page to draw, not less, before it counts that page as failed.

### See that it finished

The deploy is done when the site answers with the new commit:

```sh
for i in $(seq 1 30); do node ci/smoke.mjs https://legan.app --backend "$BACKEND" --version "$SHA" && break; sleep 10; done
```

It passes within five minutes, or the deploy failed. On a failure read `railway deployment list --service api` (the newest row's status is `SUCCESS`, `FAILED` or `CRASHED`) and `railway logs --service api --build --lines 200` or `railway logs --service api --deployment --lines 200`.

## 3. Roll back

```sh
node ci/ops.mjs rollback --previous --dry-run                      # the plan and every refusal, changes nothing
node ci/ops.mjs rollback --previous [--site] [--backend]           # each part back to the commit it served before
node ci/ops.mjs rollback --to <sha> [--site] [--backend]           # both parts, or one, back to a commit on main
node ci/ops.mjs rollback ... --backup-taken legan-<UTC time>.dump  # needed when the rollback crosses a migration
```

Run it from any checkout of `rickvu309/legan`, clean or not: it builds the old commit in a temporary worktree it makes and removes, also when a step fails.

**Where "previous" comes from.** The site's `/version.json` carries a `history` list, newest first, of the commits that served before the live one (up to 20). `site/scripts/carry.mjs` writes it during every site deploy and rollback, from the live `/version.json`, so it lives on the site itself and anyone can read it. Releases deployed before this list existed have none, and `--previous` then refuses for the site and asks for `--to`. The backend's comes from `railway deployment list --json` for `api`: the commit of each deployment is the full commit in its metadata (`deploy` passes it as the deployment message). For each part, "previous" is the newest earlier commit that is an ancestor of the live one. When a part already serves a commit older than one it served before, it has been rolled back, and `--previous` does nothing for it, so a second run does nothing. To go further back, use `--to`.

**Order.** The reverse of deploy's order. When the runner did not change between the two commits, the site goes first: the older app only calls endpoints the newer backend still has, while the older backend could lack an endpoint the newer app calls. When the runner changed, the backend goes first: it stops telling computers to move to the newer runner before the site stops serving that runner. Computers that already updated keep the newer runner until the next release.

**The backend.** When Railway still keeps the image of a deployment that ran the target commit (`canRollback`, 72 hours on Hobby and 120 on Pro, per https://docs.railway.com/pricing/plans), it runs Railway's own rollback, `railway api 'mutation($id: String!) { deploymentRollback(id: $id) }' --var id=<id>`, which restores that deployment's image and variables. The deployment id comes from a `railway deployment list` that names the project, environment and service, and the command checks the deployment's project id before the mutation, because `railway api` takes no such flags. Otherwise it redeploys the old commit from the worktree as `deploy` does: `railway variable set LEGAN_VERSION=<sha> … --skip-deploys`, then `railway up server --path-as-root … --detach --message <sha>`. Either way it waits until `/api/health` answers the old commit.

**The site.** In the worktree it runs `npm ci` for `app/` and `site/` and `npm --prefix site run build`, then the carry step from this checkout (so it runs even for a commit older than `carry.mjs`), then `npx --yes <the wrangler that commit pins> deploy`. The carry step copies the bad release's hashed files into the old build, so pages opened from the bad build keep their files and do not go blank. It waits until `/version.json` answers the old commit and the landing page loads, and, when the runner changed, until `/runner/manifest.json` answers the old commit's runner version.

**Migrations.** Migrations only go forward, and a rollback leaves them applied. The old backend then runs on the newer schema. That is safe because of the add-only rule in section 2: `migrate()` skips applied migrations it does not know, and the code names its columns or reads extra ones it ignores. The command lists every migration added after the target and refuses when one of them drops or renames a table or column, or is marked with a `Destructive-migration:` line (the rule `ci/checks/destructive.mjs` enforces). It then says to restore the database from a backup instead (section 4.4). It prints a `note` for an added `NOT NULL` column with no default, because the old backend's inserts into that table fail. When a migration lies between the two commits it needs `--backup-taken <dump name>` from the last 24 hours, as `deploy` does.

It also refuses a target that is not on `origin/main`, a target whose `ci` run is not green, a part that serves a commit older than the target (asked with `--site` or `--backend`; skipped otherwise), and missing `railway` or wrangler sign-in (exit 2). A part already at the target is skipped. It ends with the smoke check against the commit each part runs and prints a `live` line per part. When a step fails it stops, says which parts were rolled back and what each serves, removes the worktree, and exits 1; running the same command again finishes the rest.

### By hand

Fastest, within 72 hours of the deployment being replaced:

```sh
railway deployment list --project 47929477-d4e1-42a9-98ef-73442ccab8e7 --environment production --service api --json
railway api 'mutation($id: String!) { deploymentRollback(id: $id) }' --var id=<deployment id of the last good row>
```

The dashboard does the same: `api`, Deployments, the last good deployment, the menu, Rollback. Check with the smoke command from section 2, passing the old commit as `--version`.

Older than that, deploy the old commit again:

```sh
git switch --detach <good commit>
SHA=$(git rev-parse HEAD)
railway variable set "LEGAN_VERSION=$SHA" --service api --skip-deploys
railway up server --path-as-root --service api --message "$SHA"
git switch main
```

The site by hand: `git worktree add --detach /tmp/legan-good <good commit>`, then in it `npm ci --prefix app && npm ci --prefix site && npm --prefix site run deploy`, then `git worktree remove /tmp/legan-good`. A commit older than the `history` list loses that list; the next deploy starts it again.

## 4. Back up and restore

### 4.1 What Railway gives on each plan

- Railway's backups page (https://docs.railway.com/volumes/backups) describes manual backups and Daily (kept 6 days), Weekly (kept 27 days) and Monthly (kept 89 days) schedules for any service with a volume, Postgres included. It says new template databases in Pro and Enterprise workspaces start with all three schedules on, and "everything else starts with no schedule". A restore mounts the backup as a new volume next to the old one, which is kept, and redeploys.
- Railway's database tools page (https://docs.railway.com/ai/agent-database-tools) says "Manual backups and backup schedules require the Pro plan" and "Turning on point-in-time recovery requires the Pro plan".
- So on **Hobby**, which this workspace is on, plan on no Railway-made backups. Open `postgres`, Backups once to confirm. On **Pro**, turn on Daily and Weekly in that tab for `postgres` and `api-files`, and keep the steps below as the copy that lives off Railway.

The commands below work on every plan. They run scripts from `.railway/` inside the `postgres` container through `railway ssh`, keep dumps on the Postgres volume under `/legan-backups`, copy dumps and files off Railway with `railway volume files download`, and check every copy. CI runs the same scripts against Railway's Postgres 18 image on every change to them. The volume on `postgres` is `postgres-volume`; `railway volume list --json` shows it if that ever changes, and `--db-volume <name>` passes another one.

Files stay on the `api-files` volume for v0.1.1. The checked copy below is their backup until storage is redesigned with the knowledge system.

### 4.2 Back up

```sh
node ci/ops.mjs backup db
node ci/ops.mjs backup files
```

`backup db` runs `.railway/pg-backup.sh` in `postgres`, downloads the new dump to `~/legan-backups/`, and compares its sha256 and size with the line the script printed. It ends with `database dump legan-<UTC time>.dump copied, hash matches` and exits 1 on any difference, keeping the bad copy as `<name>.mismatch`. The volume keeps the newest 7 dumps.

`backup files` reads `id, sha256, size` of every row of `files_files` with a read-only query, then downloads the whole `/files` folder of `api-files` to `~/legan-backups/files-<UTC time>` and hashes every file. It ends with one line of counts:

```text
files copy files-<UTC time>: 97 rows, 97 matched, 0 missing, 0 wrong, 4 without a row (channels/email)
```

Files without a row are raw inbound mail kept by the channels module. Their names carry their own hash, and the command checks them against it. It exits 1 when any row has no file with the same hash and size, or a channels file does not match its name. It writes `files-<UTC time>.manifest.json` next to the folder: keys, ids, hashes and sizes, no names and no contents. Check a copy again later, offline, with:

```sh
node ci/ops.mjs backup check ~/legan-backups/files-<UTC time>
```

Copies are readable only by you (folders 700, files 600). `--out <folder>` puts them elsewhere and `--json` prints one JSON object. No command prints a file name, a file's contents or a variable's value.

Take a backup before every deploy that adds a migration and before every restore.

#### By hand, if the command cannot run

`--volume` belongs to `railway volume files`, so it comes before `download` or `upload`. The CLI rejects it after them.

```sh
railway ssh --service postgres -- "echo $(base64 -w0 .railway/pg-backup.sh) | base64 -d | sh"
```

It prints `backup /legan-backups/legan-<UTC time>.dump sha256 <hash> bytes <size>`. Copy the dump and compare the hash by eye:

```sh
mkdir -p -m 700 ~/legan-backups
railway volume files --volume postgres-volume download /legan-backups/legan-<UTC time>.dump ~/legan-backups/legan-<UTC time>.dump
sha256sum ~/legan-backups/legan-<UTC time>.dump
railway volume files --volume api-files download /files ~/legan-backups/files-$(date -u +%Y%m%dT%H%M%SZ)
```

To check the files by hand, list the rows with `railway ssh --service postgres -- "PGOPTIONS='-c default_transaction_read_only=on' psql -X -At -c 'select account_id, id, sha256, size from files_files'"` and compare each with `sha256sum <copy>/<account_id>/<id>`.

### 4.3 Restore drill

```sh
node ci/ops.mjs drill
```

The database half runs `.railway/pg-restore-drill.sh` for the newest dump on the volume (`--dump legan-<UTC time>.dump` picks another). The script restores it into a scratch database next to the live one, compares row counts table by table, and drops the scratch database. It never touches the live database. The command counts the tables that match the live database, the ones that grew since the dump, and the ones that need a look (fewer rows live, or a table on one side only), compares the dump's hash with your local copy when you have one, and fails unless the script ends with `drill ok`.

The files half copies the newest `~/legan-backups/files-*` into a scratch folder and checks every file against its manifest (`--files <folder>` picks another). It never touches the live files. `--only db` or `--only files` runs one half. It ends with:

```text
drill ok: database dump legan-<UTC time>.dump restored with 31 tables; files copy files-<UTC time> restored with 101 of 101 files matching
```

Write the date, the dump name, its hash and that line in the drill log below.

By hand: `railway ssh --service postgres -- "echo $(base64 -w0 .railway/pg-restore-drill.sh) | base64 -d | sh -s -- /legan-backups/legan-<UTC time>.dump"`. It prints `drill file ... sha256 <hash>`, a table of `table rows_in_backup rows_live_now`, and ends with `drill ok: ...`.

### 4.4 Restore the database

This overwrites the live database with the dump. Everything written after the dump is lost.

1. Back up first (4.2), so the restore itself can be undone.
2. If the dump is only on your computer, put it back on the volume: `railway volume files --volume postgres-volume upload ~/legan-backups/<name>.dump /legan-backups/<name>.dump`.
3. Stop the backend so nothing writes during the restore: `railway down --service api --yes`. `legan.app/api/*` answers 502 or 503 from now on.
4. Restore. The second argument must be the database name, `railway`, or the script refuses:

   ```sh
   railway ssh --service postgres -- "echo $(base64 -w0 .railway/pg-restore.sh) | base64 -d | sh -s -- /legan-backups/<name>.dump railway"
   ```

   It runs `pg_restore --clean --if-exists --single-transaction`, so a failure leaves the database as it was. It ends with `restore done: <n> applied migrations`.
5. Deploy the commit that was running (section 2, after `git switch --detach <commit>`), or a newer one. The pre-deploy step applies any migration the dump is missing.
6. Run the smoke check.

To restore files: `railway volume files --volume api-files upload ~/legan-backups/files-<time> /files`. Run `node ci/ops.mjs backup check ~/legan-backups/files-<time>` first.

If `railway ssh` cannot run a command (it fails or hangs), open a shell with `railway ssh --service postgres`, paste the script's contents, and run it with `sh`.

## 5. Smoke check

```sh
node ci/smoke.mjs <site origin> [--backend <direct backend origin>] [--version <commit>] [--site-version <commit>] [--timeout <ms>]
```

| Check | Passes when | A failure means |
| --- | --- | --- |
| `landing` | `GET /` on the site is 200 HTML | The Worker or its assets are down |
| `site version` | Only with `--site-version`. `GET /version.json` on the site is 200 with that `commit`, built from a clean checkout. The site build writes the commit into `dist/version.json` and the Worker serves it uncached | Another Worker build is live, the publish has not reached this edge yet, or the build had uncommitted changes |
| `site health` | `GET /api/health` through the site is 200 with `ok: true` and, with `--version`, that version | The backend is down, the database is unreachable, another build answered, or the Worker has no `BACKEND_ORIGIN` |
| `site edge secret` | A `POST /api/edge-probe` from a foreign origin through the site gets 403 `origin_refused` | The Worker's `EDGE_SECRET` is missing or differs from the backend's: the backend answered 404 |
| `backend health` | `GET /api/health` on the backend origin is 200 | Railway's health check would fail too |
| `backend refuses` | The same probe sent straight to the backend, with no secret, gets 404 `not_found` | `EDGE_SECRET` is not set on the backend, so anyone can call it directly |

It prints one line per check and exits 1 when any check fails. `ci/smoke.test.mjs` tests it against the real Worker code, and the `image` lane runs it against the built image.

## 5.0 Signed-in live check

After a deploy, run `node ci/dev.mjs live`. It starts `.github/workflows/live.yml` on `main`, and a GitHub runner walks https://legan.app signed in as the CI check account: it reads the pages in `ci/verify/live/check.steps` and adds and deletes one plain issue. It pairs no computer and starts no agent. It prints pass or fail with the failing lines and downloads the pictures into `.legan/live/<run id>/`. No browser starts on this machine.

The account owns the workspace "Legan CI check" at `/legancicheck`, and the check refuses a session of any other workspace. Its session is the `LEGAN_LIVE_SESSION` secret of the `live-check` GitHub environment, which only `main` may use. A session lasts 30 days and each check pushes that out by another 30, so it lapses only after a month with no check. Mint it the first time, and after a lapse, from a terminal with the account's mailbox at hand:

```sh
node ci/verify.mjs live mint --site https://legan.app --email <the account's address> --out ~/legan-live-session
gh secret set LEGAN_LIVE_SESSION --env live-check < ~/legan-live-session && rm ~/legan-live-session
```

`node ci/dev.mjs live --stack` runs the same check on a fresh local stack on the runner, with a new account and no secret. Until the secret exists, the site check says it skipped and exits 2.

## 5.1 Acceptance run

`ci/acceptance.mjs` drives the whole beta scenario (sign in, connect a computer, project files, a report with a question, document and deck editing, versions, exports, email and Telegram, stop, rerun, a lost run, disconnect, another account, reopen) through the public HTTP API and the browser client in `app/src/lib/remote/`, with the real runner and a real Claude Code. It writes `acceptance-record.md` and the exported files to its output folder. The record holds ids, states, counts and sizes, never bodies, codes, tokens or cookies.

```sh
node ci/acceptance.mjs                         # local: a real server from server/ on an embedded Postgres, real claude on haiku
node ci/acceptance.mjs --stand-in --quick      # local, no claude: the machinery only, about 2 minutes
node ci/acceptance.mjs --site https://legan.app --cookie-file <file> [--second-cookie-file <file>] [--out <dir>]
```

Live mode needs `claude` signed in on the machine that runs it, and the `__Host-legan_session` cookie of an account signed in at legan.app, in a file readable only by you (the cookie pair, a `Cookie:` header line or the bare value). It pairs this machine as a computer of that account and removes it at the end. It refuses to start, with exit 2, when the account already has a computer online, because a second runner on the account makes steps c1, g4 and g5 fail. Stop that runner or remove the computer first. Before it starts, it removes offline computers named “Acceptance computer” left by an earlier run and only names any other offline computer. Its runs name its own computer, except the g5 run that checks a run with no chosen computer waits. Step z1 at the end removes every computer the run paired and puts `settings/computer` back, also after a failure or Ctrl-C, and lists the records the run left. It cannot sign inbound email or post Telegram updates (the secrets stay on the backend), restart the deployed server, or read the sign-in and reply mail; those steps are skipped and say so in the record. The second-account step needs `--second-cookie-file` from a different account. It is not a CI lane: the lost-run step waits for the 60-second lease on the real clock, so even the stand-in path takes about 2 minutes.

## 5.2 Clean up throwaway runners

Live checks install runners in throwaway homes, such as `/tmp/legan-live-acc/<name>-home`, with `HOME=<folder>`.

```sh
node ci/ops.mjs runners list --root /tmp/legan-live-acc
node ci/ops.mjs runners sweep --root /tmp/legan-live-acc --dry-run
node ci/ops.mjs runners sweep --root /tmp/legan-live-acc --keep telegram-home
```

A throwaway home is a folder right under the root that holds `.legan`. `list` shows each one as `live` or `dead`, its size, its pids and its computer's name. A runner counts as live when a process has `<home>/.legan/` in its command line, never by process name alone. `sweep` runs each home's own `.legan/bin/legan uninstall` with `HOME` set to that home, checks the runner stopped, and deletes the home. It asks before touching a live runner unless `--yes`, skips homes named with `--keep` (a name under the root, or a path), skips a home with a login service file, and never looks outside the root. It refuses your home folder or a folder above it as the root. Uninstall asks Legan to forget the computer; the sweep ends with the names of computers it could not confirm were forgotten, and exits 1 until you remove them in Legan, Settings, Computers.

## 6. Read the logs for one request, run or account

The backend writes one JSON line per event. Every line of a request carries `requestId`, and the response carries it as `x-request-id`. Lines about a run carry `runId`, and lines about an account carry `accountId`.

```sh
railway logs --service api --since 24h --filter '"req_01JABCDEFGHJKMNPQRSTVWXYZ0"'
railway logs --service api --since 1w --filter '"run_01JABCDEFGHJKMNPQRSTVWXYZ0"'
railway logs --service api --since 1w --filter '"acct_01JABCDEFGHJKMNPQRSTVWXYZ0"'
railway logs --service api --since 1h --filter '@level:error'
```

Add `--json` for machine-readable lines. `railway logs --service api --http --since 1h --filter '@httpStatus:>=500'` shows Railway's own edge log of requests. Logs never contain codes, tokens, cookies or document bodies.

## 7. Switch files to Cloudflare R2 later

Files live on the `api-files` volume today. The architecture's target is R2, and the S3 file store in `server/src/platform/files.ts` is ready for it: it stores each file under the same key the disk store uses as its path under `FILES_DIR`.

1. Create the bucket: `cd site && npx --yes wrangler@4.173.1 r2 bucket create legan-files && cd ..`.
2. Create its S3 credentials in the Cloudflare dashboard: R2, Manage API tokens, Create API token, permission Object Read & Write, applied to the `legan-files` bucket only. It shows an Access Key ID and a Secret Access Key once. The endpoint is `https://<Cloudflare account id>.r2.cloudflarestorage.com` and the region is `auto`.
3. Set `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` on `api` with `printf %s "$VALUE" | railway variable set NAME --stdin --service api --skip-deploys`.
4. Copy the files before the deploy: download them (`railway volume files --volume api-files download /files ./legan-files`), then upload them with the same keys using any S3 client pointed at the R2 endpoint, for example `aws s3 sync ./legan-files s3://legan-files --endpoint-url <endpoint>`. Files uploaded between this copy and the deploy stay on the volume, so copy again right after the deploy.
5. Deploy (section 2) and check that an existing file downloads.
6. In a PR, remove the volume, `FILES_DIR` and `RAILWAY_RUN_UID` from `.railway/railway.ts`. Apply it with `railway config plan` then `railway config apply --yes --confirm-destructive`. Without a volume Railway overlaps the old and new deployments again, so deploys no longer have the gap from section 2.

## What has not been proven on Railway yet

The `image` lane proves the image, the migrations, the edge secret, the volume ownership fix, SIGTERM and the backup scripts in Docker. These steps have only been read in Railway's docs and CLI help, and the first real deploy proves them:

- That `railway up server --path-as-root` builds from `server/Dockerfile`, and that `LEGAN_VERSION` reaches the build.
- That the pre-deploy step and `RAILWAY_RUN_UID=0` behave as described, and how long the deploy gap really is.
- That `railway ssh -- "<command>"` runs the command through a shell and returns its output.
- That with a volume Railway stops the old deployment before it starts the new one, and runs the pre-deploy step while the old one still serves.
- That Hobby has no Railway backups.

## Drill log

| Date (UTC) | Who | Dump | sha256 | Result |
| --- | --- | --- | --- | --- |
| 2026-12-16 | Lead agent | `legan-20261216T220405Z.dump` (55,875 bytes) | `2c8dd95d5a5b4dd6fd507868c0589bbfcc4c79b61338b1615cf80d396b03b420` | `drill ok: the backup restored into legan_restore_drill with 10 applied migrations, and legan_restore_drill was dropped`. The database held no account data yet: 29 tables matched, 28 of them at 0 rows. Run the drill again once real data exists. |
| 2026-12-17 | Lead agent | `legan-20261217T033941Z.dump` (133,232 bytes) | `f46f723528e419e0035313ba406027d43a5914b48de7ec2ad4695222ed7ea420` | `drill ok: the backup restored into legan_restore_drill with 12 applied migrations, and legan_restore_drill was dropped`. First drill with real data, taken right after the live acceptance run: 31 tables matched, among them 2 accounts, 2 workspaces, 121 workspace records, 12 runs with 69 events, 14 files and 15 document versions. |
