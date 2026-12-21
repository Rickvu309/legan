# app/src: code map, packs and rules

What a change under `app/src/` builds on. [app/AGENTS.md](../AGENTS.md) holds the bar, the design system CLI and how to check your work, and `node ci/dev.mjs brief <path>` prints the parts of this file that apply to a path.

## Code map (shared, read but do not edit)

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
- Stories, `scripts/`, `.storybook/`, `site/` and `ci/` are outside ts-packwerk. `node ci/seams.mjs` holds them to public files, and holds every top-level folder to the folders it may import. The rules and their checks are in Boundaries in [ci/AGENTS.md](../../ci/AGENTS.md).
- A story calls another area through `shell/actions.js`, as product code does. A story that needs a pack's private helper reaches it through the pack's `testing` interface, a file under its `testing/` folder, as `app/src/lib/remote#testing` does. ts-packwerk leaves `testing` names out of `max_public_names`.
- Fix a failure in the import first: use the other pack's public file, or move the shared code into a pack both sides may use.
- Each `pack_todo.yml` records violations that existed when packs were adopted. They pass and a new one fails. After you remove one, run `npx ts-packwerk update-todo`, which only deletes entries, or the check fails on the stale entry.
- A new entry under `dependencies` or `public`, or a new todo entry, is a design decision. Give the reason in the PR. `npx ts-packwerk update-todo --all` records every current violation, so run it only when the check lists exactly the ones you mean to record.
- A pack can list the names other packs read in a `door:` entry of its `pack.yml`. `npx ts-packwerk generate <pack>` writes the door file from it, and `check` fails a door edited by hand. `pages/workspace/documents` works this way: workspace pages import `documents/index.js`, and `workspace/data.js` imports the template files directly so the first load stays free of the editor.
- A new page area is a new pack, and `node cli create` writes its `pack.yml`. For an area you make by hand, copy a sibling's `pack.yml`. `src/areas.js` loads every area's `data.js` and `feature.json`, so also list the area's `feature.json` under `public` when it has one.

## Rules and what enforces them

| Rule | Enforced by |
| --- | --- |
| New `src/` files are `.ts` or `.tsx`, imported by their real name (`./api.ts`), as Node and Vite resolve it. Convert bottom-up: `.tsx` sees a `memo` or `forwardRef` part still in `.jsx` as taking no props | `npm run typecheck` |
| Synced data takes its type from the root `shared/` folder (from a file in `src/pages/<area>/`: `import type { Issue, Synced } from '../../../../shared/index.ts'`), never from a shape written again in the area. A field the type marks optional can be missing on a record another writer made, so read it with a fallback | `npm run typecheck`; `SYNCED` in `src/lib/remote/keys.ts` is typed by the same map |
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

## Reference material

- `app/scripts/linear-spec.json`: the reference's measured sizes, gaps, fonts and colours for every screen part, with the classes they apply to in `app/scripts/linear-roles.json`.
- `docs/LINEAR-GRID-AND-RATIOS.md`: the same values written up, with the grid and ratios behind them.
- The parity lane (`node ci/dev.mjs remote parity`) holds the app to them and names each part that is off.
