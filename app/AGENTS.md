# Legan app: building a page

Legan is a private AI agent for professionals, with a Linear-style work app. This folder turns the 145 designed screens
(Brilliant canvas "Legan") into one real, fully interactive React app. Every control works, data changes and stays
changed for the session, and each screen looks like its design.

Run `node ci/dev.mjs brief <path>` before you change a page or a part. It prints the parts of [src/README.md](src/README.md) (code map, packs, rules and what enforces them), [src/pages/README.md](src/pages/README.md) (areas and routes) and [src/design-system/README.md](src/design-system/README.md) that apply there. [scripts/BENCH.md](scripts/BENCH.md) measures speed.

## The bar

- **Looks like the design.** Match the measured spec in `scripts/linear-spec.json` (classes in `scripts/linear-roles.json`) at 1440×900: positions, sizes, font sizes and weights, colors, radii, icons, copy word for word.
  `../docs/LINEAR-GRID-AND-RATIOS.md` gives exact numbers (Reference material in [src/README.md](src/README.md)). Run `node ci/dev.mjs remote parity` before you call a screen done.
- **Fully interactive.** No dead buttons and no fake hotspots. Tabs switch, menus open anchored to their trigger and change data,
  forms validate and save, lists filter and sort, dialogs open and close with Esc, selections work with click, shift-click and keyboard,
  hover states exist, keyboard shortcuts shown in the UI work. Changes persist in the store and show up in every other screen that reads that data.
- **States are real.** A screen titled "…, empty" is the same page with no data (the sign-up path starts an empty workspace, open it with `?in&fresh`).
  Menus, dialogs and panels shown as separate screens are states of one page, not separate pages.
- **Linear behaviour.** When in doubt, do what Linear does (popover edge aligned to its trigger with a 4px gap, 32px menu rows,
  type-to-filter in menus, Esc closes the top layer, Enter confirms, arrow keys move).
- Copy: short, sentence case, no em dashes. Use the words on the canvas.
- **Fix the shared part, not one call site.** When a fault repeats across screens (truncation tooltips, narrow wrapping, scroll cues, menu or overlay behaviour), fix the design-system primitive or shared hook once instead of shipping per-screen patches.

## Find a part before you build one

Start every search with `node ci/dev.mjs find "<words on screen, name, route, story id, .class, --token or 13px>"`. One call prints where it is defined, the owner pack, the code there, its stories, style file, tests, journey lines and usages, and the tokens and parity roles for a class or value. Reach for `grep` or `sed` only for what its answer leaves out.

- `src/design-system/`: the Legan design system. Import UI only from the entry: `import { Button, Menu, toast } from '../../design-system'`.
  Read `src/design-system/README.md` for the folder layout and how to add a part (one folder per part: `Name.tsx`, `Name.css`, `Name.stories.tsx`, exported from `index.js`).
  Do not work from a remembered list of parts. Ask the `legan-ds` CLI (`node cli <command>` from the repository root), which reads the live entry:
  - `node cli list --for <intent>` finds parts for a UI job (`--for kanban`, `--for modal`, `--for bulk`); `list [query]` searches by name and `--layer templates` lists one layer.
  - `node cli show <Part> --props` prints the props table; `show <Part>` also gives the import, stories, product usages and example, and `--code` prints only code you can paste.
  - `node cli parity --check type|height|width|top` lists the classes the parity check holds to measured Linear values. A page built from these parts and `.type-*` classes is checked automatically; a page class that restyles one of them fails with the value to restore.
  - `node cli tokens --category <name>` lists one family of semantic tokens, and `node cli icons [query]` finds shared icon names.
  - `node cli recipe [name]` shows copy-ready compositions for common Linear patterns. Start from one before you compose parts by hand.

## Checking your work

Start with what needs no browser: the tests of what you changed and `node ci/run.mjs changed`. Then push and read CI. Its
`ui` lane opens every main route in a real browser, the story lanes render every story, and the `journeys` lane drives the
signed-in app and uploads its pictures. A local browser or build loads the machine every other agent works on.

The `stories` lane also fails text painted below 0.9 scale (a transform such as a slide thumbnail's) without
`text-rendering: geometricPrecision`, which Linux Chrome needs to keep small scaled letters evenly spaced. Put the property on
the scaled layer. `SCALED_ALLOWED` in `scripts/scaled-text.mjs` lists layers not fixed yet, and it only shrinks.

When you must look at a screen CI does not show yet, run this worktree's own app with
`node ci/dev.mjs up --account you@legan.test`. It starts the real server, Postgres and the site Worker for this worktree,
with Vite and hot reload behind the Worker, on free ports. Open the `open` URL it prints. The `--account` session is in
`.legan/cookie`: load it into your browser, or sign in on the page with the code from `.legan/mail.jsonl`. Stop it with
`node ci/dev.mjs down`; it also stops itself after 30 minutes with no command or request touching it.
`node ci/dev.mjs status` prints the URLs again.
For the demo app with no server, run `npx vite --port <a free port>` in `app/` and open `/?in#/issues` on it (add `&fresh`
before the hash for the empty workspace). Use your own browser session so you do not disturb other builders:

    agent-browser --session <yourArea> set viewport 1440 900
    agent-browser --session <yourArea> open "<the open URL>"
    agent-browser --session <yourArea> screenshot /tmp/legan-<yourArea>/projects.png

Then Read your screenshot and the reference png side by side and fix differences. Also click through every control.
Check the browser console (`agent-browser --session <yourArea> errors`). CI builds the app; if you build it here to
diagnose a CI failure, build into `/tmp/legan-<yourArea>/dist`, never into `dist/`. Other areas are being built in parallel:
a link to a page that does not exist yet is fine, as long as it uses the route table above.

Before you push, run `node ci/run.mjs changed` from the repository root. It is the fast local preflight: it runs `static` (tokens, icons, harness, boundaries, lint and contracts) and lists the browser lanes CI runs on the pull request: `ui` (`check:ui`, which builds a copy and opens every main route in a real browser), `stories`, `a11y`, `parity` and `cli`. Push and read those on CI, or run one on CI before a PR exists with `node ci/dev.mjs remote <lane>` (`node ci/dev.mjs remote stories --only <story id pattern>` for a few stories). Run a browser lane locally (`node ci/run.mjs <lane>`, `npm run test:stories`, `npm run check:ui`) only to iterate on a failure CI already showed, one at a time: each needs `LEGAN_LOCAL="<why>"` and a machine-wide heavy-check slot, and refuses at once without them (see Landing a change in [ci/AGENTS.md](../ci/AGENTS.md)). `node ci/run.mjs static` is light and always fine.
`npm run demo` runs tokens, icons and `check:ui` first and refuses to export when one fails.
`npm run lint` (oxlint with [outtrue](https://github.com/jakubkrehel/outtrue)'s interface rules, about 4 seconds) must exit 0 too: errors such as an undefined name, a hook called conditionally, a raw `<button>` where the design system has `Button`, or a `className` that restyles a design-system part fail it, and warnings only print. Comments are banned. `node ci/comments.mjs` fails on any comment except tool directives such as `oxlint-disable`. Name things so the code reads without one, and put the reason for a change in its commit message. Rules live in `oxlint.config.ts`. `lint/outtrue-baseline.json` counts the outtrue violations each file already had, so only new ones fail. When you remove one, lint asks you to lower that count: run `npm run lint:baseline` and commit the smaller file. Never raise a count to get a new violation through.
