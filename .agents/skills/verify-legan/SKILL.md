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
node ci/dev.mjs remote drive "sign-in" "go /workbench" "drawn" "shot workbench"
node ci/dev.mjs remote journey start-work
```

Design audit pictures of a public site run on CI too, signed out and with no stack:

```sh
node ci/dev.mjs remote drive --site https://design.legan.app "open /iframe.html?id=pages--inbox&viewMode=story" "see Inbox" "shot inbox"
```

`--site` takes only `https://design.legan.app` and `https://legan.app`, and refuses steps that need an account (`sign-in`, `go`, `server`, mail, Telegram). Each page starts at an `open` step (`&globals=theme:dark` for dark), and the pages spread over runners, one per 20 by default, or `--machines <n>`. The pictures land in `.legan/remote/<run id>/`, and the command prints their count and the `gh run download` line to fetch them again.

On a PR, the `journeys` lane (Journeys below) drives the kept journeys and uploads their evidence folders, so put the steps that prove your change in a journey. Launch a local stack only to iterate on what CI already showed, or for steps CI cannot run, and say why:

```sh
LEGAN_LOCAL="<why it must run here>" node ci/verify.mjs stack up
```

Without `LEGAN_LOCAL` it exits 77 and prints how to get the check from CI. With it the stack takes one of the machine's few heavy-check slots and holds it while it runs; a full machine refuses with exit 75. A drive on the run works inside that slot. The stack stops itself after 30 minutes with no command naming the run (`LEGAN_STACK_IDLE_MINUTES`), keeping its evidence folder; `doctor`, `drive`, `journey` and the other run commands keep it alive.

It builds `site/` and the app from this checkout, starts Postgres in an empty folder, runs the migrations, starts the server, the Telegram and mail stand-ins, and serves the app through the real site Worker. It prints `run v-xxxxxx is ready at http://localhost:<port>` once a person could sign in, in about 12 seconds. Each run takes its own ports and folders, so two runs live side by side. `--port <n>` fixes the site port. `--no-build` reuses the last `site/dist`. Stack up again after you change code: a run serves the build it started with.

The runner's agent is a stand-in (`ci/acceptance/agent.mjs`). It answers only prompts that carry a marker: `[stand-in:report]` writes `report.md`, `[stand-in:deck]` writes a two-slide deck, `[stand-in:ask]` asks a question, `[stand-in:wait]` runs until stopped. A prompt with no marker fails the run on purpose. `--claude <path>` gives the runner a real Claude Code instead, which costs money and minutes.

Install first when `doctor` says so: `npm ci --prefix app && npm ci --prefix server`.

## Doctor

```sh
node ci/verify.mjs doctor <run> && node ci/verify.mjs drive <run> ...
```

It checks Node, the pinned Chrome, the installed packages, that the run's process is ours and alive, `/api/health`, that the Worker serves `/login` and passes `/api`, the stand-ins, and that the saved session still signs in. Exit 1 means do not drive. Run it before the first drive and again after any failed drive. A `note built from …` line means the run serves an older commit than HEAD.

## Drive

Read [features/README.md](features/README.md) first. Each feature file holds the steps that drove it.

```sh
node ci/verify.mjs drive <run> "sign-in" "go /workbench" "click button More destinations" "click menuitem ~Add computer" "connect-computer" "see Claude Code is ready" "shot connected of dialog Add computer"
```

A step is a few words. `node ci/verify.mjs drive --help` lists them all. All steps are read before the browser starts, so a misspelled step fails at once with exit 2. The ones you use most:

