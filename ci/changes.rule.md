# A change runs the CI lanes its paths need, and a path the map cannot place runs everything

`ci/changes.mjs` checks each changed path against an ordered list of rows. The first row that matches decides that path. A change runs the union of its paths' lanes. Everything means all nine lanes with every story.

- `server/src/modules/identity/address.json` and `address.ts` run the server, site and image lanes. The site's Worker and sign-in page read the same reserved words and address rule, and the site tests compare both sides.
- A change under `server/`, its own `package.json`, lockfile, Dockerfile and Markdown included, runs the server and image lanes.
- A change under `runner/`, its own `package.json`, lockfile and Markdown included, runs the server, site, install and windows lanes. The site build packs the runner and its installer into `site/dist`, so the site lane checks them, the install lane runs the real installer, and the windows lane runs the runner's tests on Windows.
- `.github/workflows/ci.yml` runs everything and the install and windows lanes.
- A change under `.railway/`, its own `package.json` and lockfile included, runs the image lane.
- A change under `site/`, its own `package.json`, lockfile and Markdown included, runs the site lane.
- A `package.json` or `package-lock.json` anywhere else runs everything.
- A change under `ci/`, its Markdown included, runs everything.
- A change under `app/.storybook/`, its Markdown included, runs everything.
- Markdown outside `app/src/` runs nothing.
- `app/oxlint.config.ts` and `app/lint/outtrue-baseline.json` run the static lane. Only oxlint reads them.
- The root `packwerk.yml` runs the static, cli and server lanes. It holds the app's layers and the server's `server-*` layers, and the server lane runs the same repository-wide ts-packwerk check.
- A `pack.yml` or `pack_todo.yml` at any depth outside `server/` runs the static and cli lanes. ts-packwerk reads them in static, and `cli test` copies them and runs ts-packwerk over app/src with newly generated areas. Tightening the entry pack's dependencies passes static and fails `cli test`. check-harness reads only .js, .jsx and .css, and Vite and Storybook import no .yml.
- A change under `cli/` runs the cli lane.
- A change under `app/src/design-system/` runs everything.
- A change to `app/src/data/seed.js` runs everything.
- A change to `app/vite.config.js` runs everything.
- A change under `app/src/pages/`, `app/src/shell/` or `app/src/lib/`, or to `app/src/App.jsx`, runs the six browser lanes and the site lane, with stories limited to the Pages and Checks stories and every docs page. Docs pages link to page stories, and check-stories fails a broken link.

`server/`, `runner/` and `site/` are packages of their own, with their own lockfiles. Nothing in `app/` or `cli/` imports them, and app's oxlint reads only `app/`, so they need none of the six browser lanes. ts-packwerk reads every `pack.yml` in the repository with the root `packwerk.yml`, so a broken server `pack.yml` would also fail the static lane. The server lane runs that same repository-wide check, so a server-only change that passes the server lane passes static too. The server lane runs `server/`'s type check, lint over `server/` and `runner/`, that ts-packwerk check and the tests, then `npm test` in `runner/` when it has a `package.json`. Each package is installed with `npm ci` when it has a lockfile. The site lane runs `runner/install/release-check.mjs`, which fails when a shipped runner file changed since the merge base with `origin/main` and `runner/package.json` has no newer version (the job checks out the whole history for that), then `npm --prefix site run check`, and passes with a line saying so while `site/package.json` does not exist. The site build also builds the app in product mode into `site/dist/app/`, and the site check signs in and opens it at `/app`, so an app change runs the site lane, and the site lane installs `app/` too. A change under `site/` alone does not run the browser lanes: it cannot change the app's code.
A path no row matches runs everything. So does a diff that cannot be read. A skipped check can break main, and an extra run only costs minutes.
Page changes do not narrow to one page area. Six of the seven page areas import each other in a cycle, and every Pages story mounts the whole App through `StoryPage`.
App changes also run the cli lane. `cli/test` parses every page area's `routes` with Babel and runs `check-harness --strict` over a copy of all of `app/src`. A route edit can pass every static check and still fail `cli test`.
The image lane typechecks `.railway/railway.ts` and runs `ci/image.mjs`, which builds `server/Dockerfile`, starts it against Railway's Postgres image and checks migrations, health, the edge secret, the files volume, SIGTERM and the `.railway/pg-*.sh` backup scripts. The image holds only `server/`, so a `runner/` change does not run it. `node ci/run.mjs changed` skips the lane with a line saying so when Docker is not installed. CI always has Docker.
`node ci/run.mjs all` and every push to main run everything.
The comments job is not a lane in this map. It runs on every PR and push, and `node ci/run.mjs changed` and `all` run it first: `node ci/comments.mjs`, then `node ci/checks.mjs`. The job checks out the whole history, since the migration checks diff against the merge base with `origin/main`.
The install lane is not part of everything. It runs `runner/install/check.mjs` on Linux with `systemd --user` and on macOS with launchd, and macOS minutes cost ten times Linux ones, so only a change under `runner/` or to `.github/workflows/ci.yml` selects it, and pushes to main skip it. The windows lane follows the same rule: it runs `npm test` in `runner/` and `runner/install/check-windows.mjs`, the real `irm | iex` install, on `windows-latest`, whose minutes cost twice Linux ones, and `node ci/run.mjs changed` skips it with a line saying so anywhere but Windows. `node ci/run.mjs changed` runs it on Linux in a throwaway home with the background fallback, never touching your own `systemd --user`, and skips it on macOS, where it would load a LaunchAgent into your session.
`ci/changes.test.mjs` holds this rule. Change the rows, this file and the tests together.
