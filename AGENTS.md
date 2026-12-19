# Legan Design System

Storybook is the current deliverable. Start with the [glossary map](GLOSSARY-MAP.md) and follow the [app guide](app/AGENTS.md) when changing pages or components.

Find code with `node ci/dev.mjs find "<anything>"` first: words on screen, a name, route, story id, class, token, value, file or server collection. One call answers where it lives, who owns it and what touches it; use `grep` and `sed` for what that answer leaves out.

The backend lives in `server/`. Read the [backend guide](server/AGENTS.md) before you change it, and the [Beta architecture](docs/LEGAN-BETA-ARCHITECTURE.md) before you change a decision.

Comments are banned in every file. Name things so the code reads without one, and put the reason for a change in its commit message. `node ci/comments.mjs` enforces this, and `node ci/run.mjs changed` and CI run it.

## Proving a change

Before you hand over a change a person sees, the API answers or the runner does, prove it with the [verify-legan](.agents/skills/verify-legan/SKILL.md) skill. Prove it on CI first: `node ci/dev.mjs remote drive "sign-in" "go /workbench" "shot workbench"` or `node ci/dev.mjs remote journey <name>` starts a stack on a GitHub runner before a PR exists, drives it, checks the evidence and downloads it, and on a PR the `journeys` lane starts a stack, drives the kept journeys in `ci/verify/journeys/` and uploads their evidence, so put the steps that prove your change in a journey and push. A local stack (`node ci/verify.mjs stack up`, then `node ci/verify.mjs drive`, and `drive --base` to show a fix failing on the base and passing on the change) is for iterating on what CI showed, and needs a stated reason (Landing a change). For a change to motion, a drive's `film` step holds the animations a step starts and writes a strip of timed frames, and `moved`, `still` and `steady` check it (verify-legan, Motion). A film holds one step a person takes and cuts at 1000ms, so it cannot record what arrives from the server. `node ci/verify.mjs evidence <folder> --check` refuses a folder with no verdict, no provenance or a secret in it, and `--pr <n>` posts it on the PR. Show a plan, a choice or a finished result with the [show-legan](.agents/skills/show-legan/SKILL.md) skill. [COMMANDS.md](COMMANDS.md) lists every command.

## Landing a change

Many agents work on Legan at once on one shared machine. Every change lands through a pull request, and the `ci` check decides when it merges. [COMMANDS.md](COMMANDS.md) lists every command.

CI is the default place for heavy work: Chrome, Storybook, accessibility, parity, the full server suite, Docker and verify stacks. CI is free for this public repository, and each local run loads the machine every other agent works on. Locally, run the fast preflight and the unit tests you touched, then push and read CI.

A heavy command started here does not run unless you say why it must run locally, in the same command: `LEGAN_LOCAL="<why, 12 characters or more>" <command>`. Give a reason only to iterate on a failure CI already showed. A reason that repeats a test is refused: repeat it with `remote --repeat`. Without one the command exits 77 at once with `Not started: "<check>" is a heavy check, and heavy checks run on CI` and the commands that get it from CI. That message means: commit, then run the check on CI with `node ci/dev.mjs remote <lane>`, or land the branch and read CI. Do not invent a reason to get past it.

- With a reason, a heavy command takes one of `max(1, cores / 24)` machine-wide slots (`app/scripts/heavy-slot.mjs`). A full machine refuses at once with exit 75 and `Refused: "<check>" needs a heavy-check slot`, naming who holds them. `LEGAN_HEAVY_WAIT=<seconds>` waits instead. A check started by a slot holder, such as a lane of `node ci/run.mjs changed --full`, runs in its parent's slot. A verify stack holds its slot for as long as it runs, and a drive on it runs in that slot.
- A verify stack and a `node ci/dev.mjs up` stack stop themselves after 30 minutes with no command touching them (`LEGAN_STACK_IDLE_MINUTES`), and keep their evidence folder. Every heavy command first sweeps the machine: it frees slots whose process is gone, stops stacks older than that whose agent is gone, and stops Chrome left behind by a check that exited.
- A release build states its own reason and waits up to 30 minutes for a slot: `npm run deploy` in `app/` and in `site/`, so `node ci/ops.mjs deploy` too. It checks the exact files being shipped, so it is the one heavy check that must run here. `app/scripts/npm-walk.mjs` walks those scripts in `site/scripts/deploy.test.mjs`, `app/scripts/npm-walk.test.mjs` and `ci/ops/deploy.test.mjs`, so a guard change cannot break a release silently.
- Every granted local run is logged with its reason. `node app/scripts/heavy-slot.mjs --log` sums them up.

