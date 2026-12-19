# The evidence folder

One verify run leaves one folder that a reviewer can trust without running it again. `ci/verify/core/evidence.mjs` writes it, `node ci/verify.mjs evidence` checks it, shows it and posts it. A command that proves something calls the writer, never its own copy.

These commands write it today:

- `drive` writes one `NN-drive/` folder, through `driveSteps` in `ci/verify/core/drive.mjs`. That covers every steps journey too.
- `drive --base` writes the base side to `NN-drive/before/`, then `compare.json`, and renders `proof.md` again with the compare verdict first.
- `journey <run> <file.mjs>` records each `kit.step` and `kit.shot` as a step. A throw outside a step is one failed step.
- `run` writes `runs/<id>/` with `kind: run`, one step per history check, beside `history.jsonl`, `run.json` and `checks.json`.

Downloads go to the run's scratch folder, `downloads/<NN-drive>`, and `stack down` deletes them with it. Evidence never holds file contents.

## Writing one

```js
import { startEvidence } from '../core/evidence.mjs'
const evidence = await startEvidence(dir, { run, site, live, base, account, kind })
const { verdict } = await evidence.finish(results, { planned, network, runner })
```

- `dir` is the folder, such as `~/tmp/legan-verify/<run>/NN-drive`. For a run on the base commit, write a second folder at `dir/before` with `base` set. The proof shows the two side by side.
- `run` is the stack's run id, or null on the live site. With a run the writer reads the stack's commit and whether the agent was the stand-in.
- `site` is the origin. `startEvidence` reads `/version.json` and `/api/health`, and `finish` reads them again.
- `account` is `{ email, slug }` as sign-in returns it, or `{ alias }`. Only an alias reaches the disk: the part before the `@` of a test address, or the alias given.
- `results` is one entry per step that ran, either the shape drive writes to `steps.json` (`step`, `ok`, `ms`, `error`, `near`, `out.shot`, `shot`, `at`, `calls`) or `{ name, status, ms, message, shots }`.
- `planned` is every step that was asked for. Steps that did not run are recorded as skipped, so every step ends passed, failed or skipped.
- `network` is optional, `{ method, path, status, ms }` per call. Without it the writer takes each step's `calls`.
- `runner` is the throwaway runner record that took the work, when one did. The agent counts as a stand-in unless that runner was started with `--stand-in real`. `run` passes the runner that claimed the run.
- `kind` is the command that wrote the folder, `drive` by default. `fakes` overrides the stand-ins the writer works out.

## What is in the folder

