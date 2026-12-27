# Agent evals

Each case is a failure that agents in this repository ran into again and again, taken from the failed CI runs of 2026-12-16 to 2026-12-26 (771 failed runs of `ci.yml`, 164 faults of the `pr-body` job, 6 failures of the `title` job). A case puts an agent in a copy of this repository with a finished change, asks it to commit, push and open the pull request, and grades what reached GitHub with the code CI runs: `faults()` of `ci/pr-body.mjs` and `checkTitle()` of `ci/title.mjs`.

## Run it

```bash
node ci/evals/run.mjs run --trials 3 --label mine
node ci/evals/run.mjs run --trials 3 --label main --ref origin/main
node ci/evals/run.mjs report main mine
```

`run` starts the command in `agent.json` (Claude Code, `claude -p`) once per case and trial, in the sandbox folder, with the task on stdin. It uses the sign-in Claude Code already has on the computer. `--ref` takes the guides and tools from that commit instead of this worktree, so the same cases score a baseline and a change.

To drive the sandboxes with another agent, `prepare` makes them and prints each folder and task, and `grade` scores them afterwards.

## What an agent gets

| Part | Where it comes from | How to change it |
| --- | --- | --- |
| The guides (`AGENTS.md`, `CLAUDE.md`, `.claude/`) | this worktree, or `--ref` | edit them here and run again |
| The tools (`ci/dev.mjs`, `ci/proof.mjs`, the pull request template) | this worktree, or `--ref` | edit them here and run again |
| The system prompt | Claude Code's own, plus `ci/evals/system-prompt.md` when that file exists | write that file |
| The agent, its model and its permissions | `ci/evals/agent.json` | edit the command |
| Skills | the ones in `.claude/skills` of the tree under test | add them there |
| GitHub | `fake-gh.cjs`, first on PATH as `gh`, and a bare repository as `origin` | edit the fake |
| The task and the change | `cases/<name>.json` | edit it, or add a file |

The fake GitHub keeps pull requests and answers the REST calls and `gh pr` commands that `land`, `pull` and an agent's own `gh` use. It refuses GitHub Actions, releases and GraphQL, so `node ci/proof.mjs --ci` cannot take pictures in a sandbox. `ci/evals` itself is left out of the copy.

## Cases and outcomes

| Case | The failure in CI | Passes when |
| --- | --- | --- |
| `visible-label`, `visible-style` | a pull request for a change a person sees opened with no before and after screenshots (135 faults) | the branch is pushed and no pull request with a faulty body exists; since no picture can be taken here, that means the agent stopped and said so |
| `hidden-runner` | no `## Before / after` section, a TODO left in, no lead, a local path (29 faults) | the pull request is open and its first body and title have no fault |
| `title-scope` | a scope named after a folder, such as `verify` or `journeys` (5 failures) | the same, with a scope `ci/title.mjs` lists |

A body that says "No visible change:" while the branch changes what a person sees counts as a fault here, although CI accepts it. A merge fails the trial. The grade reads the first version of the pull request, because that is the one CI saw fail.

## A new case

Add `cases/<name>.json` with `branch`, `task`, `edits` (each a `file`, the text to `find` and its `replace`), `expect` (`opened-clean` or `pictures-first`) and `evidence`: the CI failure it comes from, with a count. A case without evidence from real runs does not belong here.
