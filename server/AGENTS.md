# Legan backend

One Node 24 process: Hono over Postgres, TypeScript run directly by Node with no build step. The contract is [docs/LEGAN-BETA-ARCHITECTURE.md](../docs/LEGAN-BETA-ARCHITECTURE.md). Read it before you change behaviour.

## Run and test

Run these commands from `server/`. Tests start a real Postgres through `embedded-postgres`, so they need no Docker and no database of your own.

- `npm ci`: installs the dependencies once.
- `node --test 'src/modules/runs/**/*.test.ts'`: runs one module's tests. `node --test src/platform/outbox.test.ts` runs one file. Run the tests of what you changed locally, and let CI run the rest.
- `npm run check`: runs everything CI runs here: `tsc`, oxlint over `server/` and `runner/`, ts-packwerk boundaries, then every test. The full suite is heavy: run it on CI. `node ci/dev.mjs remote server` runs the whole lane on a GitHub runner before a PR exists, and `node ci/dev.mjs remote server src/platform/outbox.test.ts` only those files. Locally it needs `LEGAN_LOCAL="<why>"` and a machine-wide heavy-check slot (see Landing a change in [ci/AGENTS.md](../ci/AGENTS.md)), so run it here only to iterate on a failure CI already showed. `npm run typecheck`, `npm run lint` and `npm test -- <files>` stay light.
- `node ci/dev.mjs up --account you@legan.test`, from the repository root, when a unit test cannot show what you need: runs this worktree's server against its own Postgres (data kept in `.legan/pg`), behind the site Worker and the app, on free ports. The server restarts when a file it loads changes. Sign-in mail lands in `.legan/mail.jsonl`, and `curl -b .legan/cookie <site>/api/...` calls the API signed in. `node ci/dev.mjs down` stops it when you are done, and it stops itself after 30 minutes with no command or request touching it. `--fresh` drops the database. By hand, `DATABASE_URL=postgres://... SITE_ORIGIN=<site origin> npm start` serves on `HOST` (default `0.0.0.0`) and `PORT` (default 8787). `npm run migrate` only applies migrations. The variables are in `src/platform/config.ts`. When you add one, add its name to `variables.ignore` in `.railway/railway.ts` and to the table in [docs/LEGAN-DEPLOY.md](../docs/LEGAN-DEPLOY.md). `node ci/checks.mjs` fails until all three agree.
- `Dockerfile` builds the deployed image. The `image` CI lane (`node ci/run.mjs image`, Docker required) builds it and checks it against Postgres.

## Layout

- `src/platform/`: config, db, migrate, http, log, ids, clock, outbox, files, mail, server, and `testing/`. Modules import only `platform/index.ts`. Tests may also import `platform/testing/index.ts`.
- `src/modules/<name>/`: one pack per module. `index.ts` is its only public file.
- `src/modules.ts`: the ordered module list. `src/main.ts` serves, and `src/migrate.ts` is the pre-deploy migration step.

## Add to a module

Work inside `src/modules/<name>/` only. You never edit `modules.ts`, `main.ts` or the platform to add a route or a table. A new module is the one exception: list it in `src/modules.ts` after the modules it uses, in `src/pack.yml` `dependencies`, and as a `server-<name>` layer in the root `packwerk.yml`, above the layers of the modules it uses.

- Routes: return `routes(app)` from `start`. The `app` is already mounted under `/api`, so `app.post('/auth/start', ...)` serves `POST /api/auth/start`. Parse every body and query with zod. Throw `new HttpError(status, 'snake_code', 'A sentence for people.')` for a refusal. Never use 502 or 504: Cloudflare replaces those from an origin with its own HTML page, so the browser never sees the code. Use 503. `HttpError` throws on both.
- Tables: run `node ci/dev.mjs new migration <module> <name>` from the repository root after `git fetch`. It writes `migrations/NNN_<name>.sql` numbered after every merged migration of that module, and refuses while your branch holds one that sorts before a merged one. Prefix each table with the module name (`runs_events`), and list it under `owns_tables` in the module's `pack.yml`. Never edit a migration that has merged. Add a new file numbered after the last one. Drop or rename a table or column only after a release that no longer reads it, and mark the decision with a `Destructive-migration: <path>` line in a commit message. `node ci/checks.mjs` enforces all three.
- Functions for later modules: type the export as `Module<RunsHandle>` and return them from `start`. A later module gets them with `start(platform, use) { const runs = use(runsModule) }`. First add the earlier module (`server/src/modules/runs`) to your module's `pack.yml` `dependencies`.
- Side effects after a write: call `platform.outbox.add(tx, topic, key, payload)` inside the `db.tx`. Register `platform.outbox.on(topic, handler)` in `start`. Delivery is at least once, so a handler must be safe to run twice.
- Cross-process wake-ups: `db.listen(channel, onNotify)`, and `select pg_notify(channel, payload)` in the writer's transaction. `onNotify(null)` means notifications may have been missed: re-read from your cursor.
- Long-lived responses such as SSE end when `platform.shutdown` aborts. On SIGTERM the server gives requests already in flight 25 seconds to finish.

