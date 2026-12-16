# Legan runner

The program on a person's computer that runs Legan work with their own Claude Code or Codex. It calls out to the Legan backend over HTTPS and never opens a port. The protocol is "The runner protocol" in `LEGAN-BETA-ARCHITECTURE.md`.

```sh
node runner pair <code> --server https://legan.app   # link this computer with a pairing code from Legan
node runner start                                    # take work until Ctrl-C
node runner status                                   # which agents are usable and whether the link works
```

Everything lives in `~/.legan/` (`LEGAN_HOME` moves it): `runner.json` holds the device token (mode 600), `runner-state.json` the runs in flight and their unsent events, and `tasks/<folder>/` one folder per agent session. Each input file is written at the path the server gives, relative to that folder (source files come as `inputs/<name>`, a document as `report.md`), and a path that leaves the folder fails the run.

| File | What it is |
| --- | --- |
| `cli.mjs` | `pair`, `start`, `status` |
| `runner.mjs` | the poll loop: claims runs, runs the agent, sends events, uploads results |
| `run-machine.mjs` | one run's states and transitions; the loop only carries out its effects |
| `api.mjs` | the protocol calls, with typed outcomes: `Revoked`, `LeaseLost`, `Unreachable`, `Refused` |
| `agents.mjs` | how Claude Code and Codex are started and probed, and how a question is read from the answer |
| `stream-json.mjs`, `codex-json.mjs`, `fixtures/` | copies of `app/worker`'s parsers and recordings; `fixtures/events.json` holds what the originals produced |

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
