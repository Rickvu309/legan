# Legan runner

The program on a person's computer that runs Legan work with their own Claude Code or Codex. It calls out to the Legan backend over HTTPS and never opens a port. The protocol is "The runner protocol" in `LEGAN-BETA-ARCHITECTURE.md`.

```sh
node runner pair <code> --server https://legan.app   # link this computer with a pairing code from Legan
node runner start                                    # take work until Ctrl-C
node runner status                                   # which agents are usable and whether the link works
```

Everything lives in `~/.legan/` (`LEGAN_HOME` moves it): `runner.json` holds the device token (mode 600), `runner-state.json` the runs in flight and their unsent events, and `tasks/<folder>/` one folder per agent session, with the run's input files in `inputs/`.

| File | What it is |
| --- | --- |
| `cli.mjs` | `pair`, `start`, `status` |
| `runner.mjs` | the poll loop: claims runs, runs the agent, sends events, uploads results |
| `run-machine.mjs` | one run's states and transitions; the loop only carries out its effects |
| `api.mjs` | the protocol calls, with typed outcomes: `Revoked`, `LeaseLost`, `Unreachable`, `Refused` |
| `agents.mjs` | how Claude Code and Codex are started, probed and prompted |
| `stream-json.mjs`, `codex-json.mjs`, `fixtures/` | copies of `app/worker`'s parsers and recordings; `fixtures/events.json` holds what the originals produced |

`npm test` runs everything against an in-process fake backend (`test/fake-backend.mjs`) and fake agents. `node runner/live-check.mjs` runs the real `claude` through the runner once; it costs a few cents and is not part of `npm test`.
