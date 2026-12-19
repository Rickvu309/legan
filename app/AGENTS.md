# Legan app: building a page

Legan is a private AI agent for professionals, with a Linear-style work app. This folder turns the 145 designed screens
(Brilliant canvas "Legan") into one real, fully interactive React app. Every control works, data changes and stays
changed for the session, and each screen looks like its design.

## The bar

- **Looks like the design.** Match `ref/png/<code>.png` at 1440×900: positions, sizes, font sizes and weights, colors, radii, icons, copy word for word.
  `ref/dump/<code>.txt` gives exact numbers (see below). Compare your screenshot against the reference image before you call a screen done.
- **Fully interactive.** No dead buttons and no fake hotspots. Tabs switch, menus open anchored to their trigger and change data,
  forms validate and save, lists filter and sort, dialogs open and close with Esc, selections work with click, shift-click and keyboard,
  hover states exist, keyboard shortcuts shown in the UI work. Changes persist in the store and show up in every other screen that reads that data.
- **States are real.** A screen titled "…, empty" is the same page with no data (the sign-up path starts an empty workspace, open it with `?in&fresh`).
  Menus, dialogs and panels shown as separate screens are states of one page, not separate pages.
- **Linear behaviour.** When in doubt, do what Linear does (popover edge aligned to its trigger with a 4px gap, 32px menu rows,
  type-to-filter in menus, Esc closes the top layer, Enter confirms, arrow keys move).
- Copy: short, sentence case, no em dashes. Use the words on the canvas.

## Reference material

- `ref/screens.json`: `titles` (code to name), `flows` (named user flows: ordered screen codes; shows which screen leads to which).
- `ref/png/<code>.png`: the design at 1440×900.
- `ref/dump/<code>.txt`: one line per element, coordinates in px from the top left of the 1440×900 frame.
  - `TEXT x y WxH size/weight color "content"`
  - `SHAPE x y WxH fill=#hex[@opacity] [stroke=#hex/width]`: rectangles, rows, cards, dividers (radius not included; read it from the png).
  - `ICON x y WxH <svg…>`: a ready-to-use SVG of each icon at its exact size.
- `ref/svg/<code>.svg`: the full vector export, when you need something the dump does not have.
- `../archive/prototypes/prototype.html` (lines 57-99): the old click map, label to destination screen. Use it to know where each control leads.

## Code map (shared, read but do not edit)

Start every search with `node ci/dev.mjs find "<words on screen, name, route, story id, .class, --token or 13px>"`. One call prints where it is defined, the owner pack, the code there, its stories, style file, tests, journey lines and usages, and the tokens and parity roles for a class or value. Reach for `grep` or `sed` only for what its answer leaves out.

- `src/design-system/`: the Legan design system. Import UI only from the entry: `import { Button, Menu, toast } from '../../design-system'`.
  Read `src/design-system/README.md` for the folder layout and how to add a part (one folder per part: `Name.jsx`, `Name.css`, `Name.stories.jsx`, exported from `index.js`).
  Do not work from a remembered list of parts. Ask the `legan-ds` CLI (`node cli <command>` from the repository root), which reads the live entry:
  - `node cli list --for <intent>` finds parts for a UI job (`--for kanban`, `--for modal`, `--for bulk`); `list [query]` searches by name and `--layer templates` lists one layer.
  - `node cli show <Part> --props` prints the props table; `show <Part>` also gives the import, stories, product usages and example, and `--code` prints only code you can paste.
  - `node cli parity --check type|height|width|top` lists the classes the parity check holds to measured Linear values. A page built from these parts and `.type-*` classes is checked automatically; a page class that restyles one of them fails with the value to restore.
  - `node cli tokens --category <name>` lists one family of semantic tokens, and `node cli icons [query]` finds shared icon names.
  - `node cli recipe [name]` shows copy-ready compositions for common Linear patterns. Start from one before you compose parts by hand.
- Reach for these before you compose parts by hand. `node cli audit` warns when a page rebuilds one of them:
  - `DetailView` for a record page: a 610px reading column with `header`, children and `footer`, and a 363px `inspector` that folds behind a toggle when its container is under 900px wide.
  - `ActionMenu` for a more button with its menu (`items`, `label`, optional custom trigger as `children`). It sets `aria-haspopup` and `aria-expanded`, returns focus to the trigger and keeps its clicks out of a clickable row.
  - `confirmDialog({ title, body, confirm, danger, onConfirm })` before an action that is hard to undo. It resolves to `true` or `false`, Enter confirms, Escape cancels, `danger` starts focus on Cancel, and a promise from `onConfirm` keeps the dialog open with a pending button.
  - `FormDialog` for a form in a dialog and `Collection` for a list, table or board page.
  - `node cli audit <files>` or `node cli audit --changed` runs the design-craft static checks in about a second; add `--strict` to fail on warnings too.
  - `node cli create <slug>` writes a new page area with its store data and stories (`--template collection|issues|settings|table|detail|board`, try `--dry-run` first). `node cli check [slug...]` runs the design checks and browser tests for those areas.
  - Add `--json` to any command when a script reads the output.
