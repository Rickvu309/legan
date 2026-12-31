---
name: verify-legan
description: "Prove a Legan change works by driving the real app the way a person does: a local stack with the real server, the built app behind the site Worker, the real runner, and stand-ins for mail, Telegram and the agent. Use for any change a person sees, the API answers or the runner does, before you hand it over, and when the lead asks for a live check on legan.app."
---

# Verify Legan

Name what would prove your change wrong, drive that on a running Legan, and keep the pictures. Every drive ends in passed or failed, with a folder that shows it.

Run every command from the repository root. Every tool is a command of `node ci/verify.mjs`; `node ci/verify.mjs <command> --help` prints its usage.

## Launch

Prove it on CI first, before a PR exists. These build this commit on a GitHub runner, run `stack up`, drive, check the evidence with `evidence --check`, and download it into `.legan/remote/<run id>/`, with no load on this machine. The steps reach `drive` unchanged:

```sh
node ci/dev.mjs remote drive "sign-in" "go /work" "drawn" "shot work"
node ci/dev.mjs remote journey start-work
```

A remote drive takes 1 to 80 steps. Two on one branch cancel each other, because they share a scratch ref: put long proof in one drive, or run the parts from worktrees on branches of their own.

Design audit pictures of a public site run on CI too, signed out and with no stack:

```sh
node ci/dev.mjs remote drive --site https://design.legan.app "open /iframe.html?id=pages--inbox&viewMode=story" "see Inbox" "shot inbox"
```

`--site` takes only the public addresses that `node ci/dev.mjs remote --help` lists, and refuses steps that need an account (`sign-in`, `go`, `server`, mail, Telegram). Each page starts at an `open` step (`&globals=theme:dark` for dark), and the pages spread over runners, one per 20 by default, or `--machines <n>`. The pictures land in `.legan/remote/<run id>/`, and the command prints their count and the `gh run download` line to fetch them again.

On a PR, the `journeys` lane (Journeys below) drives the kept journeys and uploads their evidence folders, so put the steps that prove your change in a journey. Launch a local stack only to iterate on what CI already showed, or for steps CI cannot run, and say why:

```sh
LEGAN_LOCAL="<why it must run here>" node ci/verify.mjs stack up
```

Without `LEGAN_LOCAL` it exits 77 and prints how to get the check from CI. With it the stack takes one of the machine's few heavy-check slots and holds it while it runs; a full machine refuses with exit 75. A drive, journey or look on the run needs `LEGAN_LOCAL` too, and works inside the slot of the stack. `doctor`, `session`, `runner`, `run`, `records`, `mail` and `telegram` do not need it. The stack stops itself after 30 minutes with no command naming the run (`LEGAN_STACK_IDLE_MINUTES`), keeping its evidence folder; `doctor`, `drive`, `journey` and the other run commands keep it alive.

It builds `site/` and the app from this checkout, starts Postgres in an empty folder, runs the migrations, starts the server, the Telegram and mail stand-ins, and serves the app through the real site Worker. It prints `run v-xxxxxx is ready at http://localhost:<port>` once a person could sign in, in about 10 seconds after the build. Each run takes its own ports and folders, so two runs live side by side. `--port <n>` fixes the site port. `--no-build` reuses the last `site/dist`. Stack up again after you change code: a run serves the build it started with.

The runner's agent is a stand-in (`ci/acceptance/agent.mjs`). It answers only prompts that carry a marker: `[stand-in:report]` writes `report.md`, `[stand-in:deck]` writes a two-slide deck, `[stand-in:ask]` asks a question, `[stand-in:wait]` runs until stopped, `[stand-in:until-told]` runs until the step `agent-finish`. A prompt with no marker fails the run on purpose. `--claude <path>` gives the runner a real Claude Code instead, which costs money and minutes.