- `node ci/dev.mjs remote <task>` runs one heavy check on a GitHub runner from your commit, before a PR exists: any lane of `node ci/run.mjs` (`node ci/dev.mjs remote stories --only <story id pattern>`, `node ci/dev.mjs remote server <test file>`), `remote journey <name>`, `remote drive <step>...` and `remote bench`. Pictures of the public design site or landing page, for a design audit, come from `node ci/dev.mjs remote drive --site https://design.legan.app "open /iframe.html?id=<story id>&viewMode=story" "shot <name>"`: signed out and with no stack, it spreads the pages, each starting at an `open` step, over several runners (`--machines <n>`), and prints the picture count and where they are. It pushes the commit to a scratch branch `remote/<branch>/<task>`, waits, prints one verdict line and only the failing lines of a red run, downloads failure screenshots and evidence into `.legan/remote/<run id>/`, and deletes the scratch branch. `--no-wait` returns the run URL and `remote --status --wait` follows it later. It refuses uncommitted changes unless you pass `--include-dirty`. Exit 0 green, 1 red, 2 setup, 3 CI out of reach.
- For an unreliable test, run `node ci/dev.mjs remote <task> --repeat <n>`: n copies of one ui test (`remote ui --only "<test name>"`, the film tests too), story (`stories --only "^<story id>$"`), server test file, journey or drive, each on its own runner at the same time, so 20 copies take about as long as one. It prints `k of n passed`, the failing lines of each failed copy once per distinct failure, and downloads only the failed copies' evidence. At most 50 copies; exit 1 when any copy failed.
- `node ci/run.mjs quick` checks your diff in well under a minute while you edit, including the server tests your change reaches, and says what it skipped. It is not the bar before a push.
- `node ci/run.mjs changed` runs the fast local preflight for your diff (comments, static checks, contract and unit tests, and server typecheck, lint and boundaries) and lists the heavy browser, Storybook, Postgres and Docker lanes CI runs on push. It must pass before you push. Add `--full` only to diagnose a failure CI showed, and `--install` in a fresh worktree to install what the lanes need first.
- `node ci/dev.mjs land --title "type(scope): subject" --body-file <file> --no-wait` lands a committed branch. It refuses `main` and uncommitted changes, checks the title with `ci/title.mjs` and the body with `ci/pr-body.mjs`, runs `changed` (or trusts `--checked <run>`, the id a passing `changed` prints), pushes with upstream and opens the PR. Run it again after each fix: it resumes, never opens a second PR, and updates the body when you pass `--body-file`.
- Then start `node ci/dev.mjs land --follow` in the background and go on with your next task; you are woken when it exits. It touches only GitHub, so the worktree is yours again. When the base branch has a merge queue, it hands the green PR to the queue, which tests it on top of the newest base and the PRs ahead of it and merges it; it never updates the branch. Without a queue, it updates the branch when `main` gains a commit that selects a lane in common with the PR (the map in `ci/changes.mjs`), merges with `--match-head-commit` only when CI is green on a base that holds every such commit, and stops after 5 updates. Act on its final line:
  - `Merged #<n>...`: done.
  - `Red: ...` or `Removed #<n> from the merge queue: ...`: the failing lines are printed above it. Fix, commit, run `land --no-wait` and `land --follow` again.
  - `It conflicts with ...`: rebase as rule 4 says, then the same.
  - Anything else names its next step; do that.
