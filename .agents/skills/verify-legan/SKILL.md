---
name: verify-legan
description: "Prove a Legan change works by driving the real app the way a person does: a local stack with the real server, the built app behind the site Worker, the real runner, and stand-ins for mail, Telegram and the agent. Use for any change a person sees, the API answers or the runner does, before you hand it over, and when the lead asks for a live check on legan.app."
---

# Verify Legan

Name what would prove your change wrong, drive that on a running Legan, and keep the pictures. Every drive ends in passed or failed, with a folder that shows it.

Run every command from the repository root.

```sh
V=.agents/skills/verify-legan/bin/verify-legan.mjs
```

## Launch

```sh
node ci/verify.mjs stack up
```

It builds `site/` and the app from this checkout, starts Postgres in an empty folder, runs the migrations, starts the server, the Telegram and mail stand-ins, and serves the app through the real site Worker. It prints `run v-xxxxxx is ready at http://localhost:<port>` once a person could sign in, in about 12 seconds. Each run takes its own ports and folders, so two runs live side by side. `--port <n>` fixes the site port. `--no-build` reuses the last `site/dist`. Stack up again after you change code: a run serves the build it started with.

The runner's agent is a stand-in (`ci/acceptance/agent.mjs`). It answers only prompts that carry a marker: `[stand-in:report]` writes `report.md`, `[stand-in:deck]` writes a two-slide deck, `[stand-in:ask]` asks a question, `[stand-in:wait]` runs until stopped. A prompt with no marker fails the run on purpose. `--claude <path>` gives the runner a real Claude Code instead, which costs money and minutes.

Install first when `doctor` says so: `npm ci --prefix app && npm ci --prefix server`.

## Doctor

```sh
node ci/verify.mjs doctor <run> && node $V drive <run> ...
```

It checks Node, the pinned Chrome, the installed packages, that the run's process is ours and alive, `/api/health`, that the Worker serves `/login` and passes `/api`, the stand-ins, and that the saved session still signs in. Exit 1 means do not drive. Run it before the first drive and again after any failed drive. A `note built from …` line means the run serves an older commit than HEAD.

## Drive

Read [features/README.md](features/README.md) first. Each feature file holds the steps that drove it.

```sh
node $V drive <run> "sign-in" "go /workbench" "click button More destinations" "click menuitem ~Add computer" "connect-computer" "see Claude Code is ready" "shot connected of dialog Add computer"
```

A step is a few words. `node $V --help` lists them all. The ones you use most:

- `sign-in` goes through `/login` like a person: email, the six-digit code from the captured mail, then "Create workspace". The session is saved for the run, so the next drive starts signed in. `--fresh` drops it.
- `go /workbench` opens a route inside the workspace. `open /login` opens a path on the site.
- `click <role> <name>` and `fill <role> <name> = <text>` find a control by ARIA role and accessible name, the way a screen reader does. A name matches in full. `~name` matches part of it, for names that carry a size or an ellipsis: `click button ~sales-q1.csv,`.
- `see <text>`, `find <role> <name>` and `url <text>` wait up to 8 seconds (`--timeout <ms>`). Never add a fixed wait to make a step pass.
- `shot <name>` saves a picture and an ARIA snapshot. `shot <name> of dialog Add computer` crops to that control, and `of heading Computers and button Actions for Verify computer` crops around both. Pictures are 2x. `mark <role> <name> = <note>` puts a numbered callout on a control for the next shot.
- `upload <file>`, `downloads` then `see-download docx`, `connect-computer`, `email <subject> = <text>`, `telegram-start <link name>`, `telegram <text>` reach the runner and the channel stand-ins.

A failed step prints what it looked for, the closest controls on screen, and a picture, then exits 1. Read the picture before you change the step.

When steps cannot say it, write a file that exports `default async function (kit)` and run `node $V journey <run> <file>`. The kit has `step(text)` for any step above, `page` (the raw Chrome driver from `ci/verify/core/browser.mjs`), `api(method, path, body)` as the signed-in person, `records(collection)`, `shot(name)` and `note(line)`.

## Evidence

Each run keeps `~/tmp/legan-verify/<run>/`. Each drive adds a numbered folder with its pictures, `.aria.txt` snapshots, `.notes.md` for marked shots, downloads, and `steps.json` with every step's address, API calls with status, console errors and failed requests. `proof.md` lists each drive with its result. Quote the run id, the drive folder and what each picture shows in your PR.

- Drive the person's path: the composer, the menu, the dialog. A call to an internal route proves the route, not the feature.
- Capture the action and the result, with one `shot` before and one after.
- Prove each change of data through a second view. `node $V records <run> <collection> [field,...]` prints ids and chosen fields from the server copy, such as `records <run> agentRuns` or `records <run> computers name,status`. `node $V mail <run>` and `node $V telegram <run>` show what left through the stand-ins. A screen that looks right while the server disagrees is a failure.
- Claim nothing a stand-in fakes. Mail is written to a file, Telegram's API is a local server, inbound email is signed here as the Worker would sign it, and the agent is the stand-in unless you passed `--claude`. `connect-computer` pairs the repo's runner with the code the dialog shows; only `node ci/verify.mjs runner up <run> --install` runs the real installer (`curl … | bash`).

## Cleanup

```sh
node ci/verify.mjs stack down <run>
```

It stops what that run started, removes its scratch folder, and keeps the evidence folder. Run it after every run, passed or failed, including a failed stack up. `node ci/verify.mjs stack list` shows this checkout's runs. Stop only runs you started. Other agents' stacks share the machine.

## On the live site

Only the lead drives legan.app, with a session cookie file the lead passes by path:

```sh
node $V drive --site https://legan.app --cookie-file <path> --slug <workspace> "go /workbench" "shot workbench"
```

The same steps work there, except `sign-in`, `connect-computer`, `email`, `telegram*` and `{bot-token}`, which need the local stand-ins. Evidence goes to `~/tmp/legan-verify/live-<date>/`. The cookie is never printed and never saved in the evidence. An agent that needs a live check asks the lead and names the steps.

## Keep the map honest

When a step stops matching the app, fix the feature file in the same PR as the change that moved it. `/maintain-verification-skill` audits the whole map.
