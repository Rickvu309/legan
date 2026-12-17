# Legan runner

The program on a person's computer that runs Legan work with their own Claude Code or Codex. It calls out to the Legan backend over HTTPS and never opens a port. The protocol is "The runner protocol" in `LEGAN-BETA-ARCHITECTURE.md`.

A person connects a computer with one command copied from Legan (Settings, Computers). It carries a one-time code:

```sh
curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash
```

`install.sh` (built from `install/install.sh` by the site build) needs no Node, no `sudo` and nothing else installed. It:

1. Refuses to run as root, and on anything but macOS or a glibc Linux (2.28 or newer) on x64 or arm64.
2. Downloads Node from nodejs.org once (pinned in `install/node.json`, checked against its SHA-256, about 55 MB, only `bin/node` kept, about 120 MB on disk) into `~/.legan/runtime/`, and the runner files from `legan.app/runner/<version>/`, each checked against the SHA-256 the script carries, into `~/.legan/runner/<version>/`.
3. Links the computer with `legan pair`, which reads the code from `LEGAN_CODE`, so it never appears in a process list. A computer that was linked before sends its old key along, and the server retires that one.
4. Points `~/.legan/node` and `~/.legan/runner/current` at what it downloaded, writes `~/.legan/bin/legan`, and starts the service: a LaunchAgent `app.legan.runner` on macOS, a `systemd --user` unit `legan-runner.service` on Linux. Both start at login and start the runner again 5 to 10 seconds after it crashes or is killed. On a Linux with no working `systemd --user` (WSL without systemd, a container) it starts `legan background` instead, which restarts the runner the same way but does not survive a reboot. The installer says so and gives the line that starts it again.
5. Prints whether the runner is running, where its log is, and last what `legan status` says: connected as which name, and for Claude Code and Codex whether each is ready, missing or signed out, with the one line that fixes it.

The whole script is one function called on its last line, so a download cut off halfway runs nothing. It stops on any error with a sentence saying where. Running it again without a code updates the runner and keeps the link; with a fresh code it links again; with a used or expired one it says to copy a fresh command and leaves the existing link running.

```sh
~/.legan/bin/legan status      # connected or not, and which agents are ready
~/.legan/bin/legan restart     # stop and start the background service
~/.legan/bin/legan uninstall   # remove the service, the runner and the key; task folders stay
~/.legan/bin/legan pair [code] --server <url>   # the code may come in LEGAN_CODE instead
~/.legan/bin/legan start                         # take work in the foreground until Ctrl-C
```

The service runs `legan service`, which writes to `~/.legan/runner.log` (moved to `runner.log.1` past 5 MB) and never to the terminal. When the server refuses the computer's key because it was disconnected in Legan, the runner writes `~/.legan/disconnected`, logs one plain line and exits 0, so neither launchd nor systemd starts it again, and later starts stop at once with the same line. Linking again removes the file.

An installed runner updates itself. Ten seconds after the service starts, and every six hours after, it reads `/runner/manifest.json` from where it was installed from (`~/.legan/downloads`). When the manifest names a newer version on the same Node version, it downloads each file into `~/.legan/runner/<version>.part`, checks each against the manifest's SHA-256, and renames the folder into place. Once no run is in flight it points `runner/current` at the new folder, logs `Switching to Legan runner <version>.` and exits 75, and the service starts the new version. A file that does not match stops the update and leaves the running version alone. A newer runner that needs a newer Node logs once that the person should run the command from Legan again. A runner started from a checkout (no `runner/current` link) never updates itself.

Everything lives in `~/.legan/` (`LEGAN_HOME` moves it): `runner.json` holds the device token (mode 600), `runner-state.json` the runs in flight and their unsent events, and `tasks/<folder>/` one folder per agent session. Uninstalling leaves `tasks/`, because it holds the person's work, and says so. Each input file is written at the path the server gives, relative to that folder (source files come as `inputs/<name>`, a document as `report.md`), and a path that leaves the folder fails the run.

