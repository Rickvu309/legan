# Connect a computer

A person opens "Add computer", copies the one-time command, runs it on their computer, and the dialog says the computer is connected and which agents are ready. The computer then shows "Online" under Settings, Computers, and the composer can send work to it.

## Sub-features

- `computer-command` shows a one-time command for macOS or Linux and for Windows.
- `computer-connected` turns the dialog into a status with one line per agent.
- `computer-list` lists computers with Online or Last seen, under Settings.

## How to get to it (user POV)

- On `/workbench`, the composer's "More destinations" menu, then "Add computer…".
- The toast "Connect a computer so Legan can do this work." when work is sent with no computer, then its action.
- Settings, Computers (`/settings/agents/computer`), button "Add computer".

## Driving it with verify-legan

Preconditions: a signed-in run with no computer yet.

- **Open the dialog.** `node $V drive <run> "go /workbench" "click button More destinations" "click menuitem ~Add computer" "find dialog Add computer"`. `steps.json` shows `POST /api/machines/pairing 200`.
- **Pair the runner.** Continue the same drive with `"connect-computer" "see Claude Code is ready" "mark button Done = Connected and the agent is ready" "shot connected of dialog Add computer" "click button Done"`. `connect-computer` reads `LEGAN_CODE` from the command in the dialog and runs `runner/cli.mjs pair` and `start` in the run's own `LEGAN_HOME`.
- **Second view.** `node $V records <run> computers name,status` shows `Verify computer` with status `online`. `node $V drive <run> "go /settings/agents/computer" "see Verify computer" "see Online" "shot computers"`.
- **Other system.** `"click radio Windows" "see irm"` shows the PowerShell command.

## Gotchas

- The dialog first says "Claude Code is not installed" for a moment. Pairing finishes before the runner reports its agents. Wait for "Claude Code is ready" before the picture.
- The step does not run the real installer. The installer writes a `systemd --user` or launchd service, so it stays with `runner/install/check.mjs` and the install lane.
- A command works once and expires in 10 minutes. Open the dialog again for a second computer.
- `stop-computer` stops the runner, and the computer goes Offline after the server's heartbeat timeout.