- `node ci/dev.mjs queue` lists every open PR into `main` that is queued, with its position, or was taken out of the queue, with the reason and its red group run. A removed PR stays open: fix it as for `Red`.
- By hand, on your own PR only: `gh pr merge <n> --auto --squash` queues it once its checks are green, `gh pr merge <n> --disable-auto` undoes that before it is queued, and the GraphQL `dequeuePullRequest` mutation in COMMANDS.md takes a queued PR out. Follow either with `land --follow --pr <n>`.
- `node ci/dev.mjs land --status [--wait] [--pr <n>]` reads a PR without acting, and prints only the failing lines of a failing job. Your work is done when the PR is merged, not when it is pushed.

The rules behind the commands:

1. One task is one branch and one PR, from the newest `origin/main`.
2. Write the body from `.github/pull_request_template.md`. It opens with a **Now:** line and a **Proof:** line, then `## Before / after`. When a person will see the change, the body needs two screenshots of the same state on `main` and on your branch: run `node ci/proof.mjs --ci --story <story id> --route <path> --pr <n>`, which takes both on CI, measures each pair and fills the section, then say in a sentence what to look at. Only with pictures you already have, run `node ci/proof.mjs --before <main.png> --after <branch.png>` and paste the table it prints. When nothing looks different, write `No visible change:` and what changed instead. Write `Fixes LEG-<n>` when the work has a Linear issue. The allowed title types and scopes are in `ci/title.mjs`, and the body rule is in [ci/pr-body.rule.md](ci/pr-body.rule.md).
3. Tests never retry. Rerun a failed job at most once, and only when its failing lines show a failure outside your change. When only `title` or `pr-body` failed, fix it with `gh api -X PATCH "repos/{owner}/{repo}/pulls/<n>" -f title=<title>` or `-F body=@<file>` (`gh pr edit` fails on this repository). Do not rerun by hand: the `description` workflow sees the edit, waits for the ci run to finish, and reruns only its failed jobs, so `ci` turns green without rerunning a lane.
4. Rebase only when GitHub reports a conflict, not because `main` moved. Then run `git rebase origin/main`, resolve the conflict, and push with `git push --force-with-lease`. `land` never force-pushes.
5. Two PRs that are each green can break `main` together. Merge through `land`, never by hand: the merge queue, or without one `land`'s updates, test each PR on the newest `main`.
6. Never push to `main`, and never merge with `--admin`. Every push to `main` runs all lanes, and a red run opens a "main is red" issue. Fixing or reverting that comes before any other work.

Deployment stays manual. Run `npm run deploy` in `app/` from a clean checkout of a green `main` to publish Storybook to https://design.legan.app. The site (the landing page, sign-in and the app at https://legan.app/<workspace>) and the backend on Railway deploy with `node ci/ops.mjs deploy`, and only the lead runs it. `node ci/ops.mjs status` shows what is live. [docs/LEGAN-DEPLOY.md](docs/LEGAN-DEPLOY.md) explains both and keeps the manual steps. The demo app and offline HTML exports stay local.

## Checks

These rules fail CI instead of relying on memory. `node ci/run.mjs changed` runs all of them except the title check, and each failure says what to do.

| Rule | Check |
| --- | --- |
| No comments in any file | `node ci/comments.mjs` |
| A migration that has merged is never edited, renamed or deleted. A new one sorts after every merged one in its folder | `ci/checks/migrations.mjs`, diffed against the merge base with `origin/main` |
| A new migration that drops or renames a table or column needs the line `Destructive-migration: <path of the file>` in a commit message on the branch, and the reason in the PR body | `ci/checks/destructive.mjs` |
| Every variable `server/src/platform/config.ts` reads is in `.railway/railway.ts` and in the variable table of `docs/LEGAN-DEPLOY.md`, and neither names one it does not read | `ci/checks/config.mjs` |
| Module boundaries outside ts-packwerk: imports between top-level folders, files ts-packwerk skips, calls to `/api` and `remoteMode()`. The rules are in Boundaries below | `ci/checks/seams.mjs` |
| Every `node ci/...` command a Markdown file quotes in code names an entry point, mode or command, and flags that exist | `ci/checks/commands.mjs` |
| A server channel is one entry in `server/src/modules/channels/registry.ts` (id, descriptor, adapter). Server code outside that file and the channel's own folder `server/src/modules/channels/<id>/` never compares a channel or source kind to a channel id literal and never retypes the list; it asks the channel's adapter or descriptor. A missing adapter member or descriptor field fails the server typecheck | `ci/checks/channels.mjs` and `tsc` in the server lane |
| A PR title is `type(scope): subject`, with the types and scopes listed in `ci/title.mjs` | `node ci/title.mjs "<title>"`, run by the `title` job on every PR |