- Props use one name each, and the common aliases work too, so either spelling is safe:
  - `variant` is the visual emphasis (glossary: Variant). `kind` is the older name and still works; when both are set, `variant` wins. Applies to `Button`, `IconButton`, `Kbd`, `Keys`, `MentionChip` and `EmptyChord`.
  - `to="/issue/MKT-1"` links to an app route on `Button`, `Row`, `IssueRow`, `DocumentCard`, `SettingsRow` and `ResourceLink`. It resolves through `DesignSystemProvider`'s `routeHref`, so it reads `#/…` in Storybook and `/<workspace>/…` in the product. `href` still works for an address you already have and wins over `to`.
  - `Select` and `ButtonGroup` accept `aria-label` as well as `ariaLabel`.
- Every part is shown in Storybook (`npm run storybook`, deployed to https://design.legan.app). Add a part's stories when you add the part.
- For icons a page needs, call `registerIcons({ name: '<svg …>' })` from the page with the page's prefix (get the SVG with `python3 scripts/icon.py <name> <screen> <x> <y>`; add `--keep-color` for colored icons). Shared icons come from `node cli icons`.
- `src/lib/store.js`: one app store. `useStore(s => s.issues)`, `update(s => ({ issues: … }))`, `patch('issues', id, changes)`, `insert`, `remove`, `uid()`.
  Select existing values only; derive filtered lists with `useMemo` (a selector that builds a new array loops forever).
- `src/data/seed.js`: shared data (workspace, people, teams, labels, projects, initiatives, issues, activity, documents) and `fresh()`.
  Put your page's own data in `src/pages/<page>/data.js`: `export const data = state => ({ myKey: … })` and, for the empty workspace, `export function fresh(state) { return { myKey: [] } }`.
  You may change shared records at runtime (for example a review approval sets an issue to Done) with `patch`.
- `src/lib/router.js`: routes. `navigate('/issue/MKT-1')`, `useRoute()` gives `{ path, query }`, design-system parts take `to="/issue/MKT-1"`, and a plain link is `<a href={hrefTo('/issue/MKT-1')}>` (`#/…` locally and in Storybook, `/<workspace>/…` in the product). Never build `'#/' + …` yourself (`check:harness` fails on it); copy links come from `pageLink(path)`.
- `src/shell/Shell.jsx`: `Rail`, `HomeSidebar` (app-specific, read the store); rail CSS in `src/shell/shell.css`.
- `src/shell/actions.js`: cross-page entry points one page implements and others call (`actions.newIssue?.()`).
  Put your area's styles in your own CSS file imported by your area.

If you truly need a change in a shared file, keep it minimal and additive, and say so in your report.

## Packs

A pack is a folder with a `pack.yml`. It owns every file under it, down to the next pack. A file may use another pack only when its own `pack.yml` lists that pack under `dependencies`, only through the files that pack lists under `public`, and only at its own layer or lower (`layers` in `../packwerk.yml`, top first).

- `npm run check:boundaries` checks every import in under a second. Each failure is one line, `file:line:col  rule  message`, and the message ends with the fix. `npx ts-packwerk context <pack>` shows what one pack may use and what it exposes.
- Stories, `scripts/`, `.storybook/`, `site/` and `ci/` are outside ts-packwerk. `node ci/seams.mjs` holds them to public files, and holds every top-level folder to the folders it may import. The rules and their checks are in Boundaries in the [root guide](../AGENTS.md).
- A story calls another area through `shell/actions.js`, as product code does. A story that needs a pack's private helper reaches it through the pack's `testing` interface, a file under its `testing/` folder, as `app/src/lib/remote#testing` does. ts-packwerk leaves `testing` names out of `max_public_names`.
- Fix a failure in the import first: use the other pack's public file, or move the shared code into a pack both sides may use.
- Each `pack_todo.yml` records violations that existed when packs were adopted. They pass and a new one fails. After you remove one, run `npx ts-packwerk update-todo`, which only deletes entries, or the check fails on the stale entry.
- A new entry under `dependencies` or `public`, or a new todo entry, is a design decision. Give the reason in the PR. `npx ts-packwerk update-todo --all` records every current violation, so run it only when the check lists exactly the ones you mean to record.
- A pack can list the names other packs read in a `door:` entry of its `pack.yml`. `npx ts-packwerk generate <pack>` writes the door file from it, and `check` fails a door edited by hand. `pages/workspace/documents` works this way: workspace pages import `documents/index.js`, and `workspace/data.js` imports the template files directly so the first load stays free of the editor.
- A new page area is a new pack, and `node cli create` writes its `pack.yml`. For an area you make by hand, copy a sibling's `pack.yml`. `src/areas.js` loads every area's `data.js` and `feature.json`, so also list the area's `feature.json` under `public` when it has one.

## Your area

Use the [glossary map](../GLOSSARY-MAP.md) for product and design terms. Keep document editing, viewing and export code in `src/pages/workspace/documents/`, its own pack. The workspace entry owns the document routes. Helpers that documents and the other workspace pages share live in `src/pages/workspace/kit/`.

- Folder `src/pages/<page>/`, entry `index.jsx` exporting `routes`:
  `export const routes = [{ path: '/projects', area: 'home', layout: 'home', Component: Projects }]`.
  Each route is an object literal whose `path`, `area` and `layout` are plain strings (or `feature.to`): the product build reads them to load each area only when it is opened, and fails when it cannot.
  Components get `{ params, query, path }`. `layout: 'home'` draws the rail and Home sidebar and you render a `<Panel>`;
  `'rail'` draws only the rail (you draw the side column and panel); `'bare'` draws nothing.
- Assign the `actions.*` entries your area owns at module load in `index.jsx`.

## Routes (all areas link with these)

Home (`layout: 'home'`, `area: 'home'`)
- `/issues?tab=assigned|created|subscribed|activity` My issues (2.1-2.4 empty, 2.14) · `/team/:id/issues?tab=active|backlog|all&view=list|board` team issues (2.13, 2.15)
- `/issue/:id` issue (2.17-2.23, 2.26-2.29)
- `/documents?tab=recent|mine|shared` (2.37, 2.38) · `/library` (2.39) · `/document/new` (2.40) · `/document/:id` (2.41-2.43, 2.74-2.75 when restricted)
- `/workspace` workspace home (2.44, 2.45)
- `/initiatives` (2.48, 2.49) · `/initiative/:id` (2.51) · `/projects` (2.52, 2.53) · `/project/:id?tab=overview|updates|issues` (2.55-2.57)
- `/views` (2.58, 2.59) · `/view/:id` · `/automations` (2.60, 2.61) · `/automation/new` (2.62, 2.63) · `/automation/:id` (2.64, 2.65)
- `/members` (2.66) · `/person/:id` (2.67) · `/teams` (2.70) · `/team/:id` team home (2.71, 2.35 empty)

Other rail destinations (`layout: 'rail'`)
- `/inbox`, `/inbox/:id` (3.1, 3.2) area `inbox`
- `/workbench`, `/workbench/:id` (4.1, 4.2) area `workbench` · agent panel (4.3) via `actions.askLegan` · `/agent` agent profile (4.4) area `agent`
- `/reviews`, `/review/:id` (5.x) area `reviews`
- `/search?q=` (6.1-6.3) area `search` · command menu (6.4) via `actions.commandMenu` and `mod+k`

Settings (`layout: 'bare'`, `area: 'settings'`)
- `/settings` overview (7.1), `/settings/:section` (account, notifications, preferences, workspace, members, teams, labels, templates, connections, agents, import, billing, security, audit) and deeper paths like `/settings/connections/gmail`.

## Checking your work

Start with what needs no browser: the tests of what you changed and `node ci/run.mjs changed`. Then push and read CI. Its
`ui` lane opens every main route in a real browser, the story lanes render every story, and the `journeys` lane drives the
signed-in app and uploads its pictures. A local browser or build loads the machine every other agent works on.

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

Before you push, run `node ci/run.mjs changed` from the repository root. It is the fast local preflight: it runs `static` (tokens, icons, harness, boundaries, lint and contracts) and lists the browser lanes CI runs on the pull request: `ui` (`check:ui`, which builds a copy and opens every main route in a real browser), `stories`, `a11y`, `parity` and `cli`. Push and read those on CI, or run one on CI before a PR exists with `node ci/dev.mjs remote <lane>` (`node ci/dev.mjs remote stories --only <story id pattern>` for a few stories). Run a browser lane locally (`node ci/run.mjs <lane>`, `npm run test:stories`, `npm run check:ui`) only to iterate on a failure CI already showed, one at a time: each needs `LEGAN_LOCAL="<why>"` and a machine-wide heavy-check slot, and refuses at once without them (see Landing a change in the [root guide](../AGENTS.md)). `node ci/run.mjs static` is light and always fine.
`npm run demo` runs tokens, icons and `check:ui` first and refuses to export when one fails.
`npm run lint` (oxlint with [outtrue](https://github.com/jakubkrehel/outtrue)'s interface rules, about 4 seconds) must exit 0 too: errors such as an undefined name, a hook called conditionally, a raw `<button>` where the design system has `Button`, or a `className` that restyles a design-system part fail it, and warnings only print. Comments are banned. `node ci/comments.mjs` fails on any comment except tool directives such as `oxlint-disable`. Name things so the code reads without one, and put the reason for a change in its commit message. Rules live in `oxlint.config.ts`. `lint/outtrue-baseline.json` counts the outtrue violations each file already had, so only new ones fail. When you remove one, lint asks you to lower that count: run `npm run lint:baseline` and commit the smaller file. Never raise a count to get a new violation through.

## Measuring speed

Run `node scripts/bench.mjs` before and after a change that claims to make the app faster, and put its table in the PR. `node scripts/bench.mjs build /tmp/<you>/main.html` builds a checkout in bench mode, where `?bench=N` loads N issues, N/10 documents and 3N/20 inbox items. Build your base and your branch, then run `node scripts/bench.mjs main=/tmp/<you>/main.html branch=/tmp/<you>/branch.html` (2,000 issues and 10 rounds by default; `--issues 0` for the default data). It opens the issue list in one Chrome pinned to 4 cores with 4x CPU throttling, alternates the builds round by round, prints median and p95 for load, `j`, status change and scroll, and writes every sample to JSON. It needs `LEGAN_LOCAL="<why>"`, takes a heavy-check slot, and is not a CI gate: shared runners are too noisy for timing. `node ci/dev.mjs remote bench` builds your commit and its merge base with `origin/main` on a GitHub runner and prints the same table, which is enough to catch a large regression; confirm a small difference on one quiet machine.

Read the spread column first: it is how much the base's per-round medians move between rounds. A difference no larger than the spread is noise, and the last column calls it `equal`.

## Rules and what enforces them

| Rule | Enforced by |
| --- | --- |
| A hover background reads darker than the surface under it, and a hovered control still stands out from its hovered row | `check:ui` hover-contrast (fails on the old `.il-chips:hover .il-chip { background: var(--hover-raised) }`) |
| Hover colors come from tokens: `--hover-row` rows and nav, `--hover-control` controls, `--hover-raised` only on white raised surfaces, `color-mix(in srgb, <surface var>, #0D1016 7%)` for an opaque control on a tinted row | The tokens in `src/design-system/`; `check:ui` catches the visual result |
| A control sits 2px or more inside the rounded surface that holds it; place it with the surface's padding, never a negative margin that pushes it to the edge | `check:ui` edge (fails on the old `.list-add { margin-right: -13px }`) |
| A control whose menu is open keeps its hover look | `.icon-btn[aria-expanded=true]` and `.btn.ghost[aria-expanded=true]` in `src/design-system/` |
| The focus ring is 1px and shows only after Tab or arrow-key navigation, never on click, Shift, Cmd or letter shortcuts | `[data-focus=key]` in `src/design-system/`, set and cleared in `src/design-system/overlays/modality.js` |
| Tiny icon controls (status, priority) hover with a round pad under the icon: add `halo` (`halo sq` for square icons), never a background on the button itself | The `.halo` class in `src/design-system/` |
| Row actions open from right-click (design 2.25); no hover buttons at the end of a row | Judgment |
| One stated exception: "Mark as done" on a Work row is a hover button, made safe by an Undo toast and by holding the button back on a row that slid under a still pointer until the pointer moves | Judgment |
| A new global class name must not reuse an existing one (`.ghost` and `.side` already mean something); run `node ci/dev.mjs find .<name>` before adding one | Judgment |
| An icon-only round control keeps its icon centered; scope parent rules with `>` so they don't reach icons inside child buttons | `check:ui` centered (fails on the old `.list-head .ico { margin-right: 10px }`) |
| Monochrome icons darken to `--heading` on hover and to `--ink` while pressed; filled buttons (`.primary`, `.danger`, or add `on-fill`) keep white icons | The `:is(button, a, …):hover .ico` rules in `src/design-system/` |
| A tooltip waits 0.5s before it appears, as in Linear; once one is open, neighbours open at once | `Tooltip` in `src/design-system/overlays/Tooltip/Tooltip.jsx` |
| Every design-system part has a `<Name>.stories.jsx` beside it (Playground plus one story per state, `play` tests for anything interactive) | `npm run test:stories` renders all stories and fails on errors or failing `play` tests. CI runs it as the `stories` lane |
| A small control (24px or less) inside a hoverable row or link, like a caret or twisty, changes color on hover; only the row gets a hover background | `check:ui` nested-hover (fails on the old `.nav-twisty:hover { background: var(--hover-control) }`) |
| A `play` test that checks overlay content is visible waits for it: `await waitFor(() => expect(screen.getBy…(…)).toBeVisible())`. Overlays fade in from opacity 0, so a single check can land on the first frame under load | `check:harness` stories/overlay-visible-waits (fails on the old `findByText('No results')` check in `scripts/flows/Documents.stories.jsx`) |
| Nothing paints over content at rest. A list fades its edge only with `.scroll-fade` (`src/design-system/foundations/scroll-fade.css`) on the scroll container, which shows the fade once content has scrolled past that edge. A floating control sits in flow beside the list, not over it | `check:harness` css/edge-fade-owner (fails on the old `.side-head::after` gradient); `check:ui` selected-edge (fails on the old Home sidebar Issues row and the old floating Settings Help button over Billing) |
| Sidebars that hold navigation use `<Sidebar id label>`: they resize, hide when dragged past the minimum or with `[`, peek from the panel header toggle while hidden, and remember width and hidden state | The `Sidebar` component in `src/design-system/layout/Sidebar/` |
| Parts, states and tokens use the names in `src/design-system/GLOSSARY.md` (Tooltip not Tip, EmptyState not Empty, LeganLogo not Vessel; variants primary, secondary, ghost, danger, tinted; sizes sm, md, lg) | The design system entry only exports the glossary names, so an old import fails the build |
| A `var(--token)` must name a token that exists | `npm run check:tokens` (fails on an old `var(--hover-a)`) |
| One drawing has one icon name. An icon two areas use lives in `src/design-system/icons/icons.js` under a plain name (`file`, `teams`); a page registers only its own, with its page prefix (`il`, `org`, `s`) | `npm run check:icons` (fails on the old `libMail` beside `mail`) |
| Every `<Icon name>` is defined somewhere | `check:harness` icons/valid-icon-references for static names in the design system, pages and shell; `check:ui` missing-icon (fails on a renamed `railSettingsOld`) |
| A request's channel is data. Every label, icon and sentence about where a request came from comes from `sourceOf(kind)` in `src/lib/triage.js`, which also reads right for a channel this build does not know. Lists of channels in copy are joined from it. Showing a new channel means adding one descriptor to `SOURCES` | `check:harness` channels/source-lookup (fails on the old `c.source.kind === 'telegram' ? 'on Telegram' : 'by email'` in `IssuePage.jsx` and the old `CHANNEL` map in `SessionView.jsx`) |
| Links to app routes go through the router: `to="/…"` on a design-system part, `hrefTo('/…')` on a plain `<a>` | `check:harness` routing/no-raw-hash-links (fails on `href={'#/issue/' + id}`) |
| A shortcut shown in a menu works while that menu is open, and on the row or card it belongs to | `Menu` matches the item's `shortcut` in `src/design-system/overlays/Menu/`; the row or card binds it with `useHotkey` or `onKeyDown` |
| Motion values come only from tokens (`--duration-*`, `--ease-*`, `--speed-highlight-*`) in CSS and from `DURATION`, `EASE` and `reduced` in `src/design-system/foundations/motion.js` in JS. `220ms` is `--duration-shift`, the one clock for anything that changes size or place | `app/scripts/token-contract.test.mjs` holds `motion.js` equal to `tokens.css` |
| An entrance animation runs only on an overlay or on `.arrived`, which `useArrived(ids)` gives only to items that arrived after the view opened. Opening a view, switching threads and a hidden tab replay nothing | `expectNoEntranceOnLoad` and `expectNoReplay` from `src/design-system/testing/motion.js` in the part's stories |
| Reduced motion removes movement and scale but keeps opacity fades, the only cue that something arrived. Keyboard actions stay instant (`[data-input=key]`, `[data-instant]`) | The `prefers-reduced-motion` block in `src/design-system/foundations/motion.css`; `Foundations/Motion › Reduced Motion` |
| Look at the exact state the user will see (hover, open menu, selected row) in a screenshot before calling it done | Judgment; nothing fails if you skip it |

Exceptions to a `check:ui` rule go in `EXCEPTIONS` in `scripts/check-ui.mjs` with a reason, an expiry date and who approved it.
