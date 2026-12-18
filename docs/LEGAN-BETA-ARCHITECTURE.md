# Legan Beta architecture

This is the contract every backend, runner and web change builds against. It turns the proposals in the Linear document "Legan Beta v0.1.1" into decisions. Change this file in the same pull request that changes a decision.

Each decision is marked **decided** (chosen, build on it) or **to verify** (chosen, but not yet proven on the deployed product).

## The shape

```text
Browser ── HTTPS ──> legan.app (Cloudflare Worker "legan-web")
                       ├─ /            landing page, static
                       ├─ /<workspace>, /login the product, static bundle
                       └─ /api/*       passed through to the backend
                                          │
                              Backend (one Node process, Railway)
                              ├─ Postgres            all records
                              ├─ File store (S3 API) uploaded and produced files
                              └─ Resend              sign-in email
                                          ▲
                                          │ HTTPS, the computer calls out
                              Runner on the user's computer
                              └─ Claude Code or Codex
design.legan.app ── Storybook (Cloudflare Worker "legan-storybook")
```

The browser store is a replica. The backend holds the truth, and its modules are the only writers of anything a module owns. Everything reaches the browser as record changes over one stream.

## Decisions

| Topic | Decision | State |
| --- | --- | --- |
| Hosting | Backend on Railway, built from `server/Dockerfile`, with Railway's Postgres 18. Settings live in `.railway/railway.ts`. Static web and `/api` pass-through on a Cloudflare Worker at legan.app. Design system at design.legan.app. [LEGAN-DEPLOY.md](LEGAN-DEPLOY.md) holds every command. | to verify |
| Language | TypeScript run directly by Node 24, no build step. Only erasable syntax: no `enum`, no parameter properties, no namespaces. | decided |
| HTTP | Hono on `@hono/node-server`. zod parses every request body, query and config value at the edge of the process. | decided |
| Database | PostgreSQL through `pg`. Plain SQL, no ORM. SQL must run on Postgres 16 and newer. | decided |
| Tests | `node --test` against a real Postgres started by `embedded-postgres`. No mocks of our own modules. | decided |
| Files | One `FileStore` interface with a disk adapter and an S3 adapter. Tests and local runs use a temp folder. The first deploy uses the disk adapter on a Railway volume at `/data/files`, because it sets no `S3_*` variables. Cloudflare R2 through the S3 adapter comes later, and the runbook says how to switch. | to verify |
| Sign-in | Email only. One email carries a 6-digit code and a link. Both are single use and expire in 10 minutes. | decided |
| Session | Random 256-bit token in the `__Host-legan_session` cookie (HttpOnly, Secure, SameSite=Lax). Stored hashed. 30 days, sliding. | decided |
| Runner link | The runner long-polls the backend over HTTPS. No inbound port on the user's computer, no WebSocket. | decided |
| Browser updates | Server-sent events on one stream, replayed from the database by cursor. Railway closes any response after 15 minutes, or after 5 minutes without data, so every stream client reconnects from its cursor. | decided |
| Change wake-ups | Postgres `LISTEN/NOTIFY` wakes stream listeners. During a deploy the old and new processes run at once, so an in-process notifier alone would miss changes the other process commits. | decided |
| Deploys | `node src/migrate.ts` runs before each deploy and exits non-zero on failure. `main.ts` also migrates on start, which the advisory lock makes safe. On SIGTERM the process stops accepting connections, ends open streams, gives requests in flight up to 25 seconds, closes the pool and exits 0. Every answer from then on carries `Connection: close`, so a client that keeps polling on one keep-alive connection, as the runner does, cannot hold the process for the whole drain. Railway's drain time is 30 seconds. While `api` has a volume, Railway never runs two of its deployments at once, so a deploy leaves a gap of seconds in which `/api/*` answers 502 or 503 and streams reconnect. The pre-deploy step runs while the old deployment still serves, so a migration must work with the code already running. | to verify |
| Edge | The legan.app Worker adds `x-legan-edge: <EDGE_SECRET>` to every `/api/*` request. With `EDGE_SECRET` set, the backend answers any request without it with the 404 envelope, compared in constant time. `GET /api/health` is exempt, since Railway's health check calls the backend directly. | to verify |
| Queue | Pending runs live in Postgres and are claimed with `FOR UPDATE SKIP LOCKED`. No separate queue service. | decided |
| Task email in | Cloudflare Email Routing hands mail for `in.legan.app` to a Worker, which posts it signed to the backend. | to verify |
| Task email out | Resend, from an `in.legan.app` address, with a reply address that names the work item. | to verify |
| Telegram | Each person connects a bot they made with BotFather. A webhook per bot, checked by its own secret header. The chat is bound with a Start link. | to verify |

## Repository layout

```text
server/                  the backend; server/AGENTS.md says how to run, test and add to it
  src/main.ts            starts the process: runServer(modules, process.env)
  src/migrate.ts         applies migrations and exits, the pre-deploy step
  src/modules.ts         the ordered module list, the only file that names every module
  src/platform/          config, db, migrate, http, log, ids, clock, outbox, files, mail, server, testing/
  src/modules/<name>/    one folder per module, each its own pack
runner/                  the program on the user's computer, its own package
site/                    the landing page and the Worker that serves legan.app
app/                     the product's React app and the design system (existing)
```

`server/src/platform` and each `server/src/modules/<name>` is a ts-packwerk pack. The root `packwerk.yml` covers `app/` and `server/` together, because ts-packwerk reads every `pack.yml` in the repository. A module may import `platform` and the public file of a module listed in its `pack.yml`. Dependencies point one way, in this order: `identity`, `workspace`, `files`, `machines`, `runs`, `documents`, `channels`. A later module may use an earlier one, never the reverse. Each module is its own ts-packwerk layer in that order (`server-identity` through `server-channels`), so `ts-packwerk check` fails an import that points backwards even when the `pack.yml` lists it. A module's tables carry its name as a prefix and are listed under `owns_tables` in its `pack.yml`, so the check also fails any other pack that names them.

### Who owns the data

Every table has exactly one owning module. Only that module's code names it, and other modules read or change its rows through the owner's public functions. There are no foreign keys, joins, shared sequences or migrations across modules. Rows of another module are linked by id only, such as `account_id` or `run_id`.

| Owner | Tables |
| --- | --- |
| platform | `platform_outbox`, `platform_migrations` |
| identity | `identity_accounts`, `identity_sign_ins`, `identity_sessions`, `identity_workspaces`, `identity_slugs` |
| workspace | `workspace_records`, `workspace_changes`, `workspace_mutations` |
| files | `files_files` |
| machines | `machines_pairing_codes`, `machines_computers`, `machines_pair_failures` |
| runs | `runs_runs`, `runs_events`, `runs_artifacts`, `runs_sessions` |
| documents | `documents_versions`, `documents_runs`, `documents_requests` |
| channels | `channels_accounts`, `channels_inbound`, `channels_email_senders`, `channels_reply_tokens`, `channels_telegram_bots`, `channels_outbound`, `channels_threads`, `channels_runs`, `channels_sends` |

Every synced record collection the server writes has exactly one owning module too. The owner claims it in its `start` with `workspace.policy(collection, { owner })`. Workspace refuses a `server:` write from any other module, and refuses a server write to a collection nobody has claimed. Other modules go through the owner's functions. The browser may write any collection the owner's policy leaves open to it.

| Owner | Collections | Others use |
| --- | --- | --- |
| workspace | `issues`, `activity`, `inbox` | `createIssue`, `setIssueDocument`, `addActivity`, `linkActivity`, `notify` |
| machines | `computers` (server-owned) | |
| runs | `agentRuns` (server-owned), `agentSessions` (`runs`, `activities`, `plan`, `sessionId` and `folder` are server-owned) | `runs.linkDocument`, `runs.session` |
| documents | `documents` (`body` and `slides` are strict), `documentVersions` (server-owned) | `documents.exportFor`, `documents.agentOutcome` |

The browser alone writes every other collection, such as `projects`, `teams` and `settings`. Server modules only read them. A module reads a collection another module owns only through the owner's typed functions: `workspace.issue` for a work item, `runs.session` and `runs.latestForIssue` for a conversation, and `documents.agentOutcome` for what documents did with a run. It never parses the owner's record fields itself.

Two checks hold this in the `server` lane. ts-packwerk fails a TypeScript string in one pack that names a table listed under another pack's `owns_tables`. `server/src/ownership.test.ts` reads every migration and every server source file and fails when:

- a module creates a table, index, sequence, view, type, function, trigger or constraint without its own prefix;
- a table a module creates is missing from its `owns_tables`, or `owns_tables` lists a table its migrations never create or have dropped;
- a migration names another module's table, through `alter table`, `references`, an index or a query;
- source code names another module's table, or a table carrying another module's prefix that is not listed anywhere.

The same test fails when a module's code writes as another module (`server:<other>`) or claims a collection for another module (`owner: '<other>'`). The rules on owners and `mutationId` prefixes are enforced by workspace at runtime and tested in `workspace.test.ts`.

## What a module is

A module is a folder with a small interface and everything else private. Its public file is `index.ts`, which exports one value:

```ts
// H is what the module offers later modules, for example { requireAccount(c): AccountId }.
export type Module<H extends object = object> = {
  name: string
  migrations: URL                                   // new URL('./migrations/', import.meta.url): NNN_name.sql files, applied in name order
  start(platform: Platform, use: Use): H & ModuleHandle  // builds the module once per process; registers outbox handlers, does no I/O
}
export type ModuleHandle = {
  routes?(app: Hono<Env>): void                     // the app is already mounted at /api
}
export type Use = <H extends object>(module: Module<H>) => H  // the handle of a module started earlier, typed by its export
```

Modules start in list order. `use(m)` throws when `m` is not started yet, so at run time, too, a module can only reach modules before it. Adding a route, a table or a function touches only the module's own folder. `modules.ts` already lists all seven.

Rules:

- Functions other modules call take typed ids and return typed results. They never take a Hono context.
- Every function that reads or writes account data takes an `AccountId` first. There is no function that reads across accounts.
- A migration is recorded by `(module, file name)`. Never edit an applied migration. Add a new file.
- Tests exercise a module through its interface or through HTTP, against real Postgres.
- A module's tables are private. Another module reads them only through the owning module's functions.

## Platform