`node ci/checks.mjs` runs the six `ci/checks/` files, in the `comments` job and lane. A new check is a file there that exports `summary`, `fix` and `check({ root, base })`, with its tests next to it.

[LeganDsCli](cli/README.md) is a standalone development tool. Keep it out of the app build and deployment. ts-packwerk enforces pack boundaries; read Packs in the [app guide](app/AGENTS.md).

## Boundaries

Legan is one app split into modules. Each rule below has a check that fails in CI. ts-packwerk's old exceptions sit in `pack_todo.yml` files that only shrink, and the rules `ci/seams.mjs` checks have none.

| Rule | Check |
| --- | --- |
| A file uses another pack only when its `pack.yml` lists that pack under `dependencies`, only through the files it lists under `public`, and only at its own layer or lower. Static and dynamic `import()`, `import.meta.glob`, re-exports, CSS and asset imports and tests all count. | ts-packwerk over `app/src` and `server/src` (`npm run check:boundaries` in `app/`, static and server lanes). Old crossings sit in each pack's `pack_todo.yml`. |
| A pack's public surface grows only on purpose. | `max_public_names` in every app `pack.yml` except the design system's. ts-packwerk fails `door_budget` above it. |
| Each top-level folder imports only the folders it may. `site/` may use `app/`, `runner/` and `server/`. `ci/` may use `app/`, `runner/` and `site/`. `.agents/` skills may use `ci/`, the tools they wrap. `app/`, `server/`, `runner/`, `cli/` and every other folder use only their own files, so the runner ships alone and the server never loads the app. | `node ci/seams.mjs`, rule `part`, from `REACHES` in that file. |
| A file ts-packwerk does not read, such as a story, a script in `app/scripts` or `app/.storybook`, `site/` or `ci/`, enters a pack only through one of its public files. Name a new seam as an interface in the pack's `pack.yml`, as `app/src/design-system#tooling`, `app/src/pages/workspace/documents#site` and `server/src/modules/identity#site` do. A `testing` interface opens only to a test, a story or a file in a `testing/` folder, as in ts-packwerk; `server/src/modules/identity#testing` is how `site/worker/address.test.mjs` compares the server's address rule with the sign-in page's. | `node ci/seams.mjs`, rule `privacy`. |
| Only `app/src/lib/remote` calls the server, and only `app/src/lib/agent/agentTransport.js` calls the local agent worker. Nothing else calls `fetch` or names an `/api` path. The log-in pages use `app/src/lib/remote#auth`, which keeps the store and sync client out of the `/login` bundle. | `node ci/seams.mjs`, rule `server-call`. |
| Only `app/src/lib` and the app entry ask `remoteMode()`. A screen asks `available(feature)` from `app/src/lib/available.js`, or calls a `lib` function that holds the signed-in and demo branches. | `node ci/seams.mjs`, rule `mode`. |

`ci/checks/seams.mjs` runs them through `node ci/checks.mjs`, in the `comments` job on every change and in `node ci/run.mjs changed`. `node ci/seams.mjs` runs them alone. Each failure is one line, `file:line  rule  message`. These rules have no list of allowed crossings: every crossing fails. `ci/seams.test.mjs` plants one crossing of each rule and proves the check fails on it. Fix a failure in the import, or open a named interface in the pack's `pack.yml` and give the reason in the PR.
