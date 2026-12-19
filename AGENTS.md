# Legan Design System

Storybook is the current deliverable. Start with the [glossary map](GLOSSARY-MAP.md) and follow the [app guide](app/AGENTS.md) when changing pages or components.

The backend lives in `server/`. Read the [backend guide](server/AGENTS.md) before you change it, and the [Beta architecture](docs/LEGAN-BETA-ARCHITECTURE.md) before you change a decision.

## Start here

Run `node ci/dev.mjs brief` before you change anything, and again when you move to another folder. For the files your branch changes, or a path you name (`node ci/dev.mjs brief app/src/pages/issue`), it prints the rules of that area, the commands in order, the CI lanes those files select, the stories next to them and the pack they sit in. Read what it prints instead of the whole guides.

Find code with `node ci/dev.mjs find "<anything>"` first: words on screen, a name, route, story id, class, token, value, file or server collection. One call answers where it lives, who owns it and what touches it; use `grep` and `sed` for what that answer leaves out.

Check with `node ci/run.mjs quick` while you edit, and `node ci/run.mjs changed` before every push (`--install` in a fresh worktree). Prove on CI: `node ci/dev.mjs remote <lane>` runs one heavy check on a GitHub runner from your commit, `node ci/proof.mjs --ci --story <story id>` takes the before and after pictures of a change a person sees, and the [verify-legan](.agents/skills/verify-legan/SKILL.md) skill drives the real app. Land: `node ci/dev.mjs body new` writes the PR body to `.legan/pr-body.md` and `node ci/dev.mjs body check` checks it, then:

- `node ci/dev.mjs land --title "type(scope): subject" --body-file <file> --no-wait` lands a committed branch. It refuses `main` and uncommitted changes, checks the title with `ci/title.mjs` and the body with `ci/pr-body.mjs`, runs `changed` (or trusts `--checked <run>`, the id a passing `changed` prints), pushes with upstream and opens the PR. Run it again after each fix: it resumes, never opens a second PR, and updates the body when you pass `--body-file`.
- Then start `node ci/dev.mjs land --follow` in the background and go on with your next task; you are woken when it exits. It touches only GitHub, so the worktree is yours again. When the base branch has a merge queue, it hands the green PR to the queue, which tests it on top of the newest base and the PRs ahead of it and merges it; it never updates the branch. Without a queue, it updates the branch when `main` gains a commit that selects a lane in common with the PR (the map in `ci/changes.mjs`), merges with `--match-head-commit` only when CI is green on a base that holds every such commit, and stops after 5 updates. Act on its final line:
  - `Merged #<n>...`: done.
  - `Red: ...` or `Removed #<n> from the merge queue: ...`: the failing lines are printed above it. Fix, commit, run `land --no-wait` and `land --follow` again.
  - `It conflicts with ...`: rebase as rule 4 says, then the same.
  - Anything else names its next step; do that.
- `node ci/dev.mjs queue` lists every open PR into `main` that is queued, with its position, or was taken out of the queue, with the reason and its red group run. A removed PR stays open: fix it as for `Red`.
- By hand, on your own PR only: `gh pr merge <n> --auto --squash` queues it once its checks are green, and `gh pr merge <n> --disable-auto` undoes that only before it is queued. Once it is queued, `--disable-auto` prints `already queued to merge` and leaves it in the queue: take it out with `node ci/dev.mjs queue --remove <n>`. Remove only your own PRs. Follow any of them with `land --follow --pr <n>`.
- `node ci/dev.mjs land --status [--wait] [--pr <n>]` reads a PR without acting, and prints only the failing lines of a failing job. Your work is done when the PR is merged, not when it is pushed.

[COMMANDS.md](COMMANDS.md) lists every command. [ci/AGENTS.md](ci/AGENTS.md) holds how proving and landing work, the heavy-check slots, the repository checks and the module boundaries.

## Rules for every change

Comments are banned in every file. Name things so the code reads without one, and put the reason for a change in its commit message. `node ci/comments.mjs` enforces this, and `node ci/run.mjs changed` and CI run it.

Heavy checks (Chrome, Storybook, the full server suite, Docker, verify stacks) run on CI. A heavy command started here exits 77 without `LEGAN_LOCAL="<why>"`: commit and run it with `node ci/dev.mjs remote <lane>`, or land the branch and read CI. [ci/AGENTS.md](ci/AGENTS.md) holds the slot rules.

1. One task is one branch and one PR, from the newest `origin/main`.
2. Write the body with `node ci/dev.mjs body new`, which follows `.github/pull_request_template.md`, and check it with `node ci/dev.mjs body check`, which runs the code CI runs. It opens with a **Now:** line and a **Proof:** line, then `## Before / after`. When a person will see the change, the body needs two screenshots of the same state on `main` and on your branch: run `node ci/proof.mjs --ci --story <story id> --route <path> --pr <n>` (before the PR exists, leave out `--pr` and paste the table it prints), which takes both on CI, measures each pair and fills the section, then say in a sentence what to look at. Only with pictures you already have, run `node ci/proof.mjs --before <main.png> --after <branch.png>` and paste the table it prints. When nothing looks different, write `No visible change:` and what changed instead. Write `Fixes LEG-<n>` when the work has a Linear issue. The allowed title types and scopes are in `ci/title.mjs`, and the body rule is in [ci/pr-body.rule.md](ci/pr-body.rule.md).
3. In the `ci` workflow only, a story or test that fails runs once more, alone. Fails twice: red. Fails, then passes: it is *shaky*. A shaky story or test that your PR changed, or whose folder it changed, turns `ci` red until you make it steady. Any other shaky one, and every shaky one on `main`, passes with a "Shaky, not this PR" mark in the `ci` verdict and in `land --status`. A pass on a retry is never proof of a fix: `remote` runs, journeys and local runs never retry, so prove a fix there. `node ci/shaky.mjs list` prints the shaky list (the open issue "Shaky tests and stories"): name, lane, times, last seen and a run. Rerun a failed job at most once, and only when its failing lines show a failure outside your change. When only `title` or `pr-body` failed, fix it with `gh api -X PATCH "repos/{owner}/{repo}/pulls/<n>" -f title=<title>` or `-F body=@<file>` (`gh pr edit` fails on this repository). Do not rerun by hand: the `description` workflow sees the edit, waits for the ci run to finish, and reruns only its failed jobs, so `ci` turns green without rerunning a lane.
4. Rebase only when GitHub reports a conflict, not because `main` moved. Then run `git rebase origin/main`, resolve the conflict, and push with `git push --force-with-lease`. `land` never force-pushes.
5. Two PRs that are each green can break `main` together. Merge through `land`, never by hand: the merge queue, or without one `land`'s updates, test each PR on the newest `main`.
6. Never push to `main`, and never merge with `--admin`. Every push to `main` runs all lanes, and a red run opens a "main is red" issue. Fixing or reverting that comes before any other work.

Deployment stays manual. Run `npm run deploy` in `app/` from a clean checkout of a green `main` to publish Storybook to https://design.legan.app. The site (the landing page, sign-in and the app at https://legan.app/<workspace>) and the backend on Railway deploy with `node ci/ops.mjs deploy`, and only the lead runs it. `node ci/ops.mjs status` shows what is live. [docs/LEGAN-DEPLOY.md](docs/LEGAN-DEPLOY.md) explains both and keeps the manual steps. The demo app and offline HTML exports stay local.
