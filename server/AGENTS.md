# Legan backend

One Node 24 process: Hono over Postgres, TypeScript run directly by Node with no build step. The contract is [docs/LEGAN-BETA-ARCHITECTURE.md](../docs/LEGAN-BETA-ARCHITECTURE.md). Read it before you change behaviour.

## Run and test

Run these commands from `server/`. Tests start a real Postgres through `embedded-postgres`, so they need no Docker and no database of your own.

- `npm ci`: installs the dependencies once.
- `npm run check`: runs everything CI runs here: `tsc`, oxlint over `server/` and `runner/`, ts-packwerk boundaries, then every test.
- `node --test 'src/modules/runs/**/*.test.ts'`: runs one module's tests. `node --test src/platform/outbox.test.ts` runs one file.
- `DATABASE_URL=postgres://... SITE_ORIGIN=http://localhost:5173 npm start`: serves on `HOST` (default `0.0.0.0`) and `PORT` (default 8787). `npm run migrate` only applies migrations. The variables are in `src/platform/config.ts`. When you add one, add its name to `variables.ignore` in `.railway/railway.ts` and to the table in [docs/LEGAN-DEPLOY.md](../docs/LEGAN-DEPLOY.md).
- `Dockerfile` builds the deployed image. The `image` CI lane (`node ci/run.mjs image`, Docker required) builds it and checks it against Postgres.

## Layout

- `src/platform/`: config, db, migrate, http, log, ids, clock, outbox, files, mail, server, and `testing/`. Modules import only `platform/index.ts`. Tests may also import `platform/testing/index.ts`.
- `src/modules/<name>/`: one pack per module. `index.ts` is its only public file.
- `src/modules.ts`: the ordered module list. `src/main.ts` serves, and `src/migrate.ts` is the pre-deploy migration step.

## Add to a module

Work inside `src/modules/<name>/` only. You never edit `modules.ts`, `main.ts` or the platform to add a route or a table.

- Routes: return `routes(app)` from `start`. The `app` is already mounted under `/api`, so `app.post('/auth/start', ...)` serves `POST /api/auth/start`. Parse every body and query with zod. Throw `new HttpError(status, 'snake_code', 'A sentence for people.')` for a refusal. Never use 502 or 504: Cloudflare replaces those from an origin with its own HTML page, so the browser never sees the code. Use 503. `HttpError` throws on both.
- Tables: add `migrations/NNN_name.sql`, numbered from `001`. Prefix each table with the module name (`runs_events`), and list it under `owns_tables` in the module's `pack.yml`. Never edit a migration that has merged. Add a new file.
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

List each earlier module the one under test uses, in order: `testApp([identity, workspace, runs])`. `platform.clock.advance(ms)` moves time. `platform.mail.sent` holds sent mail. `platform.logs` holds parsed log lines. Test through `index.ts` or HTTP, never through private files, and never mock a module of our own.

## Rules the checks enforce

- `npm run check:boundaries` runs ts-packwerk over the whole repository with the root `packwerk.yml`. Its `server-*` layers hold the module order: a module may import only modules above it in `modules.ts`. It also enforces privacy (only `index.ts` is public) and table ownership. Pack names are paths from the repository root, such as `server/src/modules/identity`.
- Only erasable TypeScript: no `enum`, no namespaces, no parameter properties. Imports end in `.ts`.
- Log with `platform.log` or `c.get('log')`, never `console`. Fields named like `code`, `token`, `cookie` or `body` print as `[redacted]`, and a `Secret` prints as `[secret]`.