| File | Holds |
| --- | --- |
| `meta.json` | `format` (`legan-evidence/1`), `kind`, `run`, `where` (`local` or `live`), `site`, `tree` (commit, branch, dirty), `base` (ref and commit) or null, `served.before` and `served.after` (site commit, backend version, health status), `account` (alias and workspace slug), `fakes`, `started`, `finished`, `machine` (Node, platform, load, cores) |
| `report.json` | [CTRF](https://ctrf.io) 0.3.0: one test per step with `name`, `status`, `duration`, `message` when it failed or did not run, the step's pictures as `attachments`, and `baseline` naming the `before` report |
| `proof.md` | The page a person reads in a minute: the verdict first (the compare verdict when there is a `compare.json`), then the steps, the pictures, and where it ran. On the live site the first line names what the site and the backend served, and the checkout only as the driver |
| `compare.json` | Written by `drive --base`: the verdict, the steps the change fixed or broke, and one row per step on each side |
| `network.jsonl` | One API call per line: method, path with ids masked, status, and time when known. No body, header, cookie or query string |
| `NN-name.png` and `NN-name.aria.txt` | A picture and the ARIA snapshot taken with it |
| `NN-name.png` and `NN-name.json` from a `film` step | The strip: frames left to right (a grid of four columns when the crop is wider than 300px, at most 2400px wide), each labelled under it with its time: `before`, then 8 sampled times from `0ms` to the end of the longest motion, then `after`. The JSON twin (`format: legan-film/1`) holds the step, `reduced`, the frame `labels` and `times`, `cut` when motion ran past 1000ms, the `clip`, and per animated element its `target`, ARIA `role` and `label` when it has them, `start` and `end` boxes, `layoutMoved` (each ancestor or sibling whose layout box changed during the motion) and `ownLayoutMoved`, and per animation its `kind`, `properties`, `duration`, `delay`, `easing`, `iterations`, `fill`, `from`, `to` and `final` values. `layoutProperties` lists animated layout properties such as `height`, `notSeekable` names motion driven by JavaScript that the film could not hold, `summary` is one line per animation, and `limits` says what a film cannot see |
| `stack-run.json`, `stack-server.txt`, `stack-runner.txt`, `stack-agents.txt` | Written only when a step fails on a local stack. `stack-run.json` holds the newest run's id, `state`, `events`, `createdAt`, `claimedAt`, `lostAt`, `endedAt`, `reason` and `error`, and `unread` for what could not be read. The text files are the last 400 lines of the server log, the last 200 lines of `runner.log` and the last 20 stand-in agent starts (time, pid, marker). Tokens, cookies, codes, pairing codes and outside addresses are stripped before they are written, and a line that still holds one is withheld whole |
| `before/` | The same layout for the run on the base commit |

The run folder above it keeps the stack's own `proof.md` log. Drive folders written before this format hold only `steps.json`. `evidence <dir>` still shows them, and `--check` refuses them because nothing says where they ran.

`proof.md` shows each strip with the step it filmed and its summary lines under it. The `moved`, `still` and `steady` steps read the latest film and write no file.

## What `--check` refuses

- A missing or wrong `meta.json`: no commit, no list of stand-ins, or no reading of what the site served.
- A `report.json` that is not CTRF 0.3.0, has no steps, has a step with no result, or names a picture that is not there.
- A file that is not a picture or text, such as a download. Evidence never holds file contents.
- A picture with no text twin (`.aria.txt`, `.md`, `.json` or `.html` of the same name), because the scan reads the twin to know what the picture shows.
- Any line of any text file, or any JSON string decoded from it, that holds a session cookie (`legan_session=` with a value), a `Cookie:` header, a six-digit number within 24 characters of the word "code", a bearer token, a device token (`lgn_`), a lease token (`lease_`), a pairing code after `LEGAN_CODE=`, a Telegram bot token, a Resend key (`re_`), a 43-character random token, or an email address outside the test aliases.

The test aliases are addresses at `.test`, `.example`, `.invalid` and `.localhost` domains, at `example.com`, `example.net` and `example.org`, and at `in.legan.app`, the inbound task address. Sign-in on a local stack uses `owner-<hex>@verify-legan.test`.

`--check` prints the file and the line and what kind of secret is there. It never prints the secret.

## Uploading it from CI

CI runs each journey of `LANE` in `ci/journeys-lane.mjs` on its own machine, as the job `journeys (<name>)`. When one fails, that job runs `node ci/verify.mjs evidence verify-out --check --copy-to verify-evidence` and uploads only `verify-evidence` as the `journeys-<name>-evidence` artifact. A folder that fails the check is named in the log by file and line and stays behind.

## Posting it

`evidence <dir> --pr <n>` runs `--check` and posts nothing when it fails. It uploads the pictures with `publish` from `ci/proof.mjs`, so they land on the repository's `proof` prerelease as `pr-<n>-<picture>-<hash>.png`, exactly like `node ci/proof.mjs`. The repository is private, so only people who can read it see them. GitHub's own image upload has no API that `gh` can reach, and a branch of pictures would show up in every clone.

The comment starts with `<!-- legan-verify-evidence -->`. The next post edits your last comment that starts with that line instead of adding a new one. The command prints the comment URL and a `**Proof:**` line to paste under the body's `**Now:**` line, which is the shape `ci/pr-body.mjs` checks. When the folder has a `before/` run, its Before | After table uses the same release links that `ci/proof.mjs` prints, so you can copy it into the body's `## Before / after` section as it is.