| Part | Interface | Notes |
| --- | --- | --- |
| `config` | `loadConfig(env): Config` | Parses and validates the environment once: `DATABASE_URL`, `SITE_ORIGIN`, `PORT`, `HOST` (default `0.0.0.0`), `FILES_DIR`, `LOG_LEVEL`, and the optional `EDGE_SECRET`, `RESEND_API_KEY` and `MAIL_FROM` (the last two together or not at all), and `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (all four or none; some is a start-up error naming the missing ones) with `S3_REGION` (default `auto`). The version is `RAILWAY_GIT_COMMIT_SHA`, else `LEGAN_VERSION`, else the version in `server/package.json`. The optional channel settings are `CHANNELS_EMAIL_SECRET`, `CHANNELS_TOKEN_KEY` (32 bytes in base64, the key that seals Telegram bot tokens), `TASK_EMAIL_DOMAIN` (default `in.legan.app`) and `TASK_EMAIL_FROM` (an address on `TASK_EMAIL_DOMAIN`, which needs `RESEND_API_KEY`) and `TASK_RESEND_API_KEY` (which needs `TASK_EMAIL_FROM`). Secrets are wrapped in `Secret<string>`, which prints as `[secret]`. |
| `db` | `db.query(sql, params)`, `db.tx(fn)`, `db.listen(channel, onNotify)`, `migrate(db, modules)` | `migrate` takes an advisory lock so two processes never apply the same file, records each file by `(module, file)` with its hash, and refuses an applied file that changed. `tx.afterCommit(fn)` runs after commit only. `listen` keeps one connection per channel, reconnects, and then calls `onNotify(null)` to say notifications may have been missed. |
| `http` | `createApp(modules, platform)`, `HttpError(status, code, message)` | Every response to an error is `{ "error": { "code", "message" } }`. Every request gets a request id, returned as `x-request-id` and logged. `GET /api/health` returns `{ ok, version, db }`, with 503 when the database does not answer. `version` is the config's version, the deployed commit on Railway. |
| `server` | `runServer(modules, env)` | Loads config, migrates, listens, and stops on SIGTERM as the Deploys decision says. `platform.shutdown` aborts when stopping starts. |
| `log` | `log.info(event, fields)` | One JSON line per event. Fields named `runId`, `issueId`, `messageId`, `accountId` and `requestId` link a failure back to its source. Never log codes, tokens, cookies, file contents or document bodies. A field named `code`, `token`, `cookie`, `password`, `secret`, `authorization`, `body`, `content`, `text`, `slides` or `data`, or ending in `Code`, `Token`, `Cookie`, `Secret` or `Password`, prints as `[redacted]` at any depth. |
| `ids` | `newId(prefix)`, branded id types | Ids are `<prefix>_<26 char ULID>`, for example `run_01J...`. |
| `clock` | `clock.now()` | Tests pass a fixed clock. |
| `outbox` | `outbox.add(tx, topic, key, payload)`, `outbox.on(topic, handler)` | A row is written in the caller's transaction and delivered after commit, at least once. `(topic, key)` makes a repeat add a no-op. A claimed row holds a 60-second lease, so a row whose process died is delivered again. A handler that throws is retried with backoff. Handlers must give the same result when called twice. |
| `files`, `mail` | `FileStore.put/open/remove`, `Mail.send` | The disk store and the in-memory mail serve tests. `resendMail({ apiKey, from })` posts to `https://api.resend.com/emails` with a 10-second timeout and sends `MailMessage.idempotencyKey` as `Idempotency-Key` (Resend keeps it 24 hours; identity uses the sign-in id). A message may set its own `from`, extra `headers` (channels sets `Message-ID`, `In-Reply-To` and `References`), `replyTo` and `attachments` (`{ filename, content, contentType? }`, sent base64); over `MAX_MAIL_ATTACHMENT_BYTES` (40 MB after encoding) it fails before any request. `resendMail` also takes `domainKeys`, a key per sender domain: a message whose sender is on one of those domains goes out with that key, and every other message with `apiKey`, because a Resend sending key can be limited to one domain. `runServer` builds its mail with `configuredMail(config)`: Resend when `RESEND_API_KEY` and `MAIL_FROM` are set, with `TASK_RESEND_API_KEY` for senders on `TASK_EMAIL_DOMAIN` when it is set, and otherwise a mail that always fails and logs `mail.unconfigured` at start. Modules never see a key; channels sets `from` and the platform picks the key. `s3FileStore({ endpoint, bucket, accessKeyId, secretAccessKey, region })` speaks the S3 API path-style with its own SigV4 signer, no AWS SDK. `put` spools the body to a temp file to learn its true size and SHA-256, then sends one signed `PutObject` whose payload hash is that SHA-256. `open` streams `GetObject`, and `remove` treats 404 as done. Errors name the S3 code, never a key. `runServer` uses S3 when the four `S3_*` variables are set, and the disk store in `FILES_DIR` otherwise. One contract suite (`platform/files.test.ts`) runs against the disk store, a local fake S3 that checks signatures and payload hashes, and a real bucket when `S3_TEST_ENDPOINT`, `S3_TEST_BUCKET`, `S3_TEST_ACCESS_KEY_ID` and `S3_TEST_SECRET_ACCESS_KEY` are set. |
| `testing` | `testPlatform()`, `testApp(modules)` | One embedded Postgres per test process, listening only on a socket in its own folder, and a fresh database for each `testPlatform()`. `every` starts nothing, so no background job races a test; a test runs a sweep or a drain itself. A fixed clock, a disk file store in a temp folder, a mail adapter that keeps messages in memory, and the log lines in `platform.logs`. |

```ts
export type Platform = {
  config: Config
  db: Db
  log: Log
  clock: Clock
  outbox: Outbox
  files: FileStore
  mail: Mail
  shutdown: AbortSignal  // aborts when the process starts to stop; long-lived responses end on it
  every: Every           // runs a background job on an interval until shutdown, never after it; a job that throws or rejects is logged as every.job_failed and runs again next period; runs may overlap, so a job that must not overlap guards itself; the test platform runs none
}
```

Mutating requests from a browser must carry `Content-Type: application/json` (or multipart for uploads) and an `Origin` that matches the configured site. A browser request is any request with an `Origin` or a `Cookie` header, and a cookie without an Origin is refused. The site is `SITE_ORIGIN` from config, never the request's `Host`: behind the Worker, `Host` is the backend's Railway address. Runner requests carry `Authorization: Bearer <device token>` and are exempt from the Origin check. Webhooks carry neither header and check their own secret.

## Modules

### identity (block B02)

Owns accounts, sign-in attempts, sessions and each account's workspace address. Tables: `identity_accounts`, `identity_sign_ins`, `identity_sessions`, `identity_workspaces`, `identity_slugs`.

