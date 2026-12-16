# Legan Beta architecture

This is the contract every backend, runner and web change builds against. It turns the proposals in the Linear document "Legan Beta v0.1.1" into decisions. Change this file in the same pull request that changes a decision.

Each decision is marked **decided** (chosen, build on it) or **to verify** (chosen, but not yet proven on the deployed product).

## The shape

```text
Browser ── HTTPS ──> legan.app (Cloudflare Worker "legan-web")
                       ├─ /            landing page, static
                       ├─ /app, /login the product, static bundle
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
| Hosting | Backend on Railway. Static web and `/api` pass-through on a Cloudflare Worker at legan.app. Design system at design.legan.app. | to verify |
| Language | TypeScript run directly by Node 24, no build step. Only erasable syntax: no `enum`, no parameter properties, no namespaces. | decided |
| HTTP | Hono on `@hono/node-server`. zod parses every request body, query and config value at the edge of the process. | decided |
| Database | PostgreSQL through `pg`. Plain SQL, no ORM. SQL must run on Postgres 16 and newer. | decided |
| Tests | `node --test` against a real Postgres started by `embedded-postgres`. No mocks of our own modules. | decided |
| Files | One `FileStore` interface with a disk adapter (tests, local) and an S3 adapter (deployed, Cloudflare R2). | to verify |
| Sign-in | Email only. One email carries a 6-digit code and a link. Both are single use and expire in 10 minutes. | decided |
| Session | Random 256-bit token in the `__Host-legan_session` cookie (HttpOnly, Secure, SameSite=Lax). Stored hashed. 30 days, sliding. | decided |
| Runner link | The runner long-polls the backend over HTTPS. No inbound port on the user's computer, no WebSocket. | decided |
| Browser updates | Server-sent events on one stream, replayed from the database by cursor. | decided |
| Queue | Pending runs live in Postgres and are claimed with `FOR UPDATE SKIP LOCKED`. No separate queue service. | decided |
| Task email in | Cloudflare Email Routing hands mail for `in.legan.app` to a Worker, which posts it signed to the backend. | to verify |
| Task email out | Resend, from an `in.legan.app` address, with a reply address that names the work item. | to verify |
| Telegram | Bot API webhook checked by its secret header. One bot, accounts linked by a one-time code. | to verify |

## Repository layout

```text
server/                  the backend
  src/main.ts            starts the process
  src/app.ts             builds the Hono app from the module list
  src/modules.ts         the ordered module list, the only file that names every module
  src/platform/          config, db, http, log, ids, clock, outbox, testing
  src/modules/<name>/    one folder per module, each its own pack
runner/                  the program on the user's computer, its own package
site/                    the landing page and the Worker that serves legan.app
app/                     the product's React app and the design system (existing)
```

`server/src/platform` and each `server/src/modules/<name>` is a ts-packwerk pack. A module may import `platform` and the public file of a module listed in its `pack.yml`. Dependencies point one way, in this order: `identity`, `workspace`, `files`, `machines`, `runs`, `documents`, `channels`. A later module may use an earlier one, never the reverse.

## What a module is

A module is a folder with a small interface and everything else private. Its public file is `index.ts`, which exports one value:

```ts
export type Module = {
  name: string
  migrations: URL                       // folder of NNN_name.sql files, applied in name order
  start(deps: Platform): ModuleHandle   // builds the module from the platform, once per process
}
export type ModuleHandle = {
  routes?(app: Hono<Env>): void         // mounts HTTP routes under /api
  // plus the functions other modules may call, typed per module
}
```

Rules:

- Functions other modules call take typed ids and return typed results. They never take a Hono context.
- Every function that reads or writes account data takes an `AccountId` first. There is no function that reads across accounts.
- A migration is recorded by `(module, file name)`. Never edit an applied migration. Add a new file.
- Tests exercise a module through its interface or through HTTP, against real Postgres.
- A module's tables are private. Another module reads them only through the owning module's functions.

## Platform

| Part | Interface | Notes |
| --- | --- | --- |
| `config` | `loadConfig(env): Config` | Parses and validates the environment once. Secrets are wrapped in `Secret<string>`, which prints as `[secret]`. |
| `db` | `db.query(sql, params)`, `db.tx(fn)`, `migrate(db, modules)` | `migrate` takes an advisory lock so two processes never apply the same file. |
| `http` | `createApp(modules, platform)`, `HttpError(status, code, message)` | Every response to an error is `{ "error": { "code", "message" } }`. Every request gets a request id, returned as `x-request-id` and logged. |
| `log` | `log.info(event, fields)` | One JSON line per event. Fields named `runId`, `issueId`, `messageId`, `accountId` and `requestId` link a failure back to its source. Never log codes, tokens, cookies, file contents or document bodies. |
| `ids` | `newId(prefix)`, branded id types | Ids are `<prefix>_<26 char ULID>`, for example `run_01J...`. |
| `clock` | `clock.now()` | Tests pass a fixed clock. |
| `outbox` | `outbox.add(tx, topic, key, payload)`, `outbox.on(topic, handler)` | A row is written in the caller's transaction and delivered after commit, at least once. `key` makes a repeat add a no-op. Handlers must give the same result when called twice. |
| `testing` | `testPlatform()` | A fresh database per test file, a fixed clock, a disk file store in a temp folder, a mail adapter that keeps messages in memory. |

Mutating requests from a browser must carry `Content-Type: application/json` (or multipart for uploads) and an `Origin` that matches the configured site. Runner requests carry `Authorization: Bearer <device token>` and are exempt from the Origin check.

## Modules

### identity (block B02)

Owns accounts, sign-in codes and sessions.

- `POST /api/auth/start { email }` always answers 204, sends one email, and allows at most 1 send per 60 seconds and 5 per hour per address.
- `POST /api/auth/verify { email, code }` or `GET /api/auth/link?token=` creates the session. A code allows 5 wrong tries, then it is dead. A used or expired code or link is refused with `auth_code_invalid`.
- `POST /api/auth/sign-out` deletes the session row. `GET /api/auth/session` returns `{ account }` or 401.
- For other modules: `requireAccount(c): AccountId`.
- The first sign-in for an address creates the account. There is no password.

### workspace (block B03)

Owns the replicated records: every collection the browser store keeps (projects, issues, activity, documents, templates, agent sessions, settings and the rest).

```sql
workspace_records (account_id, collection, id, data jsonb, rev bigint, deleted bool, primary key (account_id, collection, id))
workspace_changes (seq bigserial primary key, account_id, collection, id, op, data jsonb, origin, mutation_id, created_at,
                   unique (account_id, mutation_id))
