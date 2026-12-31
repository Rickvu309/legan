# Start work from the composer and follow a run

A person types a request in the composer on `/work` and presses Enter. Legan opens `/work/<session>`, shows the activity while the agent works on the connected computer, and then the answer, the files it made, or its question.

## Sub-features

- `work-start` sends a request and opens the session.
- `work-follow` shows "Starting…", then the latest step or "Working…", then "Worked for <time>" and the answer.
- `work-files` lists files the run made; a `report.md` becomes a document.
- `work-question` shows "Legan needs your input" when the agent asks, and the reply box answers it.
- `work-stop` stops a running request with "Stop responding".

## How to get to it (user POV)

- `/work` opens a welcome screen with a composer, textbox "Message Legan".
- `/work?home=work` opens the composer with the rail, the "Code" radio and the "New chat" button. Drive this one; every journey does.

## Driving it with verify-legan

Preconditions: a signed-in run with a connected computer ([connect-computer.md](./connect-computer.md)).

- **Start and follow.** `"go /work?home=work" "click textbox Message Legan" "type [stand-in:report] Write a short report on weekly stock counts" "press Enter" "url /work/" "wait run settled done" "see Wrote report.md" "see Worked for" "shot run-done"`. `steps.json` shows `POST /api/runs 200`, and the picture shows the request, "Worked for <time>", the answer and the Document pane.
- **Second view.** `node ci/verify.mjs records <run> agentRuns` shows the run with state `done`. `node ci/verify.mjs records <run> documents title` shows the report as a document titled `Summary`.
- **Question.** Send `[stand-in:ask] Write the report` instead, then `"see Legan needs your input" "click textbox Reply" "type [stand-in:report] Focus on March" "press Enter" "wait run settled done" "see Wrote report.md"`.
- **Stop.** Send `[stand-in:wait] Keep working`, then `"click button Stop responding" "see Stopped after"`.
- **Through the API, with its history checked.** With a runner from `node ci/verify.mjs runner up <run> --stand-in slow`, run `node ci/verify.mjs run <run> "Count the stock" --runner <id> --file result.md`. It starts the run with `POST /api/runs`, follows it, saves `history.jsonl` (event kinds, sequence numbers and times only) and `run.json` under `runs/<run-id>/` in the evidence folder, and checks that sequence numbers are contiguous and unique, the run ended `done`, `result.md` is present and the agent started once. `node ci/verify.mjs run check <history.jsonl>` checks a saved history again.
- **Server restart mid-run.** Add `--nemesis restart-server`. The server stops after the third event, stays down 3 seconds and starts again on the same database. The run still ends `done` with no gap and no duplicate.
- **Lost computer.** Add `--nemesis kill-runner`. It SIGKILLs the runner and its agent. The product rule is that a lost run never reruns by itself, so the expected state is `lost` (the default with this nemesis), and the agent started once. Takes about a minute while the lease runs out.

## Gotchas

- With no computer, the composer says "Add a computer so Legan can start.", and Enter opens the "Add computer" dialog and starts nothing.
- A prompt with no stand-in marker fails the run by design, unless the stack was started with `--claude`.
- The session title is the first words of the request, so it shows the marker too.
- With `runner up --stand-in slow` or `wait-once`, a prompt with no marker does what that stand-in does. A marker in the prompt still wins.
- `--nemesis` works on a local run only. On legan.app the lead runs `run --site <origin> --cookie-file <file>` without it.