- `sign-in` goes through `/login` like a person: email, the six-digit code from the captured mail, then "Create workspace". The session is saved for the run, so the next drive starts signed in. `--fresh` drops it.
- `go /workbench` opens a route inside the workspace. `open /login` opens a path on the site.
- `click <role> <name>` and `fill <role> <name> = <text>` find a control by ARIA role and accessible name, the way a screen reader does. A name matches in full. `~name` matches part of it, for names that carry a size or an ellipsis: `click button ~sales-q1.csv,`. `fill <role> <name> =` with nothing after `=` clears the field.
- While a modal dialog is open, `click`, `find`, `fill`, `value` and `mark` look in the topmost dialog first, and outside it only at controls nothing covers, so a step never clicks the button behind a dialog. A step that matches more than one control says so after `|` in its `ok` line, with how many and which it took. `in <role> <name>: <step>` limits a click, find, find-no, fill, value, mark, point or arrow step to one region: `in dialog Create team: click button Create team`, `in complementary Agent: fill textbox Reply = Yes`.
- `find-no <role> <name>` waits until no such control is on screen and names the one that stayed. Use it for "this button is gone" when its words stay on the page, such as a role shown as plain text: `find-no button ~change role for`.
- `see <text>`, `see-no <text>`, `find <role> <name>` and `url <text>` wait up to 8 seconds (`--timeout <ms>`). There are no time waits: `wait <ms>` and `sleep` are refused. `wait run settled` waits until a run made or changed since the drive's first page, or since the last `wait run settled`, is done, failed, stopped or waiting for an answer, and prints its id. When no step started one it fails with "no new run was started" instead of passing on an older run.
- `value <role> <name> = <text>` waits until a field holds exactly that text, and `!=` until it does not. `see` reads the page's text, which leaves out what is typed in text boxes, so a fix like "typed text survives a reload" needs `value` to fail on the base and pass on the change.
- `drawn` waits until the page's main region shows content, then fails on any uncaught error or `console.error` since the page loaded, and on the app's "Page not found" page, naming the route. Put it after every `go` whose page must draw. `go` alone passes on a wrong route.
- `server <collection> has <words>` and `server <collection> has no <words>` wait for the server copy, read from the driver with the page's own session cookie, so they keep working after `offline`. It is the second view inside the drive: `server computers has Verify computer`. The `ok` line says how many records match and one id. `server new <collection> has <words>` looks only at records made or changed since the drive's first page; use it when older records on the account could hold the same words, such as `server new agentRuns has "state":"done"`.
- `agent-started with model <model> [and file <name>]` reads how the newest agent since the drive began was started on the local stack: the `--model` it got and the files in its folder. A live drive cannot see that and says so; check `server new agentRuns has "requestedModel":"sonnet"` there.
- `clock +2d` (or `+3h`, `+30m`) moves the page's clock forward and reloads, for anything the browser decides by time, such as a snoozed Inbox row waking. The server keeps its own time, so prove server timers in server tests instead.
- `shot <name>` saves a picture and an ARIA snapshot. `shot <name> of dialog Add computer` crops to that control, and `of heading Computers and button Actions for Verify computer` crops around both. Pictures are 2x. For the next shot, `mark <role> <name> = <note>` rings a control and labels it, `point <role> <name> [= <note>]` puts a mouse pointer on it, and `arrow <role> <name> -> <role> <name> [= <note>]` joins two controls; the shot writes a `.notes.md` line for each. [annotate.md](../show-legan/annotate.md) says which to use.
- `look <role> <name>` measures a control without touching the page and prints about 20 lines: box, gaps to its neighbours and its container's edges, alignment, font, text and background colour named by design token or flagged `raw`, contrast, radius, cut or covered text, the focus ring it already has, and the difference from the measured reference values. A region, such as `look toolbar View`, also lists its children with the gaps between them. A second `look` at the same control in the same drive prints only what changed, so a look before and after `width 390` says what moved. `node ci/verify.mjs look <a.look.json> <b.look.json>` compares two saved looks.
- To judge spacing, alignment, colour or size, look first and read the numbers. Open the 1x `.look.png` only to see something, and take a `shot` when a person must see it. A look never scrolls or focuses: an off-screen control says so and gets no picture.
- A look on a live account names that account's controls and their children, which is its page text. Keep it as local evidence: never paste it into a PR body or comment, and never use its picture as a PR picture.
- `width 390` makes the window 390 pixels wide for the steps after it, keeping the height, so later shots are that wide; a second `width` changes it again. It takes 280 to 2560, such as `width 320` for the narrowest phone.
- `offline` cuts the page's network: its requests fail as on a dropped connection and `navigator.onLine` reads false. `online` gives it back. `server` and `wait run settled` still reach the server while the page is offline, and the drive ends online even when a step fails.
- `upload <file>` (or `upload <file> to <label>` for the file input with that aria-label), `downloads` then `see-download docx`, `connect-computer`, `email <subject> = <text>`, `telegram-start <link name>`, `telegram <text>` reach the runner and the channel stand-ins.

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
  "moved dialog Display options = opacity 160ms --ease-out" \
  "press Escape" "film calm of dialog Display options reduced: click button Display options" \
  "still dialog Display options"