```

- `mutate(accountId, origin, mutations): MutationResult[]` applies record changes in one transaction under a per-account advisory lock, so one account's changes commit in `seq` order. A mutation is `{ mutationId, collection, id, op: 'put' | 'patch' | 'delete', data?, baseRev? }`. A repeated `mutationId` returns the first result and changes nothing.
- `snapshot(accountId)` returns every live record and the latest `seq`. `changesSince(accountId, seq)` returns the changes after a cursor. `subscribe(accountId, listener)` signals new changes inside this process.
- `policy(collection, { strictFields, serverOwnedFields })` lets an owning module protect a collection. A browser patch to a strict field must carry the current `baseRev`, or the result is `conflict` with the server's record and nothing is written. A browser write to a server-owned field is refused.
- HTTP: `GET /api/sync/snapshot`, `POST /api/sync/mutations`, `GET /api/sync/stream?after=<seq>` (server-sent events, heartbeats every 15 seconds, replays from the cursor).
- Other modules call `mutate` with origin `server:<module>`. A channel message and a browser click change work through the same function.

Record ids come from the client for client-made records and must be unique per account. The browser's `uid()` therefore returns random ids, not a counter that restarts on reload.

### files (block B04)

Owns uploaded and produced files and their extracted text.

- `POST /api/files` (multipart, one file, at most 50 MB) stores the bytes, extracts text, and returns `{ id, name, kind, size, sha256, text: { status: 'ok' | 'none' | 'unsupported' | 'failed', lines } }`.
- `GET /api/files/:id` downloads the original. `GET /api/files/:id/text` returns the extracted lines. Both refuse another account's file with 404.
- Text comes from TXT, MD, CSV, DOCX, PPTX, XLSX and PDF. Images and anything unreadable give `none` or `failed`, and the browser says so. Legacy `.doc`, `.xls` and `.ppt` are `unsupported`.
- For other modules: `put(accountId, input): FileRef`, `open(accountId, fileId): { meta, stream }`, `text(accountId, fileId)`.
- A file path on the user's computer is never stored as a file's address.

### machines (block B05)

Owns connected computers and their device tokens.

- The browser asks for a pairing code (`POST /api/machines/pairing`, 8 characters, 10 minutes, single use). The runner trades it for a device token (`POST /api/runner/pair { code, name, os }`).
- A device token is shown once, stored hashed, and can be revoked (`DELETE /api/machines/:id`). A revoked token gets 401 on its next request.
- Presence comes from the runner's polls. A computer with no poll for 45 seconds is `offline`. The record the browser reads (`computer`) carries name, OS, status and the agents the runner reports as usable.
- For other modules: `requireMachine(c): { machineId, accountId }`.

### runs (block B06)

Owns runs, their events, questions and settlement.

```text
queued ──claim──> running ──> done | failed
   │                 ├──question──> waiting_input ──answer──> (a new run in the same session)
   │                 ├──stop asked──> stopping ──runner confirms──> stopped
   │                 └──lease expires──> lost ──same lease reports again──> running
   └──stop asked──> stopped
