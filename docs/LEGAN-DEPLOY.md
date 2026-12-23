# Deploying the Legan backend

Use `node ci/ops.mjs status`, `deploy`, `restart`, `rollback`, `backup`, and `drill` from a clean checkout of `main`. Never paste secrets into commands, files, PRs, or chat.

## External infrastructure

| Fact | Value |
| --- | --- |
| Railway project | `legan`, id `47929477-d4e1-42a9-98ef-73442ccab8e7`, environment `production` (Hobby plan: no automatic Railway backups; run `node ci/ops.mjs backup`) |
| Services | `api` (`server/Dockerfile`, volume `api-files` at `/data`), `postgres` (Postgres 18, private network) |
| Backend origin | `https://api-production-cd61333c.up.railway.app` (`asia-southeast1`), configured in `site/wrangler.jsonc` |
| Cloudflare Worker | `legan-web` on `legan.app`; Email Routing catch-all on `in.legan.app` forwards to Worker (`wrangler.jsonc` intentionally omits `addresses`) |
| Docs Worker | `legan-docs` on `docs.legan.app` (custom domain), static assets from `docs-site/dist`, configured in `docs-site/wrangler.jsonc` |

## Tools

Install Railway CLI (`railway login`, link project `47929477-d4e1-42a9-98ef-73442ccab8e7`), Node 24 (`.node-version`), `openssl`, `gh`, `jq`, and Wrangler (`npx --yes wrangler@4.173.1 login`).

## Variables

| Variable | Where the value comes from | Secret |
| --- | --- | --- |
| `DATABASE_URL` | Set by `railway config apply` as reference to `postgres` | yes |
| `SITE_ORIGIN` | Set by `railway config apply` to `https://legan.app`. Install commands and Telegram hooks use it | no |
| `TASK_ORIGIN` | Set by `railway config apply` to `https://task.legan.app`; apply it only after that domain is live. The second address the server accepts changes from, and the one that links in emails and Telegram messages open. When it is not set, it equals `SITE_ORIGIN` | no |
| `HOST` | Set by `railway config apply` to `0.0.0.0` | no |
| `FILES_DIR` | Set by `railway config apply` to `/data/files` | no |
| `LOG_LEVEL` | Set by `railway config apply` to `info` | no |
| `DECK_ENGINE` | `on` or `off`, in small letters; any other value stops the server from starting. When it is not set, the server's own default counts: `on`. `railway config apply` sets it to `on`. To go back, set it to `off` on `api` in Railway: the server restarts, new decks come from the old engine, and every deck stays readable. Change it in `.railway/railway.ts` too, or the next apply turns the engine on again | no |
| `DECKS_WORKING`, `DECKS_AWAKE` | Defaults 4 and 8. How many deck calls run at once, and how many idle deck processes stay ready. Each process holds about 240 MB | no |
| `DECK_MEMORY_MB` | Default 700. A deck process that passes it is ended, and the deck stays as it was before that call | no |
| `PORT` | Set by Railway (default 8787) | no |
| `RAILWAY_GIT_COMMIT_SHA` | Set by Railway from GitHub build | no |
| `LEGAN_VERSION` | Set to deployed commit during deploy | no |
| `EDGE_SECRET` | `openssl rand -hex 32`; shared with `legan-web` Worker | yes |
| `RESEND_API_KEY` | Resend Sending key scoped to `legan.app` (paired with `MAIL_FROM`) | yes |
| `TASK_RESEND_API_KEY` | Resend Sending key scoped to `in.legan.app` (paired with `TASK_EMAIL_FROM`) | yes |
| `MAIL_FROM` | Verified sender on `legan.app`, e.g. `Legan <sign-in@legan.app>` | no |
| `CHANNELS_EMAIL_SECRET` | `openssl rand -hex 32`; shared with `legan-web` Worker for inbound email HMAC | yes |
| `CHANNELS_TOKEN_KEY` | `openssl rand -base64 32`; seals Telegram bot tokens (AES-256-GCM; losing it invalidates connected bots) | yes |
| `TASK_EMAIL_DOMAIN` | Defaults to `in.legan.app` | no |
| `TASK_EMAIL_FROM` | Verified sender on `TASK_EMAIL_DOMAIN`, e.g. `Legan <task@in.legan.app>` | no |
| `LEGAN_LOOPBACK_PROXIES` | Never set in production. Tests set it to `on` to use proxies on loopback addresses. The server refuses to start with it unless `SITE_ORIGIN` and `TASK_ORIGIN` are localhost | no |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | Unset while using `/data/files`; set all five together when switching to Cloudflare R2 | yes |

## 2. Deploy

Run `node ci/ops.mjs deploy` from a clean checkout of `main` (or `git switch --detach <commit>` followed by `node ci/ops.mjs deploy --commit <commit>` for a specific commit). Deploy settling waits across 24 checks / 2 minutes because Cloudflare edge PoPs serve old and new Worker assets briefly during rollout (`site/scripts/carry.mjs` preserves prior hashed assets). Add-only migrations stay safe across rolling deploys.

## Deploy the docs

The docs at `docs.legan.app` deploy on their own; the backend deploy does not touch them. From a clean checkout of `main`, run `bun install --frozen-lockfile --cwd app`, then in `docs-site/` run `bun install` and `bun run deploy`. It builds and checks the site, carries the hashed files the live docs still use (`docs-site/scripts/carry.mjs`, so pages open during the rollout keep loading), then runs `npx --yes wrangler@4.173.1 deploy`. Check with `curl -I https://docs.legan.app/` (200 with the security headers) and `curl -H 'Accept: text/markdown' https://docs.legan.app/` (Markdown). To roll back, run `npx --yes wrangler@4.173.1 rollback` in `docs-site/`. Add a renamed page's old URL to `docs-site/worker/redirects.js`.

## 3. Roll back

Run `node ci/ops.mjs rollback --to <commit>`. Rollbacks fail closed if a destructive migration ran since the target commit; restore from backup instead (section 4.4).

## 4. Back up and restore

Run `node ci/ops.mjs backup db` and `node ci/ops.mjs drill` (Railway Hobby has no automatic backups).

### 4.4 Restore the database

Overwrites the live database with the dump:

1. Back up first (`node ci/ops.mjs backup db`).
2. Upload the dump if local: `railway volume files --volume postgres-volume upload ~/legan-backups/<name>.dump /legan-backups/<name>.dump`.
3. Stop the backend: `railway down --service api --yes`.
4. Restore (`pg_restore --clean --if-exists --single-transaction`):
   `railway ssh --service postgres -- "echo $(base64 -w0 .railway/pg-restore.sh) | base64 -d | sh -s -- /legan-backups/<name>.dump railway"`
5. Restore the target service build (`node ci/ops.mjs rollback --to <commit>`, or `node ci/ops.mjs deploy` for current `main`), then run `node ci/smoke.mjs https://legan.app`.

## Drill log

| Date (UTC) | Who | Dump | sha256 | Result |
| --- | --- | --- | --- | --- |
| 2026-12-16 | Lead agent | `legan-20261216T220405Z.dump` (55,875 B) | `2c8dd95d5a5b4dd6fd507868c0589bbfcc4c79b61338b1615cf80d396b03b420` | Restored into `legan_restore_drill` (10 migrations, 29 tables), dropped. |
| 2026-12-17 | Lead agent | `legan-20261217T033941Z.dump` (133,232 B) | `f46f723528e419e0035313ba406027d43a5914b48de7ec2ad4695222ed7ea420` | Restored into `legan_restore_drill` (12 migrations, 31 tables with real data), dropped. |
