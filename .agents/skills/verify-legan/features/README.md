# Legan verification map

The maintained recipes for proving what a person can do in Legan. Run every command from the repository root. Read [../SKILL.md](../SKILL.md) for launch, doctor and cleanup. The steps worth keeping are journeys in `ci/verify/journeys/`, run with `node ci/verify.mjs journey <run> <name>`.

## Baseline

- A run from `node ci/verify.mjs stack up`, and `node ci/verify.mjs doctor <run>` exits 0.
- The first drive of a run starts with `sign-in`. It makes a new account and an empty workspace. Later drives reuse that session.
- Features that start work need a connected computer first: drive [Connect a computer](./connect-computer.md) once per run.
- Prompts carry a stand-in marker, such as `[stand-in:report]`, unless the run was started with `--claude`.
- `node ci/verify.mjs drive <run>` in these files needs `LEGAN_LOCAL="<why>"` in front of it. To drive on CI instead, pass the same quoted steps to `node ci/dev.mjs remote drive`, after `"sign-in"` and the steps that the preconditions name.

## Rules

- Find controls by ARIA role and accessible name. Use `~` only when the name carries a size, a count or an ellipsis.
- Prove each change of data through a second view: a `server <collection> has <words>` step, `node ci/verify.mjs records <run> <collection>`, a reload, or another screen.
- When an entry point cannot be reached on the local stack, report it as not verified with the reason. Do not count another path as proof of it.
- The app paints before the server answers. Wait for the result text or the record, never for a fixed time.

## Feature entry contract

Each file has an H1 title, one paragraph on what the person sees, then four sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-legan` (preconditions, then steps that passed with what they prove) and `Gotchas`.

## Features

- [Sign in and first workspace](./sign-in.md)
- [Connect a computer](./connect-computer.md)
- [Start work from the composer and follow a run](./start-work.md)
- [Project files](./project-files.md)
- [Documents, versions and export](./documents.md)
- [Decks](./decks.md)
- [Requests by email and Telegram](./channels.md)
- [Settings](./settings.md)

## Features a journey holds

These have no file here, because a journey in `ci/verify/journeys/` holds the steps and CI runs it. Read the journey for the names and the order, and drive it with `node ci/dev.mjs remote journey <name>`, which starts the stack it needs. When you start a stack yourself, the last column says what to pass.

| Feature | Where a person finds it | Journeys | Local stack |
| --- | --- | --- | --- |
| Issues, due dates, display options | `/issues`, `/issue/<id>` | `due-date`, `display-options` | plain |
| Views | `/views` | `view-filters`, `display-options` | plain |
| Inbox | `/inbox` | `inbox` | plain |
| Home and first samples | `/workspace` | `fresh-workspace`, `display-options` | plain |
| Search | `/search` | `display-options` | plain |
| Project updates and dates | `/project/<id>` | `project-update` | plain |
| Files in the composer, unsent files and replies | `/work`, a new issue, a comment | `composer-files`, `unsent-files`, `live-thread` | plain |
| Bot, the one conversation | `/bot`, the Agent panel, Telegram | `bot-conversation`, `bot-panel` | `--on bot` |
| Factory | a project's Factory tab, `/factory`, once on in Settings | `factory-plan`, `factory-around`, `factory-build`, `factory-deliver`, `factory-fewer-steps`, `build-on-another-computer` | plain |
| Members, invitations, sharing, teams | `/members`, `/app/invitations`, Share in a document | `invitations` | `--invitations` |
| Sub-agents | a chat, once on in Settings | `subagents` | `--on subagents` |
| Office, Factory and the other apps at their own addresses | the page to choose a product | `move-split` and the other `move-*` | `--two-addresses` |

Router with two computers and the hub are driven by the release walk, `ci/verify/walk/router.steps` and `hub.steps`, not by a journey.

## Not mapped

The landing page and Storybook have their own checks: `node ci/dev.mjs remote site` and `node ci/dev.mjs remote stories`.