```

- A run belongs to one agent session and one account. A rerun or an answer makes a new run with a new id, so an old run's result can never land on a new one.
- `start(accountId, { sessionId, issueId?, documentId?, message, agent, model })` saves the run before any computer sees it, and builds the prompt on the server from the issue, the project's files and the chosen sources.
- The runner claims with `POST /api/runner/poll` (held up to 25 seconds). A claim gives a `leaseToken` valid for 60 seconds. Each event batch extends it. Only an account's own computers can claim its runs.
- Events are `{ seq, type, ... }` with the types the app already renders: `started`, `step`, `stepDone`, `text`, `plan`, `done`, `failed`, `stopped`, plus `question`. `(run_id, seq)` is unique, so a resent batch changes nothing.
- Stop is saved first, handed to the runner on its next poll or event post, and shown as stopped only after the runner's `stopped` event. A run nobody claimed stops at once.
- A lease that expires marks the run `lost`. Nothing reruns it automatically. The user chooses Run again.
- Settlement happens once, on the server, in the transaction that records the terminal event: the result is posted to the work item's activity, result files are attached, the session record is updated, and an outbox row tells channels to reply. The browser never settles a run.
- The runner uploads result files before it sends `done`. `done` lists their ids.

### documents (blocks B07 and B08)

Owns the content rules for documents and decks, which are records in the `documents` collection.

- `body` (documents) and `slides` (decks) are strict fields. A save from a stale copy is a conflict. The stale content is kept as a saved version, never dropped and never written over the newer one.
- An agent's result goes through the same save. If the document changed while the agent worked, the agent's content becomes a version marked as not applied, and the work item says so.
- The agent reads and writes files, not the editor's format. A document is handed to it as `report.md` and a deck as `deck.json` in the task folder. The server converts what comes back into blocks and slides.
- Export builds DOCX from a document and PPTX from a deck on the server, so a result can be sent back over a channel with no browser open.

### channels (block B09)

Owns Telegram and task email.

- Every incoming message is stored first, keyed by its source id (Telegram `update_id`, email `Message-ID`). A repeat is a no-op.
- The sender decides the account: a linked Telegram user id, or an email address on the account's allowed list. Anyone else is held and gets no reply.
- A message continues an existing work item when it replies to one of Legan's messages for that item, or names its id. `/new` or a new email subject starts a new one. Otherwise a Telegram message continues the chat's most recent open item.
- Replies and results go back on the channel the request came from, driven by outbox rows from `runs`.

## The browser

`app/src/lib/remote/` holds the client. At start it asks `GET /api/auth/session`. With a session it loads the snapshot into the store, sends each store change as mutations, and applies stream changes. Without a backend (Storybook, the offline demo) the app keeps its in-memory demo behaviour. One flag decides the mode at start.

## The runner protocol

All requests carry the device token. Bodies are JSON unless noted.

| Request | Purpose |
| --- | --- |
| `POST /api/runner/pair { code, name, os }` → `{ token, machineId }` | Link a computer. No token needed. |
| `POST /api/runner/poll { agents, running: [runId] }` → `{ commands }` | Heartbeat and work. Commands: `{ type: 'run', run }`, `{ type: 'stop', runId }`. |
| `POST /api/runner/runs/:id/events { leaseToken, events }` → `{ stop?: true }` | Ordered events, safe to resend. 409 `lease_lost` means stop the agent. |
| `GET /api/runner/runs/:id/inputs/:fileId` | Download an input file. |
| `POST /api/runner/runs/:id/artifacts` (multipart: `leaseToken`, `path`, `file`) → `{ fileId }` | Upload a result file. Same run, path and content returns the same id. |

`run` is `{ id, leaseToken, sessionId, agent: 'claude' | 'codex', model, prompt, resumeSessionId?, folder, inputs: [{ fileId, path }] }`.

The agent asks the user a question by ending its turn with a line that starts `LEGAN_QUESTION:`. The runner turns that into a `question` event and ends the run as `waiting_input`. The answer starts a new run that resumes the same agent session.

## Rules that hold everywhere

- A step that can run twice must give the same result twice. Name the key that makes it so.
- Save first, then act. A command, a message or a run exists in the database before any side effect.
- No work is held open by a browser request. Closing the tab cancels nothing.
- Never report a state the system has not confirmed.
- An unknown or failed state gets a name and a next step the user can take.

## Still needed from a person

- A Railway project and token, a Resend key and sending domain, and a Telegram bot token.