| File | What it is |
| --- | --- |
| `cli.mjs` | `pair`, `start`, `status`, `service` (what the system service runs), `background` (the fallback that restarts `service`), `forget`, `version` |
| `update.mjs` | reads the manifest, downloads and checks a newer runner, and switches `runner/current` |
| `install/install.sh` | the installer template; `install/build.mjs` fills in the runner version and checksums and writes it with the runner files into `site/dist` |
| `install/check.mjs` | runs the real installer through `curl \| bash` against the fake backend: install, a run, a killed runner coming back, a used code, an update by running the command again, an update by itself that waits for a run to end, a new link, a disconnect, uninstall. CI's install lane runs it on Ubuntu and macOS |
| `runner.mjs` | the poll loop: claims runs, runs the agent, sends events, uploads results |
| `run-machine.mjs` | one run's states and transitions; the loop only carries out its effects |
| `api.mjs` | the protocol calls, with typed outcomes: `Revoked`, `LeaseLost`, `Unreachable`, `Refused` |
| `agents.mjs` | how Claude Code and Codex are started and probed, and how a question is read from the answer |
| `stream-json.mjs`, `codex-json.mjs`, `fixtures/` | copies of `app/worker`'s parsers and recordings; `fixtures/events.json` holds what the originals produced |

The runner reports its version on every poll, and the server marks a computer `updateAvailable` when that is older than the newest it knows (`LATEST_RUNNER_VERSION` in `server/src/modules/machines/install.ts`, kept equal to `package.json` by a test). Bump both together when the runner changes.

`npm test` runs everything against an in-process fake backend (`test/fake-backend.mjs`) and fake agents. `node runner/live-check.mjs` runs the real `claude` through the runner once; it costs a few cents and is not part of `npm test`.

## How a run works

One run moves through `run-machine.mjs`, and nothing else decides what it does next:

```text
claimed ──prepare──> preparing ──spawned──> running ──finished──> uploading ──uploaded──> settling ──acked──> ended
                                               ├──ended (failed or question)──────────────────> settling
                                               └──stop──> stopping ──closed──> settling (stopped)
claimed, preparing, uploading ──stop──> settling (stopped)    ──fail──> settling (failed)
any state before ended ──leaseLost or revoked──> lost         (the agent is ended, nothing more is sent)
claimed … stopping ──restarted──> settling (failed, runner_restarted; stopped when a stop was asked)
```

`settling` means the terminal event is queued and the run waits for the server to take it. `ended` and `lost` are final. Stopping an agent sends SIGTERM, then SIGKILL after 3 seconds.

- Events carry seq 1, 2, 3… per run and stay in `runner-state.json` until the server answers for them. A batch that got no answer is sent again with the same seqs, so nothing is lost or doubled. While an agent works quietly, an empty batch every heartbeat keeps the 60-second lease.
- Result files go up before `done`, and `done` lists their ids. A file the server already has is not sent again. Files over 50 MB are skipped, and dot files and folders stay on the computer.
- A run that was working when the runner died is reported by the next start as `runner_restarted`, never run again. `runner.lock` holds the polling runner's pid, so two runners never take work for the same folders. A lock left by a killed runner is taken over.
- Claude Code gets file and web tools and never a shell. Codex runs in its `workspace-write` sandbox, never `danger-full-access`: the sandbox is what keeps it in the task folder. On Linux, AppArmor can stop that sandbox from starting, which `status` reports as problem `sandbox`.
- The server builds the whole prompt, rules included, and the runner hands it to the agent unchanged. An agent asks the person a question by ending its turn with a line that starts with `LEGAN_QUESTION:`. The last such line wins.
- The fake `claude` in `test/fake-agents.mjs` acts on a marker in the request: `[wait]` (with `[ignore-term]` it ignores SIGTERM), `[ask]`, `[fail]` and `[summarize]`.
