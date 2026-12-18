# Start work from the composer and follow a run

A person types a request in the composer on `/workbench` and presses Enter. Legan opens `/workbench/<session>`, shows the activity while the agent works on the connected computer, and then the answer, the files it made, or its question.

## Sub-features

- `work-start` sends a request and opens the session.
- `work-follow` shows "Thinking…", then "Worked for <time>" and the answer.
- `work-files` lists files the run made; a `report.md` becomes a document.
- `work-question` shows "Legan needs your input" when the agent asks, and the reply box answers it.
- `work-stop` stops a running request with "Stop responding".

## How to get to it (user POV)

- Rail link "Work", or `/workbench`; type in textbox "Ask Legan…" and press Enter, or click "Start chat".
- The "Code" radio switches the placeholder to "What should Legan work on?".
- The sidebar's "New chat" button.

## Driving it with verify-legan

Preconditions: a signed-in run with a connected computer ([connect-computer.md](./connect-computer.md)).

- **Start and follow.** `node $V drive <run> "go /workbench" "click textbox Ask Legan…" "type [stand-in:report] Write a short report on weekly stock counts" "press Enter" "url /workbench/" "see Wrote report.md" "shot run-done"`. `steps.json` shows `POST /api/runs 200`, and the picture shows the request, "Worked for 1 second" and the answer.
- **Second view.** `node $V records <run> agentRuns` shows the run with state `done`. `node $V records <run> documents title` shows the report as a document titled `Summary`.
- **Question.** Send `[stand-in:ask] Write the report` instead, then `"see Legan needs your input" "click textbox Reply" "type [stand-in:report] Focus on March" "press Enter" "see Wrote report.md"`.
- **Stop.** Send `[stand-in:wait] Keep working`, then `"click button Stop responding" "see Stopped after"`.

## Gotchas

- With no computer, Enter shows the toast "Connect a computer so Legan can do this work." and starts nothing.
- A prompt with no stand-in marker fails the run by design, unless the stack was started with `--claude`.
- The session title is the first words of the request, so it shows the marker too.
