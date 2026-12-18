# Legan verification map

The maintained recipes for proving what a person can do in Legan. Run every command from the repository root. Read [../SKILL.md](../SKILL.md) for launch, doctor and cleanup. The steps worth keeping are journeys in `ci/verify/journeys/`, run with `node ci/verify.mjs journey <run> <name>`; the `static` lane parses every journey and every quoted step in these files.

## Baseline

- A run from `node ci/verify.mjs stack up`, and `node ci/verify.mjs doctor <run>` exits 0.
- The first drive of a run starts with `sign-in`. It makes a new account and an empty workspace. Later drives reuse that session.
- Features that start work need a connected computer first: drive [Connect a computer](./connect-computer.md) once per run.
- Prompts carry a stand-in marker, such as `[stand-in:report]`, unless the run was started with `--claude`.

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

## Not mapped yet

The landing page and Storybook have their own checks: `npm --prefix site run check` drives the landing page and sign-in against a stub, and `node ci/run.mjs stories` covers Storybook. Issues, the inbox, search and members are not mapped yet.