- An address is trimmed, lowercased and NFC-normalised. The first sign-in for an address creates the account. There is no password.
- `POST /api/auth/start { email }` makes one sign-in attempt with a 6-digit code and a separate 256-bit link token, both hashed, single use and valid for 10 minutes, and sends one email holding both. After the send, it closes every earlier unused attempt for the address. It answers 204 once the mail provider accepted the email, 429 `auth_rate_limited` with `Retry-After` (seconds), or 503 `mail_failed`. A failed send deletes its attempt, so it neither works nor counts. Limits: per address 1 send per 60 seconds and 5 per hour; per client address (`x-legan-client-ip`, set by the edge Worker; skipped when absent) 10 per 60 seconds and 50 per hour.
- The link in the email is `<SITE_ORIGIN>/login#token=<token>`. There is no `GET /api/auth/link`: mail scanners fetch links and would burn a single-use GET link, and a fragment never reaches server or edge logs. The sign-in page reads the fragment and posts it to `verify`.
- `POST /api/auth/verify` takes `{ email, code }` or `{ token }`. Success sets the session cookie and returns `{ account: { id, email }, workspace: { slug, name } | null }`. A wrong, used or expired code or token answers 400 `auth_code_invalid`. A code checks the newest attempt for the address and allows 5 wrong tries; the fifth kills the attempt and its link and answers 400 `auth_too_many_tries`, as does every later code for that attempt. A code that is not 6 digits is refused without spending a try.
- Session: a random 256-bit token in `__Host-legan_session` (`HttpOnly; Secure; SameSite=Lax; Path=/`, 30 days). The table keeps only its SHA-256. A request more than an hour after the last extension moves the expiry to 30 days from now and sets the cookie again.
- `POST /api/auth/sign-out` deletes the session row, clears the cookie and answers 204. `GET /api/auth/session` returns `{ account: { id, email }, workspace: { slug, name } | null }` or 401 `unauthenticated`. `workspace: null` means the account has not named its workspace yet: the sign-in page asks for it once, and the Worker and the app send such a visitor to `/login`.
- Workspace address. Each account has one workspace, `legan.app/<slug>`, named once by the person after the first sign-in. `POST /api/auth/workspace { name, slug? }` creates it and answers 201 with the session shape, 200 for an identical repeat, or 409 `workspace_exists`. `PATCH /api/auth/workspace { name?, slug? }` changes it, or answers 409 `workspace_missing`. A name is 1 to 64 characters after whitespace is collapsed. A slug is 3 to 32 of `a-z`, `0-9` and `-`, starting and ending with a letter or digit. Without `slug`, the server makes one from the name: lowercase, NFD with combining marks dropped, `đ` to `d`, every other non-alphanumeric dropped; an empty result uses the first label of the email's domain, then `your-workspace`; under 3 characters gets `-workspace` added (`A` becomes `a-workspace`); the result is cut at 32. A slug refusal is `{ error: { code, message, suggestion } }`: 400 `slug_invalid`, 400 `slug_reserved` or 409 `slug_taken`, with `suggestion` the next free slug with a number on the end (`acme2`), or null. The server never picks another slug silently. `identity_slugs` keeps every slug an account has ever had (primary key on `slug`), so two sign-ups racing for one slug end with one 201 and one `slug_taken`, an account can take back an old slug, and no other account ever gets it. The reserved words and the shared rule's test vectors are `identity/address.json`. The Worker imports that file, and `site/worker/address.test.mjs` fails when the sign-in page's rule (`app/src/lib/address.js`, which the Worker also imports) and the server's (`identity/address.ts`, which the test reaches through `identity/testing/address.ts`, the module's `testing` interface) disagree.
- Reserved addresses. `reserved` in `identity/address.json` is the only list, and the server, the Worker and the tests read it. A word is reserved when it is one of three things. First, a top-level path the site answers itself (`api`, `assets`, `login`, `install`, `runner`, `app`, `fonts`, `favicon`, `index`, `404`), because the Worker would answer that path before any workspace. Second, the first segment of an app page (`settings`, `inbox`, `issues`, `team`, `views`, `members` and the rest). Pages sit under the workspace, but `legan.app/settings` must never read like a page. Third, a name a product should never hand out: support and policy words (`admin`, `support`, `help`, `security`, `abuse`, `legal`, `status`), mail roles (`postmaster`, `webmaster`, `noreply`), our own names and hosts (`legan`, `www`, `design`, `docs`, `mail`, `cdn`) and pages a product site grows (`pricing`, `blog`, `changelog`, `careers`). This follows GitHub, which refuses a fixed list of route and product words for user and organisation names. Linear keeps every page under the workspace key, as Legan does, and Legan still reserves page names so an address never looks like a page. A reserved slug is refused to everyone, its old owner included, with 400 `slug_reserved` and a suggestion that is free and not reserved. Three site tests keep the list from going stale: `site/worker/address.test.mjs` fails when the Worker's code names a slug-shaped top-level path that is not reserved, when the built site has such a top-level file or folder, and when an app route (read with `legan-ds routes --json`) starts with one. Adding a word needs a migration. `identity/migrations/003_reserved_addresses.sql` defines `identity_release_reserved(words)` and calls it with every word reserved on 18 Dec 2026. The function moves a workspace whose current slug is in `words` to the first free `<slug>N` from 2 that is not in `words`, keeping the new slug for that account. It then deletes every `identity_slugs` row in `words`, so nobody holds a reserved word and the Worker no longer sends it to the app. Running it twice changes nothing. A later word gets its own `NNN_reserve_<word>.sql` that runs `select identity_release_reserved(array['<word>']);`, and `identity/workspace.test.ts` fails until one exists. The offline demo (`app/src/auth/demo.js`) keeps its own short list and does not use this one.
- `/api/auth/start` also deletes sign-in attempts older than a day and expired sessions, 500 rows at a time.
- For other modules:

```ts
export type TestPlatform = Pick<Platform, 'config'> & { mail: { sent: readonly MailMessage[] } }
export type TestSignIn = { accountId: AccountId; cookie: string; headers: Record<string, string> }
export type IdentityHandle = {
  requireAccount(c: Context<Env>): Promise<AccountId>
  testSignIn(app: Hono<Env>, platform: TestPlatform, email?: string): Promise<TestSignIn>
  account(accountId: AccountId): Promise<Account | null>
  accountByEmail(email: string): Promise<Account | null>
}
export type Workspace = { slug: string; name: string }
export type Account = { id: AccountId; email: string; workspace: Workspace | null }
export const identity: Module<IdentityHandle>
export function testSignIn(app: Hono<Env>, platform: TestPlatform, email?: string): Promise<TestSignIn>
```

`requireAccount` throws `HttpError(401, 'unauthenticated')` without a live session. `TestPlatform` here is the part of the platform's test platform that `testSignIn` reads; pass the `platform` from `testApp`. Product code may not import `platform/testing`, so identity names only what it needs. `testSignIn` runs the real start and verify over HTTP and returns headers for a signed-in browser (`cookie`, `origin` set to the site, `content-type: application/json`). Without `email` it uses a fresh random address, so repeated calls never hit the rate limit. `account` and `accountByEmail` return `{ id, email, workspace: { slug, name } | null }` or null. `channels` uses them to allow an account's sign-in address from the start.

### workspace (block B03)

Stores the replicated records: every collection the browser store keeps. On the server, workspace owns the person's work items, `issues` and `activity`, and the Inbox rows Legan writes, `inbox`. The modules that own other collections are listed in [Who owns the data](#who-owns-the-data).

```sql
workspace_records   (account_id, collection, id, data jsonb, rev bigint, deleted bool, primary key (account_id, collection, id))
workspace_changes   (seq bigserial primary key, account_id, collection, id, op, data jsonb, rev, origin, mutation_id, created_at,
                     unique (account_id, mutation_id))
workspace_mutations (account_id, mutation_id, collection, id, status, reason, seq, created_at, primary key (account_id, mutation_id))
```

`workspace_mutations` remembers the result of every mutation, applied or not, so a resent `mutationId` returns its first result even when that result was a refusal. A change row carries the record's whole `data` after the change, so replaying changes in `seq` order rebuilds exactly what `snapshot` returns.

The handle, exported from `server/src/modules/workspace/index.ts` as `WorkspaceHandle`:

```ts
mutate(accountId, origin: 'browser' | `server:${string}`, mutations: Mutation[], options?: { tx?: Tx }): Promise<MutationResult[]>
snapshot(accountId): Promise<{ seq, records: WorkspaceRecord[] }>
get(accountId, collection, id): Promise<WorkspaceRecord | null>
list(accountId, collection): Promise<WorkspaceRecord[]>
changesSince(accountId, after, options?: { limit? }): Promise<{ resync: false, seq, changes: Change[], more } | { resync: true }>
subscribe(accountId, onChange: () => void): Promise<() => void>
policy(collection, { owner, serverOwned?, strictFields?, serverOwnedFields? }): void
addActivity(accountId, origin: `server:${string}`, { mutationId, id, entry: ActivityEntry }, options?: { tx?: Tx }): Promise<MutationResult>
linkActivity(accountId, origin, { mutationId, id, session, run }, options?): Promise<MutationResult>
createIssue(accountId, origin, { mutationId, id, issue: NewIssue }, options?): Promise<MutationResult>
setIssueDocument(accountId, origin, { mutationId, id, document }, options?): Promise<MutationResult>
notify(accountId, origin, { mutationId, id, notice: { outcome, session, issue, run, at } }, options?): Promise<MutationResult | null>
issue(accountId, id): Promise<Issue | null>
listenerCount(): number
```

- A mutation is `{ mutationId, collection, id, op: 'put' | 'patch' | 'delete', data?, baseRev? }`. `mutate` applies a batch in one transaction under a per-account advisory lock (`pg_advisory_xact_lock`), so one account's changes take their `seq` and commit in order, and a reader never sees seq 12 before seq 11. Each mutation gets its own result, in order: `applied` (with `seq` and the record), `duplicate` (with `first`, the first result), `conflict` (with the server's record, nothing written) or `refused` (with a named `reason`). One bad mutation does not stop the others. A malformed batch (bad origin, a `mutationId` that is not 1 to 128 of `A-Za-z0-9_.:-`, more than 500 mutations) throws `WorkspaceError` and changes nothing.
- `put` replaces `data` whole. It creates the record, or brings back a deleted one (undo). `patch` merges top-level fields into the current `data`, and refuses a missing record (`not_found`) or a deleted one (`deleted`), so a late patch never brings a record back. `delete` keeps a tombstone (`deleted = true`, `data` null). `rev` is 1 on creation and rises by one on every change. When `baseRev` is given it must equal the current `rev`, else `conflict`. `rev` is 0 when no row exists, so `put` with `baseRev: 0` means "create only if this id never existed", which is how defaults are made exactly once.
- Limits, each refused by name: `data` must be an object of at most 1,000,000 bytes as JSON (`too_large`), collection names match `^[a-z][A-Za-z0-9_]{0,63}$` (`invalid_collection`), ids are 1 to 128 characters without control characters (`invalid_id`), `op` and `baseRev` must be valid (`invalid_mutation`). A request body is at most 8,000,000 bytes (`request_too_large`).
- `policy(collection, { owner, serverOwned, strictFields, serverOwnedFields })` is how a module claims a collection, once per collection. `owner` is the module's name. A second claim throws. With `serverOwned: true` every browser `put`, `patch` and `delete` in that collection is refused (`server_owned`), whatever its fields, and `server:` origins pass. `computers` (machines) and `runs` use it. A browser change to a strict field of an existing record must carry the current `baseRev`, else the result is `conflict` with the server's record and nothing is written. Creating a record needs no `baseRev`. A browser write that changes a server-owned field is refused (`server_owned`). A browser `put` that leaves a server-owned field out keeps the server's value. Origins starting `server:` are exempt from these rules but still honour a `baseRev` they send. A field counts as changed only when its value differs from the stored one.
- `get(accountId, collection, id)` returns one live record, or null when it is missing or deleted. `list(accountId, collection)` returns a collection's live records ordered by id. Both read one account only, for a module that needs some records without the whole snapshot.
- `mutate(..., { tx })` runs inside the caller's open transaction. It takes the same per-account lock in that transaction, which holds it until the caller commits, so ordering holds and the workspace change commits or rolls back with the caller's own writes. Take it late in the transaction: everything after it waits on that account's lock.
- `snapshot` reads the live records and the latest `seq` in one repeatable-read transaction. `changesSince` returns at most 1000 changes a page with `more` set when there are others. It answers `{ resync: true }` for a cursor the server never issued: negative, not a whole number, or past this account's latest `seq` (a restored database, or another account's cursor). Retention for the beta: `workspace_changes` keeps every change, so no cursor this account was given is ever too old. A pruning rule must answer `resync` below the oldest kept `seq`.
- A commit with an applied change sends `pg_notify('workspace_changes', accountId)`. Each process holds one `db.listen` on that channel and wakes the subscribers of that account. `onNotify(null)` wakes every subscriber, which re-reads from its cursor.
- HTTP: `GET /api/sync/snapshot` → `{ seq, records }`. `POST /api/sync/mutations { mutations }` → `{ results }`, always as origin `browser`. `GET /api/sync/stream?after=<seq>`: server-sent events with `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`. A `Last-Event-ID` header wins over `after`. The stream first replays from the cursor, sends `event: ready` with `{ seq }`, then follows. Each `event: change` has the change as `data` and its `seq` as `id`. A comment heartbeat goes out every 15 seconds. An unknown cursor gets `event: resync` and the stream ends, and the client reloads the snapshot. The stream ends when `platform.shutdown` aborts or the client goes away, and it always drops its subscriber.
- A server module calls `mutate` with origin `server:<module>`, and only for collections it owns. Each `mutationId` starts with `<module>:`. A batch that breaks either rule throws `WorkspaceError` (`not_owner` or `invalid_mutation_id`) and changes nothing. A collection nobody has claimed cannot be written by the server at all.
- Other modules add to `issues` and `activity` only through workspace's functions. `createIssue` creates an issue with `baseRev: 0`, `setIssueDocument` sets an issue's `document`, `addActivity` adds an entry with `baseRev: 0`, and `linkActivity` sets an entry's `session` and `run`. Each one writes with the caller's origin and `mutationId`, so a channel message and a browser click still change work through the same records, and the change log names the module that asked. `ActivityEntry` and `NewIssue` are the shapes the server writes. Their `source.kind` is a channel id, and workspace takes any lower-case slug (`^[a-z][a-z0-9-]{1,30}$`) there and refuses anything else with `invalid_source`, because only channels knows which channels exist. `issue(accountId, id)` reads a live work item as `{ id, title, status, team, project, assignee, creator, document }`, each a string or null.

Record ids come from the client for client-made records and must be unique per account. The browser's `uid()` therefore returns random ids, not a counter that restarts on reload.

### files (block B04)

Owns uploaded and produced files and their extracted text, in `files_files`. The bytes live in the platform `FileStore` under `<accountId>/<fileId>`, a key the server makes. The uploaded name is data only: path parts and control characters removed, NFC, at most 200 characters.

