# quick runs the cheap checks and only the tests a diff reaches, and is never the bar before a push

`node ci/run.mjs quick` reads the same diff as `changed`: committed and uncommitted changes since the merge base with `origin/main`, and untracked files.

- It always runs `node ci/comments.mjs`, the repository rule checks in `node ci/checks.mjs`, and the repository-wide ts-packwerk check. Together they take a few seconds.
- A change under `app/` adds `check:tokens`, `check:icons` and `check:harness`, and oxlint over the changed app files only.
- A changed `.js`, `.mjs` or `.ts` file under `server/` or `runner/` is linted with the server's oxlint config. A change under `server/src/` adds the server `tsc`.
- A change in `server/src/modules/<name>/`, its migrations included, runs that module's tests and the tests of every pack whose `pack.yml` depends on it, directly or through another pack, read from the `pack.yml` files. A change to a file directly in `server/src/` runs the entry's tests.
- A change in `server/src/platform/` runs only the test next to the changed file. Every module depends on the platform, so the graph would run the whole suite, and `changed` does that.
- A change under `runner/`, `site/`, `cli/`, `ci/` or `app/` runs the test files next to the changed files: `name.test.*` in the same folder or in the package's `test/` folder, or the changed test file itself.
- Each file with no test next to it, and each module the change does not reach, is printed as a `skip` line.

`ci/quick.test.mjs` holds this rule. Change `ci/quick.mjs`, this file and the tests together.