Some features are off on a plain stack. `stack up --on bot,hub,subagents`, `--invitations` and `--two-addresses` turn them on, and `node ci/verify.mjs stack --help` says what each does. `remote drive`, `remote journey` and `drive --base` start the right stack by themselves when a step such as `invitations-open`, `subagents-on` or `move` needs it.

Install first, in all three packages the stack builds from:

```sh
for p in app site server; do bun install --frozen-lockfile --cwd $p; done
```

`doctor` checks only that `app/node_modules` and `server/node_modules` exist, so it passes on an old install and on a missing `site/node_modules`. `site build failed` from `stack up` means one of those: install again, then `stack down` the failed run.

## Doctor

```sh
node ci/verify.mjs doctor <run> && LEGAN_LOCAL="<why it must run here>" node ci/verify.mjs drive <run> ...
```

It checks Node, the pinned Chrome, the installed packages, that the run's process is ours and alive, `/api/health`, that the Worker serves `/login` and passes `/api`, the stand-ins, and that the saved session still signs in. Exit 1 means do not drive. Run it before the first drive and again after any failed drive. A `note built from …` line means the run serves an older commit than HEAD.

## Drive

Read [features/README.md](features/README.md) first. Each feature file holds the steps that drove it.

```sh
node ci/dev.mjs remote drive "sign-in" "go /work?home=work" "click button Add computer" "connect-computer" "in dialog Add computer: find listitem Claude Code: Ready" "shot connected of dialog Add computer"
```

A step is a few words, and `node ci/verify.mjs drive --help` lists every one with what it waits for. The same steps work in `remote drive` and in a local `drive <run>`. All steps are read before the browser starts, so a misspelled step fails at once with exit 2. What the help does not say:

- `sign-in` goes through `/login` like a person and saves the session for the run, so the next drive starts signed in. `--fresh` drops it.
- Put `drawn` after every `go` whose page must draw. `go` alone passes on a wrong route.
- `see` reads the page's text, which leaves out what is typed in text boxes, so a fix like "typed text survives a reload" needs `value` to fail on the base and pass on the change. Use `find-no` for "this button is gone" when its words stay on the page.
- `server …` steps are the second view inside the drive: they read the server copy with the page's own session. Use `server new …` when older records on the account could hold the same words.
- `clock` moves only the page's clock, for anything the browser decides by time. Prove server timers in server tests.
- To judge spacing, alignment, colour or size, `look` first and read the numbers. Take a `shot` when a person must see it. A look never scrolls or focuses: an off-screen control says so and gets no picture.
- A look on a live account names that account's controls, which is its page text. Keep it as local evidence: never paste it into a PR body or comment, and never use its picture as a PR picture.
- `mark`, `point` and `arrow` annotate the next shot. [annotate.md](../show-legan/annotate.md) says which to use.

A failed step prints what it looked for, the closest controls on screen, and a picture, then exits 1. Read the picture before you change the step.

## Motion

A still cannot show motion. Film it when your change adds, removes or retimes a transition or animation, or must keep something from moving.

```
film <name> [of <role> <name> [and <role> <name>]] [reduced]: <step>
moved <role> <name> = <property> [<duration> [<easing>]]
still <role> <name>
steady <role> <name>
```

- `film` runs one `click`, `press`, `fill`, `type`, `go`, `open`, `reload` or `in … :` step with every animation it starts held at time 0, then seeks them to 8 points from 0 to the end of the longest one. It writes `NN-name.png`, a strip of frames labelled `before`, `0ms` … `after`, and `NN-name.json` with each animated element's properties, duration, delay, easing, start and end boxes, and which ancestors or siblings changed layout. Reduced motion is off for the film; `reduced` films with it on. `of` crops like `shot`.
- `moved` passes when something on or inside the control animated that property with that duration and easing. A `--token` resolves from the page. `still` passes when nothing there animated or moved from script. `steady` passes when its box moved at most 1px in every frame. All three read the latest film.

The Display options popover opening, proved on CI and put on a PR:

