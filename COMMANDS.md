# Commands

Every tool under `ci/`. `node ci/<tool>.mjs` with no command lists its commands. Exit codes: 0 done or nothing to do, 1 the check failed or action is needed, 2 a setup problem.

| Command | What it does | Who runs it |
| --- | --- | --- |
| `node ci/ops.mjs backup db` | Dumps the live database on Railway, copies the dump to `~/legan-backups` and checks its hash | Lead |
| `node ci/ops.mjs backup files` | Copies the live files volume to `~/legan-backups/files-<time>`, checks every file against `files_files`, and writes a manifest | Lead |
| `node ci/ops.mjs backup check <folder>` | Checks a local files copy against its manifest, offline | Lead |
| `node ci/ops.mjs drill` | Restores the newest dump into a scratch database and the newest files copy into a scratch folder, and checks both | Lead |
| `node ci/ops.mjs runners list --root <folder>` | Lists throwaway runner homes under a folder, live or dead, with their size | Lead |
| `node ci/ops.mjs runners sweep --root <folder>` | Uninstalls and deletes dead throwaway runners, asks before live ones, and names the computers to remove in Legan | Lead |
| `node ci/checks.mjs` | Runs the repository rule checks in `ci/checks/`: merged migrations, destructive migrations, config variables, quoted commands. `node ci/run.mjs changed` runs it | Every agent, through `node ci/run.mjs changed`, and CI |
| `node ci/title.mjs "<title>"` | Checks a PR title against `type(scope): subject` and the types and scopes it lists | The `title` CI job, the `land` command of `ci/dev.mjs`, any agent before opening a PR |
| `node ci/dev.mjs up [--fresh] [--account <address>]` | Starts this worktree's own Legan for the inner loop: Postgres kept in `.legan/pg`, the server restarting on change, mail in `.legan/mail.jsonl`, the site Worker, and Vite with hot reload behind it, on free ports. `--account` writes a session to `.legan/cookie` for `curl -b`. A second `up` prints the same URLs | Every agent changing `server/`, `site/` or the app |
| `node ci/dev.mjs down` | Stops what `up` started in this worktree, keeps the data, and fails if a port or a process is left | Every agent, when done |
| `node ci/dev.mjs status` | Says whether this worktree's stack is up, with its URLs | Every agent |
| `node ci/verify.mjs stack up` | Starts a whole local Legan from an empty data folder: Postgres, the server, the built app behind the site Worker, mail and Telegram stand-ins. Prints the run id once a person could sign in | Every agent proving a change |
| `node ci/verify.mjs stack down <run>` | Stops what that run started and keeps its evidence folder | Every agent, after every run |
| `node ci/verify.mjs stack list` | Lists this checkout's runs and whether they are up | Every agent |
| `node ci/verify.mjs doctor [<run>]` | Says whether this machine can run a stack, and whether a run is worth driving | Every agent, before each drive |
| `node .agents/skills/verify-legan/bin/verify-legan.mjs drive <run> <step>...` | Drives the real screens by role and name and keeps pictures, ARIA snapshots and the API calls. With `--site --cookie-file --slug` it drives legan.app | Every agent locally; only the lead on legan.app |
| `node .agents/skills/show-legan/bin/show-legan.mjs <tree.json>` | Checks a decision or result page and draws it as Markdown and a picture | Every agent showing a plan or a result |