```ts
type FileKind = 'txt' | 'md' | 'csv' | 'docx' | 'pptx' | 'xlsx' | 'pdf' | 'doc' | 'xls' | 'ppt' | 'img' | 'other'
type TextStatus = 'ok' | 'none' | 'unsupported' | 'failed'
type FileRef = { id: FileId; name: string; kind: FileKind; size: number; sha256: string; text: { status: TextStatus; lineCount: number; truncated: boolean } }
type FileMeta = FileRef & { contentType: string; source: 'upload' | 'run' | 'channel' | 'export'; createdAt: string }
type TextLine = { text: string; page?: number; slide?: number; sheet?: string; row?: number }
type FileText = { status: TextStatus; lines: TextLine[]; truncated: boolean }
type FilesHandle = {
  put(accountId, { name, body: Uint8Array | Readable, source, idempotencyKey? }): Promise<FileRef>
  meta(accountId, fileId): Promise<FileMeta | null>
  open(accountId, fileId): Promise<{ meta: FileMeta; stream: Readable } | null>
  text(accountId, fileId): Promise<FileText | null>
}
```

- `FileRef` carries the line count, not the lines: a 50 MB spreadsheet's text does not belong in every record and response. The lines come from `text()` and `GET /api/files/:id/text`.
- A line is one paragraph, slide paragraph, sheet row (cells joined by a tab), CSV row or PDF line, in reading order, whitespace collapsed, in NFC. `page` (PDF), `slide` (PPTX, its position in the deck), `sheet` and `row` (XLSX, `row` also for CSV) let a prompt name the source. Text is capped at 2,000,000 characters or 100,000 lines, and `truncated` says when the cap cut it.
- `put` stores the bytes first, saves the row, then extracts once and saves the result. `(account, idempotencyKey)` is unique: a repeat `put` returns the first file and stores nothing. A row a crash left mid-extraction is extracted on its next read.
- The kind comes from the content and the extension together: `%PDF` is a PDF whatever its name, a zip is DOCX, PPTX or XLSX by extension, an OLE file is `.doc`, `.xls` or `.ppt`, bytes with no NUL are text. Status: `ok` with lines; `none` for images, a PDF with no text layer and a document with no text; `unsupported` for `doc`, `xls`, `ppt` and `other`; `failed` for a broken file, text that is not UTF-8 or UTF-16 with a BOM, a timeout or a cap.
- Extraction runs in a worker thread with a 30-second limit and a 512 MB heap, two at a time. Zips: at most 5,000 entries, 64 MB per entry, 192 MB in all, sizes checked against the declared size. XML with a DTD is refused, so entities never expand. PDFs: at most 500 pages, through unpdf (pdf.js).
- `POST /api/files`: multipart, one file, at most 50 MB, streamed to the store. An optional `Idempotency-Key` header works as in `put`. Answers 201 with a `FileRef`. Refusals: `file_too_large` (413, from `Content-Length` before reading, and while streaming), `file_empty`, `file_missing`, `too_many_files`, `multipart_invalid`, `idempotency_key_invalid` (400), `multipart_required` and `file_type_unsupported` (415, a person's upload must be a kind other than `other`). Files from runs, channels and exports may be empty or `other`.
- `GET /api/files/:id` sends the original as an attachment (`filename*=UTF-8''...` and an ASCII fallback), with the content type of the detected kind (text kinds as `text/plain`, `text/markdown` or `text/csv`, never HTML), `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. `GET /api/files/:id/text` returns `FileText`. Both answer another account's file with 404 `file_not_found`.
- A file path on the user's computer is never stored as a file's address.

### machines (block B05)

Owns connected computers and their device tokens.

```sql
machines_pairing_codes (code_hash primary key, account_id, created_at, expires_at, used_at)
machines_computers     (id primary key, account_id, name, os, token_hash unique, agents jsonb, runner_version, created_at, last_seen_at, revoked_at, shown jsonb, shown_rev)
machines_pair_failures (client, failed_at)
```

- `POST /api/machines/pairing` (signed in) returns `{ code, expiresAt, commands: { unix, windows } }`. `commands.unix` is the line the person copies on macOS and Linux, `curl -fsSL <site>/install.sh | LEGAN_CODE=<code> bash`, with `LEGAN_SERVER=<site>` before `LEGAN_CODE` when the site is not `https://legan.app`. `commands.windows` is the PowerShell line, `$env:LEGAN_CODE='<code>'; irm <site>/install.ps1 | iex`, with `$env:LEGAN_SERVER='<site>'; ` in front on another site. The code rides in an environment variable, not an argument, so it never shows in a process list. The code is 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no `0 O 1 I L`), valid 10 minutes, single use, stored as its SHA-256. Pairing accepts it in any case and with spaces or a hyphen.
- `POST /api/runner/pair { code, name, os, previousToken? }` returns `{ token, machineId }`. When `previousToken` is the live key of a computer in the same account as the code, that computer is revoked in the same transaction, so linking a computer again does not leave its old self in the list. A key from another account is ignored. `DELETE /api/runner/me` revokes the computer whose key it carries and answers 204; uninstalling the runner sends it. The device token is `lgn_` and 32 random bytes, shown this once and stored as its SHA-256. A wrong, used or expired code answers 400 `pairing_code_invalid`. Ten wrong codes in 10 minutes from one client address (`x-legan-client-ip`) answer 429 `too_many_tries` for any code from that address until the window passes.
- `GET /api/machines` (signed in) returns `{ computers }`, the account's computers, each `{ id, name, os, status: 'online' | 'offline', lastSeenAt, agents, runnerVersion, updateAvailable }`. `runnerVersion` is what the runner sent on its last poll, or null. `updateAvailable` is true once a computer has polled with a version older than `LATEST_RUNNER_VERSION` (`machines/install.ts`, equal to `runner/package.json` by test), or with none. A bad or unknown id answers 404. `DELETE /api/machines/:id` revokes one and answers 204, again on a repeat. Another account's computer answers 404.
- Runner requests carry `Authorization: Bearer <token>` and no `Origin` or `Cookie`; a device token sent with either answers 403 `origin_refused`. A revoked or unknown token answers 401 `device_unauthorized`, including a poll held at the moment of revocation: the revoke sends `pg_notify('machines_revoked', machineId)` in its transaction, and every server process ends the polls it holds for that computer.
- Presence is computed at read time from the last poll, through `platform.clock`: a computer with no poll for 45 seconds is `offline`. A poll records the heartbeat when it arrives, and a held poll lasts at most 25 seconds, so a polling runner never reads as offline.
- `agents` is what the runner reports on each poll, `[{ id, name, version, model, problem? }]` (`problem` is `sandbox` or `signed_out`), validated (at most 10, `id` lower-case like `claude`) and kept on the computer.
- The poll route belongs to machines. It authenticates, records the heartbeat and the agents, then calls the one handler registered with `onPoll` (runs registers it) and returns its commands. The handler's `signal` aborts after the 25-second hold, when the runner disconnects, when `platform.shutdown` aborts, or when the computer is revoked. With no handler the poll is held until the signal and answers `{ commands: [] }`. Tests shorten the hold with `setPollHold(platform, ms)`.
- The browser sees computers in the workspace collection `computers`: record id is the machine id, data `{ name, os, status, lastSeenAt, agents, runnerVersion, updateAvailable }`, written with origin `server:machines`. The collection is server-owned through `workspace.policy`, so a browser put, patch or delete there is refused. `shown` on the computer's row holds what was last written, so a pair, a poll, a revoke or the sweep writes only when name, OS, status, agents or the runner version change, or `lastSeenAt` of an offline computer. While a computer is online the record's `lastSeenAt` is when it came online, not its latest poll. A revoke deletes the record.
- Going offline has no request behind it, so each process sweeps every 5 seconds for computers shown online whose last poll is 45 seconds old. A sweep compares under the computer's row lock and writes with `mutationId` `machines:<machineId>:<shown_rev>`, so two processes sweeping during a deploy write once. The browser therefore hears of offline 45 to 50 seconds after the last poll.
- For other modules:

```ts
export type MachinesHandle = {
  requireMachine(c: Context<Env>): Promise<{ machineId: MachineId; accountId: AccountId }>
  onPoll(handler: PollHandler): void
  list(accountId: AccountId): Promise<Computer[]>
  get(accountId: AccountId, machineId: MachineId): Promise<Computer | null>
  createPairingCode(accountId: AccountId): Promise<PairingCode>
  revoke(accountId: AccountId, machineId: MachineId): Promise<boolean>
  sweep(): Promise<number>
}
export type PollHandler = (poll: PollRequest) => Promise<RunnerCommand[]>
export type PollRequest = { machineId: MachineId; accountId: AccountId; agents: ComputerAgent[]; running: RunId[]; signal: AbortSignal }
```

### runs (block B06)

Owns runs, their events, questions and settlement.

```text
queued ──claim──> running ──> done | failed
   │                 ├──question──> waiting_input ──answer──> (a new run in the same session)
   │                 ├──stop asked──> stopping ──runner confirms──> stopped
   │                 └──lease expires──> lost ──same lease reports again──> running
   └──stop asked──> stopped
```

Tables: `runs_runs`, `runs_events`, `runs_artifacts`, `runs_sessions`.

- A run belongs to one agent session and one account. A rerun or an answer makes a new run with a new id, so an old run's result can never land on a new one. A session has at most one live run (`queued`, `running`, `stopping`); a start while one is live answers 409 `session_busy`. Answering or rerunning a run that is no longer the session's latest answers 409 `run_superseded`. Starting a new run in a session clears the lease of any `lost` run there, so its late reports get `lease_lost`.
- `start` saves the run before any computer sees it. A start with a `requestId` already used by the account returns the first run (`unique (account_id, request_id)`). The prompt is built on the server by a pure function (`buildPrompt`): the rules, the `LEGAN_QUESTION:` convention, the files line, then the work item, the document, the project with its notes, and the chosen sources. A later run in a session resumes that agent's own latest session id and sends only the message, new files and the rules below. One later module may add rules to the head of every prompt, resumed or not, and files to the task folder, with `promptRules(provider)`. The provider gets the run's id before the run is saved. A file it adds replaces an input at the same path, so a rerun gets the current document, not the copy its first run had. Documents uses it so a run with no document to edit is told to save a written result as `report.md` and slides as `deck.json`, in the formats documents reads back, and a run that has one gets that document as `report.md` or `deck.json` with the rules for editing it. Prompts are never logged.
- Inputs are `[{ fileId, path }]`, the path relative to the task folder. The browser route places attached files at `inputs/<name>`; a project's files with a file id go there too. A caller such as documents may place a file at the root (`report.md`). The runner writes each input at exactly that path and fails a run whose path leaves the folder. Every input file must belong to the account (404 `file_not_found`). Claude Code cannot read Word, PowerPoint or Excel files, so each input of kind `docx`, `pptx`, `xlsx` or `pdf` whose text status is `ok` also comes as `<path>.txt`: the lines `files` extracted, one per line, each prefixed with `[page n]`, `[slide n]` or `[<sheet>, row n]` when it has one. The copy is stored once per file (`source: 'export'`, key `runs:text:<fileId>`), and the files line of the prompt tells the agent to read it.
- Which computer: only the account's own. The person may name one (`machineId`). Otherwise any online computer of the account whose poll reports the chosen agent without a `problem`. While none can, the run stays `queued`, `queuedReason` says what to do, and `queuedCause` names the case for code: `no_computer`, `all_offline`, `agent_not_ready`, or, for a named computer, `chosen_removed`, `chosen_offline`, `chosen_not_ready`. A sweep every 5 seconds keeps both current, and claiming or stopping the run clears them. The caller of `start` reads the cause on the run it gets back. When the sweep finds that a queued run with no cause can no longer start (its computer looked online when it was queued, then went quiet), it adds one `runs.waiting.channels` outbox message keyed by the run id, `{ runId, accountId, cause }`. Nothing in runs starts or retries a run because of it.
- The poll handler holds until there is work or the signal aborts. The transaction that queues a run or asks for a stop sends `pg_notify('runs_work', accountId)`, so a poll held by any process wakes. A claim (`FOR UPDATE SKIP LOCKED`, at most 5 runs a poll) gives each run a random `leaseToken`, stored as its SHA-256, valid 60 seconds; each event batch from it, empty ones too, extends it. A claimed run that sent no event, is not in the runner's `running` list and was claimed 20 seconds ago is sent again with a new lease, since the first answer never reached the runner.
- Events are `{ seq, type, ... }`: `started`, `step`, `stepDone`, `text`, `plan`, `done`, `failed`, `stopped`, `question`. `(run_id, seq)` is unique. A batch must be consecutive; events at or below the stored seq are skipped, so a resent batch changes nothing; a first new seq that is not the next one answers 422 `events_gap`. Events after the terminal one in a batch answer 422. `done.files` must be ids the run uploaded (422 `unknown_file`). A report on a final run answers 200 when it carries nothing new, else 409 `lease_lost`.
- Stop is saved first. A queued run stops at once. A running one becomes `stopping`; the runner hears it as `{ type: 'stop', runId }` on its next poll (again after 10 seconds while it lists the run) and as `{ stop: true }` on every event post, and the run is `stopped` only after the runner's `stopped` event. A `done` that arrives while stopping is kept: the work finished.
- A sweep every second marks a run whose lease expired `lost`, with `lostWhile` `running` or `stopping`. A report from the same lease brings it back to that state. Nothing reruns a lost run. A stop asked while lost is kept and delivered if the computer returns.
- Result files: `POST /api/runner/runs/:id/artifacts` stores the file through `files.put` with `source: 'run'` and the idempotency key `run:<runId>:<sha256(path + "\n" + content sha256)>`, and remembers `(run, path, sha256) → fileId`.
- Settlement happens once, in the transaction that records the terminal event (`done`, `failed`, `stopped`, or `question`, which ends the run as `waiting_input`): the run record and the session record are written, a `done` run on a work item posts a comment to `activity`, and one outbox row per consumer topic is written. The browser never settles a run.
- What the browser sees, all through the one workspace stream, written with origin `server:runs`:
  - `agentRuns`, one record per run, id the run id, the whole collection server-owned: `{ session, issue, document, state, agent, model, requestedModel, machine, requestedMachine, queuedReason, queuedCause, stopRequested, lostWhile, agentSessionId, question, text, error, reason, files: [{ fileId, path }], costUsd, durationMs, events, createdAt, claimedAt, endedAt }`. `model` is the model the agent reported, else the one asked for; `requestedModel` is the model the start, answer or rerun asked for, null when none was sent. `events` is the last stored seq. It moves on every state change and otherwise at most once a second; the browser fetches `GET /api/runs/:id/events?after=<seq>` when it moves.
  - `agentSessions`, id the session id. The server owns `runs`, `activities`, `plan`, `sessionId` and `folder`; the browser owns the rest (`title`, `seenAt`, `model`, …). A start creates the record when it does not exist. `document` is the conversation's document: set by the start that names one, and by `linkDocument` when documents makes or edits a document for a run in the session. The browser may still change it. `runs` is `[{ id, state, startedAt, endedAt?, agent, model?, sessionId?, error?, reason?, costUsd?, durationMs? }]`. `activities` follow the shapes in `app/src/pages/assist/agentSession.js`: the person's message is a `prompt`; when a run is lost or settles its events are folded into `action`, `thought`, and one ending `response`, `elicitation` or `error` (a stop is a `response` with `signal: 'stop'`).
  - `activity`, id `act-<runId>`: `{ issue, kind: 'comment', who: 'legan', text, at, replies: [], attach: [{ fileId, path, name }], session, run }`, for a `done` run with an issue.
  - `inbox`, id the session id, written through `workspace.notify` in the same transaction, for `done`, `failed` and `waiting_input` (not `stopped`): `{ issue, session, run, who: 'legan', kind: 'agent', outcome, line, at, read: false, archived: false, snoozed: null }`. One row per conversation: a later run of the session replaces the row, so it comes back unread with the newest line. `notify` writes nothing when Settings › Notifications turns the matching switch off (`draftReady` for `done`, `agentInput` for `failed` and `waiting_input`, read from `storeValues/settings`). The browser owns `read`, `archived` and `snoozed` between runs. When a later run of the session is queued, an existing row is patched to `outcome: 'working'`, "Legan is working on this", read, and a stopped run patches it to `outcome: 'stopped'`, "You stopped Legan", read, so the row never claims an answer is needed after one was given; neither creates a row. Runs that settled before this existed get no row.
- Browser routes, signed in, another account's run answers 404: `POST /api/runs { requestId, sessionId, issueId?, documentId?, projectId?, title?, message?, agent, model?, machineId?, sources?, files?: [{ fileId }] }` → `{ run }`; `GET /api/runs/:id` → `{ run }`; `GET /api/runs/:id/events?after=<seq>` → `{ events, lastSeq, more }` (500 a page); `POST /api/runs/:id/stop` → `{ run }`; `POST /api/runs/:id/answer { requestId, text }` → `{ run }` (the new run); `POST /api/runs/:id/rerun { requestId, agent?, model? }` → `{ run }` (the new run).
- For other modules:

```ts
export type RunsHandle = {
  start(accountId: AccountId, input: StartInput): Promise<RunView>
  answer(accountId: AccountId, runId: RunId, input: AnswerInput): Promise<RunView>
  rerun(accountId: AccountId, runId: RunId, input?: RerunInput): Promise<RunView>
  stop(accountId: AccountId, runId: RunId): Promise<RunView | null>
  get(accountId: AccountId, runId: RunId): Promise<RunView | null>
  events(accountId: AccountId, runId: RunId, after?: number): Promise<{ events: RunEvent[]; lastSeq: number; more: boolean } | null>
  sweep(): Promise<{ lost: number; shown: number; reasons: number }>
  promptRules(provider: PromptRules): void
  session(accountId: AccountId, sessionId: string): Promise<SessionView | null>
  linkDocument(accountId: AccountId, sessionId: string, documentId: string, options?: { tx?: Tx }): Promise<void>
  latestForIssue(accountId: AccountId, issueId: string): Promise<{ sessionId, runId, state } | null>
}
export type SessionView = { id: string; title: string; issueId: string | null; documentId: string | null; projectId: string | null }
export type PromptRulesRun = { runId: RunId; sessionId: string; requestId: string | null; issueId: string | null; documentId: string | null }
export type PromptRules = (accountId: AccountId, run: PromptRulesRun) => Promise<{ instructions: string; inputs?: RunFile[] } | null>
```

  `RunView.files` and `RunView.text` are the result. `RunView.projectId` is the run's project: the work item's, else the one the start named. `session` reads the `agentSessions` record. `linkDocument` patches only its `document` field, in the caller's transaction when given one, and does nothing when it already holds that id; runs stays the one writer of the record from the server. A run that settles adds `{ runId, accountId, sessionId, state, issueId, documentId }` to the outbox under `runs.settled.documents` and `runs.settled.channels`, keyed by run id, for `done`, `failed`, `stopped` and `waiting_input`. `platform.outbox.on` takes one handler per topic, so each consumer has its own topic and its own retries. A consumer reads the rest with `get`.

### documents (blocks B07 and B08)

Owns the content rules for documents and decks, which are records in the `documents` collection.

- `body` (documents) and `slides` (decks) are strict fields. A save from a stale copy is a conflict. The stale content is kept as a saved version, never dropped and never written over the newer one.
- An agent's result goes through the same save. If the document changed while the agent worked, the agent's content becomes a version marked as not applied, and the work item says so.
- The agent reads and writes files, not the editor's format. A document is handed to it as `report.md` and a deck as `deck.json` in the task folder. The server converts what comes back into blocks and slides.
- Export builds DOCX from a document and PPTX from a deck on the server, so a result can be sent back over a channel with no browser open.
- `report.md` is CommonMark with GFM tables, strikethrough and task items. Underline is `<u>`, a line break inside a block is `<br>`, a callout is `> [!NOTE]`, and a linked issue or document is a paragraph that holds only `[ref](legan:issue/<ref>)` or `[ref](legan:doc/<ref>)`. Blocks to Markdown to blocks gives the same blocks. Markdown the editor cannot hold is flattened: nested lists become one level, headings 4 to 6 become heading 3, images become their alt text, rules are dropped.
- `deck.json` is `{ "slides": [...] }` in the editor's slide shape. An agent may leave out `id`, `title`, `body`, `notes` and `source`. A file that fails gets named problems, such as `slide 3: chart series needs at least one point`, for the work item to show.
- `exportDocx({ title, body })` and `exportPptx({ title, slides })` return `{ fileName, contentType, bytes }`. Both write Arial, `vi-VN` and NFC text, with real headings, lists, tables, links, native charts and speaker notes. A body whose first block is a heading with the title's text is not given a second title. A chart slide with no body has no takeaway panel, and a chart unit made of words is set one space from the number (`%`, `‰` and `°` are not).

```sql
documents_versions (account_id, document_id, n, kind, reason, by, run_id, restored_from, doc_rev, title, content jsonb, bytes, kept, opened_at, at,
                    primary key (account_id, document_id, n))
documents_runs     (account_id, run_id, session_id, document_id, kind, base_rev, file_id, created_at, primary key (account_id, run_id))
documents_requests (account_id, key, response jsonb, created_at, primary key (account_id, key))
```

- A version keeps the full content in `documents_versions`, not in a workspace record, so the browser snapshot never carries old content and no record grows with history. The server-owned collection `documentVersions` mirrors each version without its content, so a history list updates live. Its record id is `ver_<first 24 hex of sha256(document id)>_<n>`.
- The version shape (`VersionSummary`; `DocumentVersion` adds `body` or `slides`):

```ts
type VersionReason = 'saved' | 'conflict' | 'agent' | 'agent_not_applied' | 'restore'
type VersionSummary = {
  document: string; n: number; kind: 'document' | 'deck'; reason: VersionReason
  by: string | null; run: string | null; restoredFrom: number | null
  rev: number | null; applied: boolean; title: string; bytes: number; at: string
}
```

  `by` is the account id for a person, `legan` for the agent, null when unknown. `rev` is the document revision the content had (for `conflict` and `agent_not_applied`, the stale revision it was based on). `applied` is false for `conflict` and `agent_not_applied`. Versions are compared by content (`body` or `slides`, as `jsonb`) and title, never by record revision, so writes that touch neither (`viewed`, `touched`) keep no copy. Before any change replaces the content, the current content and title are kept as a `saved` version unless the latest applied version already holds them. A save whose content and title equal the latest applied version writes nothing and answers that version with the document's current `rev`. With `newVersion: true` it also marks that version kept. Saves by one person within `SAVED_GROUP_MS` (10 minutes) of the version they started update that version instead of adding one. A save with `newVersion: true`, sent when a person clicks Save version, adds a version when something changed, and no later save updates the version it answers. `conflict`, `agent`, `agent_not_applied` and `restore` versions are always written.
- Routes, all 404 for another account's document:
  - `POST /api/documents/:id/save { requestId, baseRev, title?, body | slides, newVersion? }` → `{ status: 'saved', rev, version }` or `{ status: 'conflict', rev, version }`. A stale `baseRev` writes the sent content as a `conflict` version and leaves the document alone. The same `requestId` returns the first answer (key `save:<requestId>`). 400 `invalid_content` or `wrong_kind`; 413 `too_large`.
  - `GET /api/documents/:id/versions` → `{ versions: VersionSummary[] }`, newest first. `GET /api/documents/:id/versions/:n` → `{ version: DocumentVersion }`.
  - `POST /api/documents/:id/versions/:n/restore { requestId }` → `{ status: 'restored', rev, version }` (key `restore:<requestId>`).
  - `POST /api/documents/:id/ask { requestId, sessionId, message, agent, model?, machineId?, issueId? }` → `{ run }`. Starts a run on the document. `issueId` defaults to the document's `issue`. The file, the rules and the remembered `rev` come from the prompt rules below, as for any run on a document.
  - `GET /api/documents/:id/export` → the DOCX or PPTX, `Content-Disposition: attachment; filename="<ASCII>"; filename*=UTF-8''<percent-encoded>`, dated by `platform.clock`, with linked issues as `<ref> <title>` and linked documents by title.
- `runs.settled.documents` is handled once per run (key `run:<runId>` in `documents_requests`, written in the same transaction as the change). The document a run works on is, in order: the one its prompt handed it; the run's `documentId`; its work item's live `document`; its conversation's live `document`. A run with none of these is told to save `report.md` or `deck.json` and, when it does, creates `doc-<runId>` or `deck-<runId>`: `issue`, `project`, `team` and `owner` (assignee, else creator) from the work item; with no work item, `issue: null`, `project` from the run (else the conversation), `team` from that project, `owner: null`. Its title is the result's first heading, else the work item's title, else the conversation's title, else `Untitled` (`Untitled deck`). A run that saves neither file makes nothing. A run with a document gets it as `report.md` or `deck.json` (file key `documents:run:<requestId or runId>`), the rules for editing it, and its `rev` is remembered for the run. For a `done` run it reads that file back. The base revision is the run's own, or the latest one remembered for the same session and document. Same revision: applied as an `agent` version. Changed or unknown: an `agent_not_applied` version, the document untouched. A file that fails: nothing is written but the activity. After a document is made, applied or kept as not applied, the run's work item gets `document` when it has no live one, and the conversation's `document` is set to it (`runs.linkDocument`). So a run creates a document only when neither its work item nor its conversation has one, and a conversation later tied to a work item hands its document to a work item that has none; a work item that has its own keeps it, and the conversation then points at that one. A new document drops a first block that is a level 1 heading with the title's text, compared trimmed and case-folded. Each outcome adds the activity comment `act-<runId>-document` with `document` and `version` when there is a work item.
- Conversion (Markdown both ways, DOCX, PPTX) runs in a worker thread, two at a time, 20 s and 512 MB each, so the event loop never waits on it. `report.md` is capped at 0.5 MB and `deck.json` at 1 MB, with at most 500 brackets and 500 `* _ ~` per paragraph. A result whose content would not fit a 1 MB record is refused with a reason.

```ts
export type DocumentsHandle = {
  exportFor(accountId: AccountId, documentId: string): Promise<ExportedFile | null>
  agentOutcome(accountId: AccountId, runId: string): Promise<{ document: string | null; applied: boolean } | null>
}
```

### channels (block B09)

Owns Telegram and task email, and the one shape every channel's messages take.

- A channel is one entry in `server/src/modules/channels/registry.ts`: its id (a lower-case slug, `^[a-z][a-z0-9-]{1,30}$`), its descriptor `{ label, noun, via }` ("Email", "an email", "by email"; "Telegram", "a Telegram message", "on Telegram") and its adapter. `Channel` is the type of those keys, and nothing else lists the channels. The contract is in `channel.ts`, and each channel's own code lives in `channels/<id>/`.
- The adapter turns a claimed message into the standard message `{ channel, from, name, text, subject, at, attachments, thread }`, where `thread` is the channel's own typed reply address (a chat and message for Telegram; the address, subject, last `Message-ID` and references for email). It also says which open item a message with no explicit link continues, maps its address to and from the `channels_threads` columns, sends a reply and records it with `recordSent`, says whether every message gets an acknowledgement (`confirmsEveryMessage`), and mounts its inbound route under `/api/channels/<id>/`. A missing member or descriptor field fails the typecheck.
- The pipeline (`process.ts`, `queue.ts`, `reply.ts`, `send.ts`, `store.ts`) never names a channel. Its words come from the descriptor only: the creation event reads `created the issue from ${noun}`, and a message with no usable text is titled `Request from ${label}`. `ci/checks/channels.mjs` fails server code outside `registry.ts` and the channel's own folder that compares a channel or source kind to a channel id, or retypes the list. The registry is a parameter of the module (`channelsWith(registry)`, with `channels` the production set), so a test drives a stand-in channel through the real pipeline (`memo.test.ts`).
- The `channel` column of `channels_inbound`, `channels_outbound`, `channels_threads` and `channels_sends` is checked as a slug, not against a list, so a new channel needs no migration for it. The per-channel columns of `channels_threads` and `channels_outbound` are still Telegram's and email's.

- Every incoming message is stored first, keyed by its source id: `channels_inbound` is unique on `(channel, source_id)`, with the email `Message-ID` (or `sha256:<hash of the raw bytes>` when the header is missing) and `<bot id>:<update_id>` for Telegram. A repeat is a no-op that answers success. The raw email is kept in the file store under `channels/email/<sha256>.eml`.
- Each stored message is `accepted` (it names its account), `held` (`dmarc`, `unknown_sender`, `no_account`, `too_large`, `malformed`, and for Telegram `not_private`, `link_code_invalid`) or `ignored` (`automatic`, `sender_verified`, `linked`, `unsupported`, `empty`, `armed`). An email with no text, no attachment and, for a new request, no subject is `empty`, so nothing creates a work item or starts a run from a message with nothing in it. A held or ignored message never becomes work and is never answered. A held email is replaced by a later trusted copy with the same `Message-ID`, so a forged copy cannot block the real one.
- Email: `POST /api/channels/email/inbound` takes the raw message from the legan.app Worker, signed with HMAC-SHA256 over `v1\n<unix ts>\n<envelope from>\n<envelope to>\n<raw size>\n<sha256 of the body>` with `CHANNELS_EMAIL_SECRET`. A timestamp more than 300 seconds off or a wrong signature gets 401. It answers 202 when stored, 200 for a repeat. A message over 20 MiB arrives as its header block alone and is held as `too_large`.
- An email is trusted only when Cloudflare's first `Authentication-Results` field (authserv-id `mx.cloudflare.net`) says `dmarc=pass` with `header.from` equal to the From domain, there is exactly one From, the recipient is `task@` or `task+w-<token>@` on `TASK_EMAIL_DOMAIN`, and the From address is allowed for an account. Automatic replies are `ignored`.
- An account's sign-in address is allowed from the start: it is added the first time the account opens its channel settings or sends mail from that address, and once removed it stays removed. Any other address stays pending until its owner sends one email from it, passing the same DMARC check, to the `task+v-<code>@` address shown when it was added (one day, single use). This stops one account from listing another person's address and receiving their mail. An address is allowed on at most one account.
- Telegram: there is no shared bot. Each account connects one bot it made with BotFather, stored in `channels_telegram_bots`: the token sealed with AES-256-GCM under `CHANNELS_TOKEN_KEY` (12-byte IV, tag, ciphertext; the account id is the associated data; `token_key_version` is 1), the webhook secret as its SHA-256, an unguessable `hook_id`, and the bound chat. Without `CHANNELS_TOKEN_KEY` Telegram is not available.
- Connect: `getMe` checks the token, then `setWebhook` points the bot at `SITE_ORIGIN/api/channels/telegram/hook/<hook_id>` with a new `secret_token` and `allowed_updates: ["message"]`, then the row is written, all under a lock on the account and the bot. After that `setMyCommands` lists `/new` ("Start a new task") in the chat menu; a failure there is logged and the connect still succeeds. Disconnect leaves the commands alone. If the write fails, a bot that is not the account's current one gets `deleteWebhook`. A bot another account holds is refused before `setWebhook`. A different bot replaces the account's bot, and the old one gets `deleteWebhook` after the write. The same bot again gets a new address and secret and keeps its chat, which is how a broken webhook is repaired. Disconnect calls `deleteWebhook` and deletes the row even when Telegram cannot be reached.
- `POST /api/channels/telegram/hook/:hookId` answers 404 for an address no bot holds (a replaced or disconnected bot), checks `X-Telegram-Bot-Api-Secret-Token` against the hash in constant time (401 otherwise) and answers 200 to everything it stores. It needs no session and no `Origin`: the browser guard lets a request with neither cookie nor `Origin` through, and the Worker proxies all of `/api/`. Until a chat is bound, only `/start <code>` in a private chat with the account's code is taken; the code is an HMAC of the hook id under the key, so it lasts until the chat is bound or the bot is connected again. After that only the bound chat is the owner. Any other chat, and the owner before binding, is held and gets one short refusal per bot connection, keyed in the outbox by bot, connection and chat. Messages from bots get nothing.
- A message continues an existing work item when it is sent to the item's `task+w-<token>@` address, cites a sent `Message-ID` in `In-Reply-To` or `References`, or replies to a Telegram message the same bot sent for that item (`channels_outbound` is unique on bot, chat and message id). `/new` or a new email subject starts a new one. A bare `/new` makes nothing: it is `ignored` as `armed`, sets `new_armed_at` on the bot, and the bot answers once "Send your request in the next message and Legan starts a new task." (not again while armed). The next accepted message from the chat (text, or a file with or without a caption) is then new work and clears it, unless it replies to a Legan message, which continues that item and leaves `/new` waiting. Armed lasts 30 minutes and is kept in the database. Otherwise a Telegram message continues the chat's most recent open item (not done, canceled or duplicate).
- Browser: `GET /api/channels`, `POST /api/channels/email/senders { address }`, `DELETE /api/channels/email/senders/:address`, `POST /api/channels/telegram/bot { token }` → 201 `{ bot }`, `DELETE /api/channels/telegram/bot` → 204 (404 when none). `GET /api/channels` answers `telegram` as `{ available: false }`, or `{ available: true, bot: null | { username, connectedAt, linked: null | { username, linkedAt }, startUrl } }`, with `startUrl` (`https://t.me/<username>?start=<code>`) only while no chat is bound. Connect errors: 400 `token_invalid` (not the shape of a token, no call to Telegram), 400 `token_rejected` (Telegram answered 401 or 404), 409 `bot_taken`, 503 `telegram_unreachable` (anything else from Telegram, or no answer in 10 seconds), 404 `channel_unavailable` (no key). A channel without its settings answers `{ available: false }` here and 404 on its webhook.
- The worker below uses `claimNextInbound()`, which leases the oldest accepted message for 60 seconds with `FOR UPDATE SKIP LOCKED` (at most 5 attempts), `finishInbound(claim, workItemId)` marks it processed, and `mutationId` (`channels:<inbound id>`) makes creating the work item safe to repeat. `replyAddress(accountId, workItemId)` and `recordSent(accountId, sent)` record what Legan sends so replies resolve. An accepted message sends `pg_notify('channels_inbound', id)`.
- A worker in the api process takes accepted messages one at a time: woken by that notify, polling every 5 seconds, stopped at shutdown. For each it creates the work item in Triage (or adds the message to the item it continues as a comment), stores the attachments through `files` and links them on the item's activity, then answers the item's waiting run with `runs.answer` or starts a run in the item's session with `runs.start`. Quoted text is cut from email replies. A message that arrives while the item's run is live stays on the item, starts nothing, and the next reply says so.
- The agent is the account's default from the `settings` record `computer` (`{ agent, models }`), else Claude. The work item number is planned once per message (`planned_item_id`), so a crash between claim and finish makes one item.
- A follow-up message is the `activity` record `act-<inbound>`: `{ issue, kind: 'comment', who: null, text, at, replies: [], attach, source: { kind, from, name } }`. When it answers or starts a run, the record also gets `session` and `run`, as `act-<run>` has, so a page can show it inside that conversation instead of as a separate comment. A message kept while the item is busy has neither. The creation event of a new item never has them.
- Keys that make each step safe to repeat: the issue mutation `channels:<inbound>:issue:<id>`, the activity `channels:<inbound>:activity` and its link to the run `channels:<inbound>:activity-run`, files `channels:<inbound>:<n>`, the run `requestId` `channels:<inbound>`, and `channels_runs` keyed by run.
- Replies go only for runs that channels started, on the channel the request came from, from the `runs.settled.channels` outbox topic: the result text and files when done, the question when waiting, and a short reason with a next step when failed or stopped. Telegram also gets an acknowledgement when a request is taken. Email gets a message before the result only when the work cannot start yet or something was left out.
- A request that cannot start is told so once, in the message that acknowledges it, on its own channel and in the email thread. The words depend on `queuedCause`: "Got it. Saved as work item ISS-1 (title). No computer is connected to Legan yet, so it starts by itself once you connect one in Settings, This computer." for `no_computer`, "… None of your computers is online right now, so it starts by itself as soon as one is back online." for `all_offline`, "… Claude Code is not ready on any online computer, so it starts by itself once it is ready on one." for `agent_not_ready`, and `queuedReason` for the rest. Email opens with "Legan saved your request as work item ISS-1 (title)." Replies are in English whatever language the request is in, like every other reply.
- Once is per run, so per request: `channels_runs.waiting_told_by` holds the send key that told it (`channels:notice:<inbound>` or `channels:waiting:<run>`), and only that key may tell it, so an outbox retry of the same send still can. A redelivered update or email is a duplicate inbound and makes no notice; a notice handled again reuses its `channels_sends` key.
- When `runs.waiting.channels` arrives for a run channels started that is still queued and not yet told, the thread gets "ISS-1 (title) has not started yet." and the same sentence. When a computer connects, the run starts and the normal result reply follows; there is no "started" message.
- A follow-up while the item's run is still queued starts nothing and does not repeat the notice. Telegram gets "Your message is saved on ISS-1 (title), which has not started yet. When its current request is done, reply again and Legan will act on this message." Email gets nothing, as with any follow-up while the item is busy, and the result reply mentions the saved message.
- When a done run's files include `report.md` or `deck.json`, the reply carries the item's document exported by `documents.exportFor` as DOCX or PPTX in place of that working file. The reply waits for documents (`documents.agentOutcome`, null until documents has handled the run) by throwing so the outbox retries; after 6 attempts, about a minute, it sends the working file and says the Word or PowerPoint file was not ready. If the agent's version was not applied because the document changed, it sends the working file and says why.
- Email replies come from `TASK_EMAIL_FROM`, sent with `TASK_RESEND_API_KEY` when it is set, with `Re:` on the subject, `In-Reply-To` and `References` from the thread, `Reply-To` from `replyAddress()`, and their own `Message-ID`, recorded with `recordSent`. Resend gets `Idempotency-Key` `channels:reply:<run>` (or `channels:notice:<inbound>`), and the payload is stored first so a retry sends the same message. Files over the 29 MB budget are named in the text instead.
- Telegram replies go through the account's own bot, and only to its bound chat: a thread whose chat is not the bot's bound chat (after a disconnect or a new bot) gets no reply. A file sent in the chat is downloaded only by the bot that received it.
- Telegram replies use `sendMessage` with `reply_parameters` (split at 4096 characters) and `sendDocument` for files (50 MB). Each part is recorded in `channels_sends` before it is sent. A part whose earlier send ended without a clear answer is not sent again: a rare missing message, never a double. A 429 or a lost connection before sending is retried by the outbox.

## The browser

`app/src/lib/remote/` holds the client. Its public file is `index.js`: `remoteMode()`, `startRemote()`, `signOut()`, `remote()` and `onConflict(collection, fn)`.

- One flag decides the mode at start: the build variable `VITE_LEGAN_REMOTE=1`. Without it (Storybook, the offline demo, every test) the app keeps its in-memory demo data. With it, `src/areas.js` asks `GET /api/auth/session` before the first render. `startRemote()` answers `{ state }`: `signed-out` (a 401 or `workspace: null`: it has already sent the page to `/login?next=<path, query and hash>`, and nothing renders), `unavailable` (any other answer or no answer: `src/main.jsx` draws a "can't be reached" screen whose Try again reloads the page) or `signed-in`. With a session it first replaces the address's first segment with the account's slug when they differ (`/app/…`, an old slug, another account's slug), keeping the rest of the path, the query and the hash, so the app never shows another workspace. It puts the server's workspace `name` and `slug` into the store's `workspace` value and puts them back whenever anything else writes them; only `saveWorkspace({ name?, slug? })` changes them, through `PATCH /api/auth/workspace`, and answers `{ ok: true, workspace }` or `{ ok: false, code, message, suggestion }`. `currentWorkspace()` returns `{ slug, name }`. `app/src/lib/address.js` has `basePath(slug)` (`/<slug>`), `workspaceAddress(slug, location)` and `loginAddress(location)`, the one place the lib layer builds an address; a path router uses `basePath`. Then it replaces the whole store with the account's own empty-workspace state (`freshState`), so no demo record or demo setting is ever shown or synced, then loads the snapshot, makes the defaults, opens the stream and from then on turns every store change into mutations. Setting `session.signedIn` to false (the workspace menu's Log out does this) is caught: the app stays drawn, the client flushes for up to 2 seconds, `POST /api/auth/sign-out` runs and the page goes to `/login`. A sync answer of 401 also goes to `/login`.
- `keys.js` is the one list of synced store keys. Every key not in it stays local to the tab (session, route, selection, open panels, drafts being typed, and the view preferences of pages without their own synced key). The Inbox, Search, Home, issue list and Work display choices are synced: `inboxView`, `searchView`, `recents` (the recent searches), `homeDocumentViews` (dismissed pins and the Home document list views), `issuesList` (each list's layout, display options and filters, including unsaved edits to a saved view), `workView` (the Work sidebar's display options and the composer's agent and model) and `agentModel` (the chat model). A key is one of three kinds. `records`: an array of objects with an `id`, one record per item in the collection named like the key, with data the item itself, plus one record `storeOrder/<key>` with `{ ids }` for the array order. `map`: an object keyed by id, one record per entry with data `{ value }`. `value`: any other value, one record `storeValues/<key>` with data `{ value }`. A server module that writes a collection the browser reads uses these shapes; a `records` item without `id` in its data gets the record id.
- The store's synced keys always equal the server's records with this tab's unconfirmed mutations replayed on top. A subscriber on `update` diffs the previous and next value of each synced key by record id: a new item is a `put` with `baseRev: 0`, a changed item a `patch` of the changed top-level fields (a `put` when a field was removed), a missing one a `delete`; maps, values and orders are `put`. Mutations go out in order, at most 100 a request and one request at a time. A failed request is resent with the same mutation ids after a backoff from 0.5 to 30 seconds, so a resend is a duplicate on the server.
- A stream change from this tab's own mutation is skipped. Any other change replaces the server copy of the record (an older `rev` is ignored) and the key is rebuilt, so a local edit that is still unsent survives a remote change to another field. The stream reconnects from its cursor with the same backoff. On `resync` the client reloads the snapshot and keeps its unsent mutations.
- A change to a strict field (`STRICT` in `keys.js`, mirroring the server's policy: `body` and `slides` of `documents`) is never sent as a sync patch. The client holds it over the server copy, so the store shows it, and keeps the `rev` it was made on (`remote().held(collection, id)`); a change elsewhere to other fields moves that base, a change to the content does not. The editor buffers typing for 350 ms before it reaches the store, so the document page calls `remote().pin(collection, id)` when a burst starts and `unpin` when it ends: if content saved elsewhere (another tab, an agent) lands while the burst is still in the buffer, the hold that follows takes the `rev` and content from before that change, so the save becomes a `conflict` version and the person is told, never a silent overwrite. With nothing landing meanwhile the pin changes nothing. While a document's content is held, this browser's other changes to that document (title, `touched`, `updatedAt`, a pin) wait in the queue and are sent once the held content is released, so nothing of its own moves the server's `rev` between the base and the save. `remote().parked(collection, id)` shows what waits; a save sends a waiting title with the content. A new document is still created by sync with its content. `createSaver` in `documents.js` saves held content through `POST /api/documents/:id/save` 1.5 seconds after the last edit, when the document is left (`flushDocument(id)`) and before sign-out, without `newVersion`; Save version is `saveDocument(id, { newVersion: true })`. One save per document runs at a time, a lost connection is retried with the same `requestId`, and the held copy is released once the stream shows the saved `rev`. A `requestId` is pinned to the held content and its base `rev`, so every send of the same content uses the same one. When the page is hidden (`visibilitychange` to hidden, or `pagehide`) the document page first flushes its typing without metadata, then `saver.hide()` sends every waiting edit at once with `fetch` `keepalive: true` (`api().documents.save(id, input, { keepalive: true })`), so the request outlives the tab; content over the 60 KB budget, under the browser's 64 KB keepalive cap, goes as a normal save instead. A save that has its answer but is still waiting for the stream is released first, so the keepalive save starts from the answered `rev`. `hide()` sends nothing for a document while a sync change to it or an earlier save of different content is still unanswered, since either could land first and make the base stale. Every waiting edit is also kept in the browser under `legan.drafts.documents.<account>` (cleared on sign-out with the other drafts) with its `requestId`, base `rev` and a hash of the content it started from. A save of the same content, or any later save, clears it. A second after the next load, `saver.restore()` reads what is left: content the server already has is dropped; content whose server copy is still what it started from is held again and saved, and `onDocumentSave` hears `status: 'restored'`; content whose server copy changed since is sent with its old base and `requestId`, so the server keeps it as a `conflict` version and the person is told, and nothing is put back over the newer content. A save that lands twice returns the first answer. On `conflict` the held copy is dropped, the store shows the server's content, and `onDocumentSave(fn)` hears `{ id, status: 'conflict', version }` so the screen can say "Your edits were kept as version n". A refusal keeps the edit and is heard as `status: 'error'`. A `conflict` on any other mutation goes to the handler registered with `onConflict(collection, fn)` as `{ key, collection, id, mine, server }`, and the store shows the server's record. With no handler the conflict is kept in `remote().unresolvedConflicts()` and handed to the first handler that registers. A create that collides with an existing id is a conflict too, except when the only copy on the server is deleted: a put that is not a default is then sent again on the deleted record's `rev`, which brings it back. That is how a document from Recently deleted is restored after a reload, when the page no longer knows the deleted record.
- The document screens read history from the synced `documentVersions` records (`useServerVersions`), fetch a version's content with `api().documents.version`, restore with `api().documents.restore`, and in remote mode keep no `versions` or `revisions` on the record. The server stores whatever fields a record carries, so those arrays would otherwise sync as plain data.
- Defaults appear exactly once: the app's own empty-workspace state (`freshState`) is put through ordinary mutations with deterministic ids and `baseRev: 0`, which the server refuses with a quiet conflict when the record exists or was deleted. Two tabs opening a new account at once make one copy, and a deleted default stays deleted.
- `uid()` returns `<prefix>-` and 14 random base-36 characters, unique per account across reloads and tabs.
- `startFresh`, `changeWorkspace` and `reset` replace the whole store. They belong to the demo, and in remote mode they do nothing. `?in` and `?fresh` are ignored. The old agent screens' simulated runs and chat answers are off too: `newRun` returns null and a chat message is not sent.
- `api()` from `index.js` (built by `createApi` in `api.js`) is the one browser client for the backend routes beyond sync: `files` (`upload(file, { idempotencyKey, onProgress, signal, name })` over XHR for progress, `downloadUrl`, `text`), `machines` (`pairingCode`, `list`, `remove`), `runs` (`start`, `get`, `events`, `stop`, `answer`, `rerun`), `documents` (`save`, `versions`, `version`, `restore`, `ask`, `exportUrl`) and `channels` (`state`, `addSender`, `removeSender`, `connectTelegram(token)` returning the bot, `disconnectTelegram`). Every mutating call sends JSON, because the server refuses a cookie-carrying POST or DELETE without it. A call that makes work takes a `requestId` from `newRequestId()`, made once per user action and reused on its retry, and refuses to run without one. A refusal is an `ApiError` with `code`, `message` and `status`. No answer at all is `code: 'network'`, `status: 0`. A 401 from any route calls `onSignedOut` once, which goes to `/login`. `followRun({ api, runId, onEvents })` takes each `agentRuns` record through `update(record)`, fetches only when `events` passes what it holds, pages to the end and keeps one ordered list with no gaps and no repeats. `app/scripts/remote-live.mjs` runs the client against a real server; start the server with `node --import ../app/scripts/remote-live-mail.mjs src/main.ts` and `RESEND_API_KEY` set, so the sign-in code lands in `LEGAN_MAIL_LOG`.
- `site/` serves the app. `npm run build` there runs `vite build --mode product` in `app/` into `site/dist/assets/app/`: `base` `/assets/app/`, hashed files beside `index.html`, `VITE_LEGAN_REMOTE=1` built in. The product build loads each page pack on demand: `app/scripts/page-routes.mjs` reads every pack's `routes` array (path, area and layout must be plain strings) so the shell knows a path's layout before its pack arrives, the app keeps the current page drawn until the next pack is ready, and it loads the other packs when the browser is idle or a link is pointed at or focused. The demo build and Storybook keep loading every pack at start. The build writes each route's chunks into `index.html` as a JSON block; the Worker turns the block into `modulepreload` and style `Link` hints for the page asked for and removes it before answering. The sign-in page imports the design system only through `app/src/design-system/signin.js`. `node app/scripts/check-bundle.mjs site/dist/assets/app` runs in the `site` lane and fails when the app entry, the app's first scripts, the sign-in scripts or styles, or the preloaded font grow past their budgets. The Worker answers `/<slug>` and `/<slug>/*` (a first segment that is slug-shaped and not reserved) with that `index.html` (`no-store`), a file under `/assets/app/` with a one-year immutable cache when its name is hashed and an hour otherwise, and a missing file or `/assets/app/index.html` with a plain 404. `/` and `/login` with the session cookie ask `GET /api/auth/session` (1.5-second limit) and redirect a signed-in visitor to `/<slug>` (or a same-site `next`), or to `/login` while the workspace is owed; without the cookie, or when the backend is down, slow or refusing, they serve the landing page (`private, no-cache`) or the sign-in page (`private, no-store`), both `Vary: cookie`. Redirects are `private, no-store`. `/app` and `/app/*` redirect to `/<slug>/*` the same way, and the browser keeps the hash; without a session they serve the app, which sends the visitor on. Every app answer carries a Content-Security-Policy (`default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data: blob:`, `connect-src 'self'`, `frame-ancestors 'none'`, and more in `site/worker/headers.js`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`.

## The runner protocol

All requests carry the device token. Bodies are JSON unless noted.

| Request | Purpose |
| --- | --- |
| `POST /api/runner/pair { code, name, os, previousToken? }` → `{ token, machineId }` | Link a computer. No token needed. `previousToken` retires this computer's earlier link. |
| `GET /api/runner/me` → `{ machineId }` | Whether the token still works: 200, or 401 once revoked. |
| `DELETE /api/runner/me` → 204 | The runner is being removed: revoke this computer. |
| `POST /api/runner/poll { agents, running: [runId], version? }` → `{ commands }` | Heartbeat and work, held up to 25 seconds. `agents` is `[{ id, name, version, model, problem? }]`, `version` the runner's own `x.y.z`. Commands: `{ type: 'run', run }`, `{ type: 'stop', runId }`. |
| `POST /api/runner/runs/:id/events { leaseToken, events }` → `{ stop?: true }` | Ordered events, safe to resend. 409 `lease_lost` means stop the agent. |
| `GET /api/runner/runs/:id/inputs/:fileId` | Download an input file of a run this computer claimed and that has not ended. |
| `POST /api/runner/runs/:id/artifacts` (multipart: `leaseToken`, `path`, `file`) → `{ fileId }` | Upload a result file. Same run, path and content returns the same id. |

`run` is `{ id, leaseToken, sessionId, agent: 'claude' | 'codex', model, prompt, resumeSessionId?, folder, inputs: [{ fileId, path }] }`. The runner hands `prompt` to the agent unchanged and writes each input at `path` inside `folder`.

What the runner may rely on: an event batch with `events: []` renews the lease, and the runner sends one every 20 seconds; `question` ends the run as `waiting_input` with no `done` after it; result file ids come in `done.files`; `failed.reason` may be `runner_restarted`, `folder_busy`, `agent_missing` or `sandbox`; stop wins over upload; any 4xx other than 401 and 409 on an event post means the run is gone for this runner.

How the runner gets onto a computer, runs as a service and stops for good once revoked is in `runner/README.md`. The site serves `/install.sh`, `/install.ps1` and `/runner/manifest.json` with `cache-control: public, max-age=0, must-revalidate`, and the runner files at `/runner/<x.y.z>/<file>` for a year, immutable. `install` and `runner` are reserved workspace addresses (see Reserved addresses under identity). An installed runner reads the manifest when its service starts and every six hours, and moves itself to a newer version once no run is in flight.

The agent asks the user a question by ending its turn with a line that starts `LEGAN_QUESTION:`. The runner turns that into a `question` event and ends the run as `waiting_input`. The answer starts a new run that resumes the same agent session.

## Rules that hold everywhere

- A step that can run twice must give the same result twice. Name the key that makes it so.
- Save first, then act. A command, a message or a run exists in the database before any side effect.
- No work is held open by a browser request. Closing the tab cancels nothing.
- Never report a state the system has not confirmed.
- An unknown or failed state gets a name and a next step the user can take.

## Still needed from a person

- A Resend key and sending domain, and `CHANNELS_TOKEN_KEY` for Telegram. The Railway project exists. [LEGAN-DEPLOY.md](LEGAN-DEPLOY.md) lists each variable and where its value comes from.
- `EDGE_SECRET`, set both on the backend and on the `legan-web` Worker.