## Test a module

```ts
import { after, test } from 'node:test'
import { testApp, TEST_SITE_ORIGIN } from '../../platform/testing/index.ts'
import { identity } from './index.ts'

const { app, platform } = await testApp([identity]) // fresh database, migrated, routes mounted
after(() => platform.close()) // without this the test process never exits
test('...', async () => {
  const res = await app.request('/api/auth/start', { method: 'POST', headers: { origin: TEST_SITE_ORIGIN, 'content-type': 'application/json' }, body: '{"email":"a@b.co"}' })
})
```

List each earlier module the one under test uses, in order: `testApp([identity, workspace, runs])`. `platform.clock.advance(ms)` moves time. `platform.mail.sent` holds sent mail. `platform.logs` holds parsed log lines. Test a module's behaviour through `index.ts` or HTTP, and never mock a module of our own. A pure file with no database, such as a parser or an exporter, may be tested through that file, so `index.ts` exports only what other modules use.

### Tests that involve time

Tests run on machines that are busy with other work. A test that passes alone must pass when the machine's load average is far above its core count.

- Never assert that code finished within so many milliseconds. To prove that a parser or a check does bounded work, use `assertLinearWork(label, size => () => work, size)` from `platform/testing`. It measures the main thread's CPU time at a size and at 8 times that size and fails when the work grows more than 8^1.5 ≈ 22.6 times. Waiting for a core does not count as CPU time, and the ratio cancels out the machine's speed. Pick sizes that keep the same refusal or result at both sizes, and check that a planted quadratic path makes the test fail.
- Never sleep for a fixed time and then assert that something happened. Wait for the event itself: a log line, a stream event, a state you poll with a deadline.
- A fixed sleep may only show that something did not happen, such as no request after a stop.
- An elapsed-time bound is allowed only to tell a wake-up apart from a long timer the test sets itself, such as a 60-second poll hold. Keep the bound far from both outcomes. When the slow outcome already leaves its own trace, such as a `server.drain_timeout` log line, assert on that trace instead.
- Use `platform.clock.advance(ms)` for anything the module times with the platform clock.

## Module boundaries and the check behind each rule

`npm run check` runs every check below, and CI runs it in the `server` lane. A rule with no check is a wish, so add the check when you add a rule.

| Rule | Enforced by |
| --- | --- |
| A module imports another module only through its `index.ts`. Type-only imports, `import('x').T` types, re-exports and literal `import()` count. | ts-packwerk `privacy` |
| A module imports only modules it lists in its `pack.yml` `dependencies`. | ts-packwerk `dependency` |
| A module imports only modules above it in `modules.ts`. The platform imports no module. | ts-packwerk `layer` (the `server-*` layers in `packwerk.yml`) and `cycle` |
| Only a test or a `testing/` file imports `platform/testing`, and only when its pack lists `server/src/platform#testing`. | ts-packwerk `testing` |
| SQL names only the module's own tables, listed under `owns_tables`. | ts-packwerk `table` |
| Every export reachable from `index.ts` writes its type. | ts-packwerk `public_type` (`enforce_public_types`) |
| `index.ts` exports only what other modules use. A new export raises `max_public_names` in `pack.yml`, so the reviewer sees the door grow. | ts-packwerk `door_budget`; `npx ts-packwerk door server/src/modules/<name>` lists who uses each name |
| Runtime code imports no devDependency. | ts-packwerk `package` |
| Every script file in `server/src` is checked, whatever its extension (`.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`). | `include` in `packwerk.yml` |
| A dynamic `import()` names its file in a plain string. | `src/boundaries.test.ts` |
| A relative import stays inside `server/src`. | `src/boundaries.test.ts` |
| `new URL(path, import.meta.url)` stays inside the file's own pack. The few files that point outside on purpose are listed in `FILE_URLS_OUTSIDE_PACK`. A test that needs a module with no migrations uses `NO_MIGRATIONS` from `platform/testing`. | `src/boundaries.test.ts` |
| No `createRequire`: `node:module` is not imported. | oxlint `no-restricted-imports` in `oxlint.config.ts` |
| Each module serves only the `/api` paths it owns, as listed in `OWNED_PATHS`. A new prefix goes there and in the architecture document. | `src/boundaries.test.ts` |

There are no `pack_todo.yml` files under `server/` and no `enforce_*: false`. Keep it that way: fix a violation, don't record it.

## Other rules the checks enforce

- `npm run check:boundaries` runs ts-packwerk over the whole repository with the root `packwerk.yml`. Pack names are paths from the repository root, such as `server/src/modules/identity`.
- Only erasable TypeScript: no `enum`, no namespaces, no parameter properties. Imports end in `.ts`.
- Log with `platform.log` or `c.get('log')`, never `console`. Fields named like `code`, `token`, `cookie` or `body` print as `[redacted]`, and a `Secret` prints as `[secret]`.