```sh
node ci/dev.mjs remote drive "sign-in" "go /inbox" "drawn" \
  "film display-options of dialog Display options: click button Display options" \
  "moved dialog Display options = opacity --duration-base --ease-out" \
  "press Escape" "film calm of dialog Display options reduced: click button Display options" \
  "steady dialog Display options"
node ci/proof.mjs <strip.png>
```

With reduced motion the app still fades a popover in, so prove `steady` there, not `still`. The strip is `01-display-options.png` in the evidence folder under `.legan/remote/<run id>/`. `proof.mjs` publishes it and prints the image line to paste into the body.

What a film cannot see:

- Motion driven by JavaScript (`requestAnimationFrame` loops, timers, smooth scrolling) is not held. The film names an element whose inline style took 4 or more values, or that scrolled 4 or more times, and `moved` fails on it as not seekable. Script motion that does neither goes unnoticed.
- Frames are sampled states in virtual time. They prove values and geometry, not smoothness or dropped frames. Never claim either from a strip.
- A film holds one step a person takes and cuts at 1000ms, and the JSON says when it cut. It cannot record a change that arrives from the server later, such as a reply, a run's status or a synced edit. Prove those with `see`, `find` or `server` and a `shot`.
- An exit ghost is a clone, so `moved` does not match it to the closed control. Each frame is seeked and drawn before the next, so the strip draws the ghost as it fades and it is gone only at its end. A close by key has no ghost at all, because the app skips exit motion for keyboard closes; film a `click` to see one.
- An animation that script starts after the step returns, such as one started from a `finished` handler, is not in the film and stays frozen at its first frame in every frame. Start every visual change at the step itself.
- Reduced motion is on in the drive browser. The film turns it off and finishes every finite animation that switch starts, such as an entrance already on the page, so `before` shows the page as a `shot` does. Loops such as a spinner keep running.

## Journeys

The steps worth keeping are files in `ci/verify/journeys/`, one step per line. `node ci/verify.mjs journey --help` lists them, and [features/README.md](features/README.md) says which feature each proves. Each starts with `sign-in`, so it runs alone and on a fresh account. `pages-draw` opens every signed-in page and runs `drawn` on each.

CI runs the journeys in `GROUPS` in `ci/journeys-lane.mjs`, one `journeys (group-N)` job per group, for changes that reach them. A journey that is not in a group must be the start of one that is; `ci/journeys.test.mjs` checks that. When you add a page, add a `go` and a `drawn` for it to `pages-draw.steps`.

```sh
node ci/verify.mjs journey <run> start-work
```

`journey <run> <name>` is `drive <run> --steps ci/verify/journeys/<name>.steps` and takes every drive option. Add a journey when you prove a feature that will be proved again, and fix it in the same PR as the change that moves it.

When steps cannot say it, write a file that exports `default async function (kit)` and run `node ci/verify.mjs journey <run> <file.mjs>`. The kit has `step(text)` for any step above, `page` (the raw Chrome driver from `ci/verify/core/browser.mjs`), `api(method, path, body)` as the signed-in person, `records(collection)`, `shot(name)` and `note(line)`.

## Before and after

For a fix, prove the steps fail on the base and pass on the change:

```sh
node ci/verify.mjs journey <run> hidden-pages --base 8d8b936^
node ci/verify.mjs drive <run> --base "sign-in" "go /settings/billing" "url /workspace"
```

`--base [<ref>]` (origin/main when no commit follows) starts a stack from that commit with `stack up --ref`, runs the same steps there and on `<run>`, both signed out, and stops the base stack. It prints one row per step, `pass`, `fail` or `not run` on each side, and says `fixed` when a step fails on the base and passes on the change. That row is the proof of the fix. Drives never retry, and a story or test that passes only when the `ci` workflow runs it once more is shaky, never proof. `no difference` means the steps prove nothing about the change. A first base build takes a few minutes, longer when the base's `bun.lock` differs and needs `bun install`. To drive one base many times, start it yourself with `node ci/verify.mjs stack up --ref <commit>` and pass `--base-run <run>`.