node ci/proof.mjs .legan/remote/<run id>/remote-drive/evidence/verify-out/<run>/01-drive/01-display-options.png --pr <n>
```

`proof.mjs` prints the image line to paste into the body.

What a film cannot see:

- Motion driven by JavaScript (`requestAnimationFrame` loops, timers, smooth scrolling) is not held. The film names an element whose inline style took 4 or more values, or that scrolled 4 or more times, and `moved` fails on it as not seekable. Script motion that does neither goes unnoticed.
- Frames are sampled states in virtual time. They prove values and geometry, not smoothness or dropped frames. Never claim either from a strip.
- A film holds one step a person takes and cuts at 1000ms, and the JSON says when it cut. It cannot record a change that arrives from the server later, such as a reply, a run's status or a synced edit. Prove those with `see`, `find` or `server` and a `shot`.
- An exit ghost is a clone, so `moved` does not match it to the closed control. Each frame is seeked and drawn before the next, so the strip draws the ghost as it fades and it is gone only at its end. A close by key has no ghost at all, because the app skips exit motion for keyboard closes; film a `click` to see one.
- An animation that script starts after the step returns, such as one started from a `finished` handler, is not in the film and stays frozen at its first frame in every frame. Start every visual change at the step itself.
- Reduced motion is on in the drive browser. The film turns it off and finishes every finite animation that switch starts, such as an entrance already on the page, so `before` shows the page as a `shot` does. Loops such as a spinner keep running.

## Journeys

The steps worth keeping are files in `ci/verify/journeys/`, one step per line: `sign-in`, `pages-draw`, `connect-computer`, `start-work`, `documents` and `hidden-pages`. Each starts with `sign-in`, so it runs alone and on a fresh account. `pages-draw` opens every signed-in page and runs `drawn` on each.

The `journeys` lane (`node ci/run.mjs journeys`, which runs `node ci/journeys.mjs`) starts one stack, runs the journeys in `LANE` in `ci/journeys.mjs` and stops the stack. CI runs it for every change under `app/`, `site/`, `server/` or `runner/`. A journey that is not in `LANE` must be the start of one that is; `ci/journeys.test.mjs` checks that. When you add a page, add a `go` and a `drawn` for it to `pages-draw.steps`.

```sh
node ci/verify.mjs journey <run> start-work
```

`journey <run> <name>` is `drive <run> --steps ci/verify/journeys/<name>.steps` and takes every drive option. Add a journey when you prove a feature that will be proved again, and fix it in the same PR as the change that moves it.

When steps cannot say it, write a file that exports `default async function (kit)` and run `node ci/verify.mjs journey <run> <file.mjs>`. The kit has `step(text)` for any step above, `page` (the raw Chrome driver from `ci/verify/core/browser.mjs`), `api(method, path, body)` as the signed-in person, `records(collection)`, `shot(name)` and `note(line)`.

## Before and after

For a fix, prove the steps fail on the base and pass on the change:

```sh
node ci/verify.mjs journey <run> hidden-pages --base 8d8b936^
node ci/verify.mjs drive <run> --base "sign-in" "go /settings/billing" "url /issues"
```

`--base [<ref>]` (origin/main when no commit follows) starts a stack from that commit with `stack up --ref`, runs the same steps there and on `<run>`, both signed out, and stops the base stack. It prints one row per step, `pass`, `fail` or `not run` on each side, and says `fixed` when a step fails on the base and passes on the change. That row is the proof of the fix. Drives never retry, and a story or test that passes only when the `ci` workflow runs it once more is shaky, never proof. `no difference` means the steps prove nothing about the change. A first base build takes a few minutes, longer when the base's `package-lock.json` differs and needs `npm ci`. To drive one base many times, start it yourself with `node ci/verify.mjs stack up --ref <commit>` and pass `--base-run <run>`.

## Evidence

Each run keeps `~/tmp/legan-verify/<run>/`, and each drive adds one evidence folder, `NN-drive/`, in the format of [ci/verify/EVIDENCE.md](../../../ci/verify/EVIDENCE.md). It holds `proof.md` (the verdict first, the steps, the pictures, where it ran), `meta.json` (commit, account alias, stand-ins, what the site served before and after), a CTRF `report.json`, `network.jsonl`, `steps.json`, and the pictures with their `.aria.txt` snapshots and `.notes.md` for marked shots. A `--base` drive adds `before/` in the same layout and `compare.json`, and its `proof.md` opens with the compare verdict and a Before | After table. `run` writes the same files under `runs/<id>/`. Downloads stay in the run's scratch folder, never in the evidence. The run's own `proof.md` lists each drive with its result. A drive with a failed step on a local stack also keeps `stack-run.json`, the newest run's state and its `createdAt`, `claimedAt` and `endedAt`, and the tails of the stack's logs: `stack-server.txt` (the last 400 lines, one JSON line per request with its time and `ms`), `stack-runner.txt` (the runner's state changes, such as `claimed → preparing`) and `stack-agents.txt` (when each stand-in agent started). Tokens, cookies, codes and outside addresses are stripped before they are written, and a line that still holds one is withheld whole.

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
node ci/verify.mjs drive --site https://legan.app --cookie-file <path> --slug <workspace> "go /workbench" "shot workbench"
```

The same steps work there, except `sign-in`, `connect-computer`, `email`, `telegram*` and `{bot-token}`, which need the local stand-ins. Evidence goes to `~/tmp/legan-verify/live-<date>/`. The cookie is never printed and never saved in the evidence. An agent that needs a live check asks the lead and names the steps.

## Keep the map honest

When a step stops matching the app, fix the feature file in the same PR as the change that moved it. `/maintain-verification-skill` audits the whole map.
