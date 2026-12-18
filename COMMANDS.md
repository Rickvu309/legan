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
| `node ci/dev.mjs new migration <module> <name>` | Writes the next `NNN_<name>.sql` of a server module, numbered after every migration merged on `origin/main`, and names the `owns_tables` list to update | Every agent adding a table or column |
| `node ci/dev.mjs land` | Refuses `main` and uncommitted changes, checks the title and body, runs `changed` unless `--checked <run>`, pushes and opens the PR from `--body-file`. Then follows it: updates the branch when `main` gains a commit in its area, and merges with `--match-head-commit` once CI is green on that base. Stops after 5 updates. Run it again to resume | Every agent, once per PR and after each fix |
| `node ci/dev.mjs land --status [--wait]` | Reads the PR and each check without acting, and shows only the failing lines of a red job. `--wait` follows until merged (0) or red (1) | Every agent; the lead for any PR with `--pr <n>` |
| `node ci/verify.mjs stack up` | Starts a whole local Legan from an empty data folder: Postgres, the server, the built app behind the site Worker, mail and Telegram stand-ins. Prints the run id once a person could sign in | Every agent proving a change |
| `node ci/verify.mjs stack down <run>` | Stops what that run started and keeps its evidence folder | Every agent, after every run |
| `node ci/verify.mjs stack list` | Lists this checkout's runs and whether they are up | Every agent |
| `node ci/verify.mjs session new <run> --out <file>` | Signs in a fresh account on a local run with the code from its captured mail, writes the session to a mode-600 file and makes it the run's account. Never prints the cookie or the code | Every agent |
| `node ci/verify.mjs session check --site <origin> --cookie-file <file>` | Prints the account alias and workspace slug a session file signs in as | Lead on legan.app, any agent locally |
| `node ci/verify.mjs runner up <run>` | Pairs a throwaway computer named `verify-<id>` in its own HOME, with the repo's runner or with `--install` the real one-line installer. Refuses while the account has another computer online | Every agent; the lead with `--site --cookie-file` |
| `node ci/verify.mjs runner down <id>` | Stops, uninstalls and deletes a throwaway computer, then proves no process, no home and no computer with its name is left | Whoever ran `runner up` |
| `node ci/verify.mjs runner list` | Lists the throwaway runners on this machine and whether each is alive | Every agent |
| `node ci/verify.mjs run <run> "<message>"` | Starts a run through the API, follows it, saves `history.jsonl` and checks sequence numbers, final state, files and one agent start. `--nemesis restart-server\|kill-runner` on a local run | Every agent; the lead with `--site --cookie-file` |
| `node ci/verify.mjs run check <history.jsonl>` | Checks a saved run history again | Anyone |
| `node ci/verify.mjs doctor [<run>]` | Says whether this machine can run a stack, and whether a run is worth driving | Every agent, before each drive |
| `node ci/verify.mjs stack up --ref <commit>` | Starts the same stack from another commit, built in the run's scratch folder, for a before and after | Every agent, through `drive --base` |
| `node ci/verify.mjs drive <run> <step>...` | Drives the real screens with short steps found by role and full name, with condition waits only, and keeps pictures, ARIA snapshots and the API calls. With `--site --cookie-file --slug` it drives a deployed site | Every agent locally; only the lead on legan.app |
| `node ci/verify.mjs drive <run> --base [<ref>] <step>...` | Runs the same steps on a stack of the base and on the run, side by side, and names the steps the change fixed | Every agent proving a fix |
| `node ci/verify.mjs journey <run> <name>` | Runs a saved journey from `ci/verify/journeys/` (sign-in, connect-computer, start-work, documents, hidden-pages), or a script journey | Every agent |
| `node ci/run.mjs journeys` | Starts a stack of this tree, runs the kept journeys (every signed-in page draws, connect a computer, start work, documents, hidden pages) and stops it | CI on every change under `app/`, `site/`, `server/` or `runner/`; any agent before a push |
| `node ci/verify.mjs records <run> <collection> [fields]` | Prints the server copy of one collection as the run's account sees it | Every agent, as the second view |
| `node ci/verify.mjs mail <run>` / `telegram <run>` | Shows what left a run through the mail and Telegram stand-ins | Every agent |
| `node ci/verify.mjs evidence <dir\|run> [--check]` | Shows an evidence folder's verdict, steps and where it ran, old drive folders too. `--check` exits 1 when meta is missing, a step has no result, or a file holds a secret, and names the file and line | Every agent, after each drive |
| `node ci/verify.mjs evidence <dir\|run> --check --copy-to <out>` | Copies every evidence folder that passes the check into `<out>` and names the ones it refuses | The `journeys` CI job, before it uploads evidence |
| `node ci/verify.mjs evidence <dir\|run> --pr <n>` | Checks the folder, puts its pictures on the private `proof` release and posts its proof as one PR comment, updated in place, then prints the comment URL | Every agent with a behaviour change; the lead after a live run |
| `node .agents/skills/show-legan/bin/show-legan.mjs <tree.json>` | Checks a decision or result page and draws it as Markdown and a picture | Every agent showing a plan or a result |
| `node ci/ops.mjs status` | Shows the commit the site and the backend run, how far each is behind `origin/main`, what those commits touch, pending migrations, the `ci` state, and the newest green commit with the command that deploys it. Read-only, needs no credential | Anyone |
| `node ci/ops.mjs deploy [--commit <sha>] [--site] [--backend] [--dry-run] [--backup-taken <dump>]` | Puts `origin/main`, or with `--commit` a green commit behind it, live in the safe order, waits for each part to answer the new commit, then runs the smoke check. Refuses a dirty checkout, red `ci`, missing sign-in, and a migration without a fresh backup. Does nothing when nothing is behind | Lead |
| `node ci/ops.mjs restart [--limit <seconds>]` | Restarts the backend, judges it by the health answer instead of the hanging `railway restart`, and reports the seconds of downtime | Lead |
| `node ci/smoke.mjs <site> [--backend <origin>] [--version <commit>] [--site-version <commit>]` | Checks the live site and backend from outside, with no secret | Anyone |
| `node ci/run.mjs quick` | A check under a minute while you edit: comments, rule checks, packs, the fast app checks, oxlint on changed files, server `tsc`, and only the tests the diff reaches, server modules through their `pack.yml` dependents. Prints what it skipped. Rules: [ci/quick.rule.md](ci/quick.rule.md) | Every agent, between edits |
| `node ci/run.mjs <mode> --install` | Runs `npm ci` first for each package the chosen lanes need, and skips a package already installed from its current lockfile | Every agent, in a fresh worktree |
| `node ci/run.mjs changed` | Runs the local preflight of the lanes your diff selects, lists what CI runs on push, and prints a run id when it passes | Every agent, before every push |
| `node ci/run.mjs changed --full` | Also runs the heavy lanes locally while holding one machine-wide heavy-check slot. A full machine waits up to 120s (`LEGAN_HEAVY_WAIT`), then exits 75 and says to land the branch so CI runs them | An agent diagnosing a failure CI already showed, one at a time |