## Evidence

Each run keeps `~/tmp/legan-verify/<run>/`, and each drive adds one evidence folder, `NN-drive/`. It holds `proof.md` (the verdict first, the steps, the pictures, where it ran), `meta.json` (commit, account alias, stand-ins, what the site served before and after), a CTRF `report.json`, `network.jsonl`, `steps.json`, and the pictures with their `.aria.txt` snapshots and `.notes.md` for marked shots. A `--base` drive adds `before/` in the same layout and `compare.json`, and its `proof.md` opens with the compare verdict and a Before | After table. `run` writes the same files under `runs/<id>/`. Downloads stay in the run's scratch folder, never in the evidence. The run's own `proof.md` lists each drive with its result. A drive with a failed step on a local stack also keeps `stack-run.json`, the newest run's state and its `createdAt`, `claimedAt` and `endedAt`, and the tails of the stack's logs: `stack-server.txt` (the last 400 lines, one JSON line per request with its time and `ms`), `stack-runner.txt` (the runner's state changes, such as `claimed → preparing`) and `stack-agents.txt` (when each stand-in agent started). Tokens, cookies, codes and outside addresses are stripped before they are written, and a line that still holds one is withheld whole.

Put a folder on the PR with two commands:

```sh
node ci/verify.mjs evidence <run>/<NN-drive> --check
node ci/verify.mjs evidence <run>/<NN-drive> --pr <n>
```

`--check` exits 1 and names the file and line when a step has no result, the folder does not say where it ran, or a file holds a cookie, a code, a token or a real address. `--pr` posts nothing until the check passes. It posts one comment, edits that comment on the next post, prints its URL and prints a **Proof:** line for the body.

- Drive the person's path: the composer, the menu, the dialog. A call to an internal route proves the route, not the feature.
- Capture the action and the result, with one `shot` before and one after.
- Prove each change of data through a second view. A `server` step does it inside the drive. `node ci/verify.mjs records <run> <collection> [field,...]` prints ids and chosen fields from the server copy, such as `records <run> agentRuns` or `records <run> computers name,status`. `node ci/verify.mjs mail <run>` and `node ci/verify.mjs telegram <run>` show what left through the stand-ins. A screen that looks right while the server disagrees is a failure.
- Claim nothing a stand-in fakes. Mail is written to a file, Telegram's API is a local server, inbound email is signed here as the Worker would sign it, and the agent is the stand-in unless you passed `--claude`. A live drive cannot see the runner, so its evidence says "agent unknown" unless a typed prompt carried a `[stand-in:…]` tag. `connect-computer` pairs the repo's runner with the code the dialog shows; only `node ci/verify.mjs runner up <run> --install` runs the real installer (`curl … | bash`).

## Cleanup

```sh
node ci/verify.mjs stack down <run>
```

It stops what that run started, removes its scratch folder, and keeps the evidence folder. Run it after every run, passed or failed, including a failed stack up. Do not leave a run up for later: an idle run stops itself after 30 minutes anyway. `node ci/verify.mjs stack list` shows this checkout's runs. Stop only runs you started. Other agents' stacks share the machine.

## On the live site

Only the lead drives legan.app, with a session cookie file the lead passes by path:

```sh
node ci/verify.mjs drive --site https://legan.app --cookie-file <path> --slug <workspace> "go /work" "shot work"
```

The same steps work there, except `sign-in <email>`, `email`, `email-reply`, `mail-sent`, `telegram*` and `{bot-token}`, which need the local stand-ins. `connect-computer` pairs a throwaway runner there, which `node ci/verify.mjs runner down <id> --cookie-file <path>` removes. Evidence goes to `~/tmp/legan-verify/live-<date>/`. The cookie is never printed and never saved in the evidence. An agent that needs a live check asks the lead and names the steps.

## Keep the map honest

When a step stops matching the app, fix the feature file in the same PR as the change that moved it. `/maintain-verification-skill` audits the whole map.
