# Legan Design System

Storybook is the current deliverable. Start with the [glossary map](GLOSSARY-MAP.md) and follow the [app guide](app/AGENTS.md) when changing pages or components.

The backend lives in `server/`. Read the [backend guide](server/AGENTS.md) before you change it, and the [Beta architecture](docs/LEGAN-BETA-ARCHITECTURE.md) before you change a decision.

Comments are banned in every file. Name things so the code reads without one, and put the reason for a change in its commit message. `node ci/comments.mjs` enforces this, and `node ci/run.mjs changed` and CI run it.

## Proving a change

Before you hand over a change a person sees, the API answers or the runner does, prove it with the [verify-legan](.agents/skills/verify-legan/SKILL.md) skill. It starts a local Legan with `node ci/verify.mjs stack up` and drives its real screens. Show a plan, a choice or a finished result with the [show-legan](.agents/skills/show-legan/SKILL.md) skill. [COMMANDS.md](COMMANDS.md) lists every command.

## Landing a change

Many agents work on Legan at once. Every change lands through a pull request, and the `ci` check decides when it merges.

1. One task is one branch and one PR. Branch from the newest `origin/main`.
2. Before you push, run `node ci/run.mjs changed` from the repository root. It runs the fast local preflight (around 10s: comments, static checks, contract and unit tests, and server typecheck, lint and boundaries) and lists the heavy browser, Storybook, Postgres and Docker lanes that CI will run on push. Use `node ci/run.mjs changed --full` only when you specifically need to run heavy browser lanes locally.
3. Push the branch with `git push -u origin HEAD`, then open the PR with `gh pr create --base main --title "<type(scope): subject>" --body-file <file>`. The allowed types and scopes are in `ci/title.mjs`. Fill the body from `.github/pull_request_template.md`, and write `Fixes LEG-<n>` when the work has a Linear issue.
4. Turn on auto-merge with `gh pr merge --auto --squash`. GitHub merges the PR when `ci` is green. Your work is done when the PR is merged, not when it is pushed.
5. When `ci` is red, read the failure with `gh pr checks` and `gh run view <run-id> --log-failed`, then fix it and push. Tests never retry. Rerun a failed job at most once, and only when its log shows a failure outside your change.
6. Rebase only when GitHub reports a conflict, not because `main` moved. Then run `git rebase origin/main`, resolve the conflict, rerun the `node ci/run.mjs changed` preflight (or `node ci/run.mjs changed --full` if you need heavy browser checks locally) and push with `git push --force-with-lease`.
7. Never push to `main`. Every push to `main` runs all lanes, and a red run opens a "main is red" issue. Fixing or reverting that comes before any other work.

Deployment stays manual. Run `npm run deploy` in `app/` from a clean checkout of a green `main` to publish Storybook to https://design.legan.app. Run `npm ci --prefix app && npm ci --prefix site && npm --prefix site run deploy` from the repository root the same way to publish the landing page, sign-in and the app at https://legan.app/<workspace>. The backend deploys to Railway with the commands in [docs/LEGAN-DEPLOY.md](docs/LEGAN-DEPLOY.md), and only the lead runs them. The demo app and offline HTML exports stay local.

## Checks

These rules fail CI instead of relying on memory. `node ci/run.mjs changed` runs all of them except the title check, and each failure says what to do.

| Rule | Check |
| --- | --- |
| No comments in any file | `node ci/comments.mjs` |
| A migration that has merged is never edited, renamed or deleted. A new one sorts after every merged one in its folder | `ci/checks/migrations.mjs`, diffed against the merge base with `origin/main` |
| A new migration that drops or renames a table or column needs the line `Destructive-migration: <path of the file>` in a commit message on the branch, and the reason in the PR body | `ci/checks/destructive.mjs` |
| Every variable `server/src/platform/config.ts` reads is in `.railway/railway.ts` and in the variable table of `docs/LEGAN-DEPLOY.md`, and neither names one it does not read | `ci/checks/config.mjs` |
| Every `node ci/...` command a Markdown file quotes in code names an entry point, mode or command, and flags that exist | `ci/checks/commands.mjs` |
| A PR title is `type(scope): subject`, with the types and scopes listed in `ci/title.mjs` | `node ci/title.mjs "<title>"`, run by the `title` job on every PR |

`node ci/checks.mjs` runs the four `ci/checks/` files, in the `comments` job and lane. A new check is a file there that exports `summary`, `fix` and `check({ root, base })`, with its tests next to it.

[LeganDsCli](cli/README.md) is a standalone development tool. Keep it out of the app build and deployment. ts-packwerk enforces pack boundaries; read Packs in the [app guide](app/AGENTS.md).
