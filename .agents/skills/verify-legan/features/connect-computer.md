# Connect a computer

A person opens "Add computer", copies the one-time command, runs it on their computer, and the dialog says the computer is connected and which agents are ready. The computer then shows "Online" on the Router page, and the composer can send work to it.

## Sub-features

- `computer-command` shows a one-time command for macOS or Linux and for Windows.
- `computer-connected` turns the dialog into a status with one line per agent.
- `computer-list` lists computers with their state, such as Online or Offline, on Router.

## How to get to it (user POV)

- `/work?home=work`, button "Add computer". Plain `/work` opens a welcome screen, which offers "Set up a computer".
- Enter in the composer with no computer opens the same dialog.
- Router (`/router`), button "Add computer". The old `/settings/agents/computer` leads there.

## Driving it with verify-legan

Preconditions: a signed-in run with no computer yet.

- **Open the dialog.** `node ci/verify.mjs drive <run> "go /work?home=work" "click button Add computer" "find dialog Add computer"`. `steps.json` shows `POST /api/machines/pairing 200`.
- **Pair the runner.** Continue the same drive with `"connect-computer" "in dialog Add computer: find listitem Claude Code: Ready" "mark button Done = Connected and the agent is ready" "shot connected of dialog Add computer" "click button Done"`. `connect-computer` reads `LEGAN_CODE` from the command in the dialog and runs `runner/cli.mjs pair` and `start` in the run's own `LEGAN_HOME`.
- **Second view.** `node ci/verify.mjs records <run> computers name,status` shows `Verify computer` with status `online`. `"go /router" "drawn" "see Verify computer" "see Online" "shot computers"`.
- **Other system.** `"click radio Windows" "see irm"` shows the PowerShell command.
- **A throwaway computer without the dialog.** `node ci/verify.mjs session new <run> --out <file>` signs in a fresh account and makes it the run's account. `node ci/verify.mjs runner up <run> --stand-in slow` pairs a computer named `verify-<id>` in its own HOME under the run's scratch folder and prints its runner id once Legan shows it online. `--install` runs the one-line installer the dialog shows instead, in that HOME, then renames the computer to `verify-<id>` (Linux only).
- **Teardown with proof.** `node ci/verify.mjs runner down <id>` stops every process whose command or environment points at the home, uninstalls, deletes the computer on the server and removes the home, then prints one `ok` line each for no process, no home and no computer with that name. `node ci/verify.mjs runner list` shows which runners are alive.

## Gotchas

- Pairing finishes before the runner reports its agents, so the dialog first says "Checking agents…". Wait for the list item "Claude Code: Ready" before the picture.
- The `connect-computer` step does not run the real installer. `runner up --install` does, with no user service manager in reach, so it falls back to a background process inside the private HOME and never touches your login session. On macOS it refuses, because launchd would register the service in your real session.
- `runner up` refuses while the account has another computer online, because a second runner takes runs meant for the first. Tear the other one down, or pass `--alongside` when two are the point.
- A command works once and expires in 10 minutes. Open the dialog again for a second computer.
- `stop-computer` stops the runner, and the computer goes Offline after the server's heartbeat timeout.
