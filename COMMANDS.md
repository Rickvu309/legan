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
