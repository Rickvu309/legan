# Legan verification harness

How Legan checks that its design system and app screens stay correct, on brand and close to Linear. There are three layers. Each one catches what the layer before it can't.

| Layer | What it reads | Scripts | Speed |
| --- | --- | --- | --- |
| 1. Static harness and lint rules | Source files in `app/src/` | `check-tokens.mjs`, `check-icons.mjs`, `check-harness.mjs` | Under 1s |
| 2. Runtime and visual parity | A built app or Storybook in a real browser | `check-ui.mjs`, `check-stories.mjs`, `check-linear-parity.mjs` (planned) | Minutes |
| 3. Brand and domain adaptation contract | People, helped by layers 1 and 2 | Review against Linear and the glossaries | Judgment |

Every script lives in `app/scripts/`, needs no npm packages beyond the app's own, and exits non-zero when it fails. Run them from `app/`.

Rules come from [app/AGENTS.md](../app/AGENTS.md), [the design system README](../app/src/design-system/README.md), [the design system glossary](../app/src/design-system/GLOSSARY.md) and [the work management glossary](../app/src/pages/GLOSSARY.md). If this handbook and those files disagree, those files win. Fix this handbook.

---

## Layer 1: Static harness and lint rules

These scripts read source text. They run in under a second and need no build or browser, so run them first and run them often.

### `check-tokens.mjs` (`npm run check:tokens`)

**Rule: every `var(--token)` names a token that exists.**

An undefined custom property renders nothing, and the browser gives no warning. The script collects every definition (`--name:` in CSS, `'--name':` in a style object, `setProperty('--name')`) and every `var(--name)` use, then lists each use that has no definition.

```css
/* Bad: --hover-a was renamed, so this background renders nothing */
.row:hover { background: var(--hover-a); }

/* Good */
.row:hover { background: var(--hover-row); }
```

### `check-icons.mjs` (`npm run check:icons`)

**Rule: one drawing has one name, and one name has one drawing.**

The script reads `src/design-system/icons/icons.js` and every `registerIcons({...})` call. It fails if one name is defined twice, or if two names draw the same SVG. An icon two areas use lives in `icons.js` under a plain name (`file`, `teams`). A page registers only its own icons, with its page prefix (`il`, `org`, `s`).

```js
// Bad: a page re-registers the shared mail glyph under a new name
registerIcons({ libMail: '<svg …same path as mail…>' })

// Good: use the shared name
<Icon name="mail" />
```

### `check-harness.mjs` (`node scripts/check-harness.mjs`)

This is the design system and UX lint suite. It has 16 rules, uses plain Node ESM with no dependencies, and runs in about 0.4s.

```
node scripts/check-harness.mjs                     errors fail (exit 1), warnings print
node scripts/check-harness.mjs --strict            warnings fail too
node scripts/check-harness.mjs --rule <id>         run one rule (repeatable)
node scripts/check-harness.mjs --list              every rule, its severity and why it exists
node scripts/check-harness.mjs --json              machine-readable findings
node scripts/check-harness.mjs --root <app copy>   lint another copy of the app (used to test the rules)
```

Each finding prints as `file:line  severity  rule-id  message`. A summary of counts per rule follows, then a final line with the totals:

```
src/design-system/layout/Sidebar/Sidebar.css:15  error    css/no-raw-hover-color  .side-section:active { background: rgba(0, 0, 0, .06) } uses a raw color …
check-harness: failed (14 rules, 2 error(s), 16 warning(s))
```

**Severity.** An `error` fails the run. A `warning` prints but fails only under `--strict`. Two findings are warnings by default: a story file without a `Playground`, and `stories/accessible-queries`. Both are real departures from the README, but some existing stories still have them. Use `--strict` before a release, and once the backlog is cleared.

#### `brand/no-linear-blue` (error)

**Why:** Linear's indigo is Linear's brand. Legan's single accent is Legan Green (`--accent`, `#288164`). This rule flags `#5e6ad2`, `#5e6bd2`, `#6e7bf2`, `#4e5ac0` and `rgb(94, 106, 210)` anywhere in `src/`, in any case.

**Allowed on purpose:** `docs/DomainModel.mdx` (the Linear to Legan mapping) and the removed line of the DiffView example in `styleguide/Styleguide.jsx` (`type: 'remove'`), which shows the old accent being replaced.

```css
/* Bad */
.tab[aria-selected=true] { color: #5E6AD2; }
/* Good */
.tab[aria-selected=true] { color: var(--accent); }
```

#### `brand/no-workbench-copy` (error)

**Why:** Linear's Workbench is called **Work** in Legan. The rule reads string literals and JSX text in `src/design-system/`, `src/pages/`, `src/shell/` and `src/styleguide/`, ignoring comments.

**Not copy, so not flagged:** the route `'/workbench'`, the icon name `'railWorkbench'`, module paths (`'./Workbench.jsx'`), identifiers (`function Workbench`, `<Workbench />`), and the mapping tables in `DomainModel.mdx`.

```jsx
// Bad
<Tooltip label="Open Workbench" />
// Good
<Tooltip label="Open Work" />
{ id: 'workbench', icon: 'railWorkbench', label: 'Work', to: '/workbench' }
```

#### `copy/no-em-dash` (error)

**Why:** app/AGENTS.md says copy is short, in sentence case, with no em dashes. The rule flags `—` in code and copy in `src/design-system/**/*.{js,jsx,mdx}`. Code comments (`//`, `/* */`, `{/* */}`) may use em dashes.

```jsx
// Bad
<EmptyState title="No issues — yet" />
// Good
<EmptyState title="No issues yet" />
```

#### `ds/entry-only-imports` (error)

**Why:** pages import UI only from the design system entry. The entry is the public API, and its import order is the CSS cascade order. A deep import skips both. The rule flags any file in `src/pages/` that imports from `design-system/{components,layout,overlays,icons,hooks,foundations,tokens,provider}/…`.

```js
// Bad
import { Menu } from '../../design-system/overlays/Menu/Menu.jsx'
// Good
import { Menu } from '../../design-system'
```

#### `ds/no-app-imports` (error)

**Why:** `src/design-system/` is an extractable atomic UI package. If any atom or organism imports app state (`src/lib/store.js`), routes, shell or pages, the design system cannot be reused or tested in isolation. Workspace entities (people, agent, labels, theme) enter through `<DesignSystemProvider>`.

```js
// Bad (inside src/design-system/)
import { useStore } from '../../../../lib/store.js'
// Good
import { useDesignSystem } from '../../../provider/DesignSystemProvider.jsx'
```

#### `ds/no-raw-hex-in-css` (error)

**Why:** every color in design-system component CSS must flow through semantic tokens in `tokens/tokens.css` so Light and Dark themes (`[data-theme="dark"]`) work automatically with zero hardcoded swatches. Raw hex values outside `tokens/tokens.css` break theming.

```css
/* Bad */
.btn.primary { color: #fff; }
/* Good */
.btn.primary { color: var(--on-accent); }
```

#### `ds/complete-part-trio` (error)

**Why:** a part is one folder, `Name.jsx` + `Name.css` + `Name.stories.jsx`, so it is styled, documented and tested in one place (README, "Adding a part"). The rule checks every folder in `components/<group>/*`, `layout/*` and `overlays/*`. It reports:

- A folder with neither a `.jsx` nor a `.css` entry.
- A folder with no `*.stories.jsx`. The story file may have another name, such as `OverlayHost/Toast.stories.jsx`.
- A part with no CSS file that uses class names no design system CSS defines. A part drawn only with SVG and shared classes, such as `Status`, `Priority` or `LeganLogo`, needs no CSS file.
- A `.jsx` that imports `./X.css` when that file does not exist.

A CSS-only part such as `Input` (`Input.css` + `Input.stories.jsx`) is valid.

#### `ds/exported-from-index` (error)

**Why:** pages can't use a part that `src/design-system/index.js` does not export. That part also drifts out of the styleguide. Every non-story `.jsx`/`.js` in a part folder must be referenced from `index.js`. In a CSS-only part, the entry must import the CSS.

```js
// index.js
export { Banner } from './components/feedback/Banner/Banner.jsx'
import './components/forms/Input/Input.css'   // CSS-only part
```

#### `ds/glossary-names` (error)

**Why:** GLOSSARY.md fixes the names: `Tooltip` not `Tip`, `EmptyState` not `Empty`, `LeganLogo` not `Vessel`, `--hover-row` and `--hover-control` not `--hover-a` and `--hover-b`. The rule flags:

- Exports of `Tip`, `Empty` or `Vessel` from design system modules.
- Imports of those names in design system files, or in page files from the design system.
- Any `--hover-a` or `--hover-b` in design system CSS, JS or MDX.

A story named `Empty` (`export const Empty = { args: { data: [] } }`) is the empty state of a part, not an old part name, so the rule allows it.

#### `css/no-raw-hover-color` (error)

**Why:** hover and press colors come from tokens. Then a hover always reads darker than the surface under it, on any surface. The rule checks color properties (`background`, `color`, `border-*`, `outline`, `box-shadow`, `fill`, `stroke`) in `src/design-system/**/*.css` rules whose selector has `:hover` or `:active`.

**Allowed:** `var(--hover-row)`, `var(--hover-control)`, `var(--hover-raised)`, `var(--press)`, any other token, `color-mix(in srgb, var(--surface), #0D1016 7%)` (raw ink mixed with a surface token, for an opaque control on a tinted row), and `color: #fff` on filled buttons.

```css
/* Bad */
.side-section:active { background: rgba(0, 0, 0, .06); }
.btn.secondary:hover { background: #F0F0F1; }
/* Good */
.side-section:active { background: var(--press); }
.btn.secondary:hover { background: var(--hover-raised); }
.icon-btn.tinted:hover { background: color-mix(in srgb, var(--panel), #0D1016 6%); }
```

#### `css/no-bare-focus-outline` (error)

**Why:** the focus ring is 1px and shows only after Tab or arrow-key navigation, never on click. `overlays/modality.js` sets `html[data-focus=key]` on navigation keys and clears it on `pointerdown`. A plain `:focus { outline }` flashes a ring on every click. The rule flags a selector with `:focus` (not `:focus-visible` or `:focus-within`) that sets a visible outline without `[data-focus=key]`.

Input fields may show a focus state on click (`.input:focus { box-shadow: inset 0 0 0 1px var(--accent) }`). That is a field edge, not an outline, so the rule allows it.

```css
/* Bad */
.board-card:focus { outline: 1px solid var(--accent); }
/* Good: base.css draws the ring; parts only adjust offset */
[data-focus=key] .board-card.interactive:focus-visible { outline-offset: 1px; }
```

#### `css/motion-duration-cap` (error)

**Why:** Linear motion is snappy. Interactive motion stays under 320ms (`--duration-drawer` is the ceiling), and the hard cap is **350ms**. The rule reads `transition`, `transition-duration`, `animation` and `animation-duration` in `src/design-system/**/*.css`. It resolves `var(--duration-*)` from `tokens.css` and checks each comma-separated item. In a shorthand, the first time value is the duration and the second is the delay.

**Exempt:** `infinite` ambient loops (skeleton pulse, spinner, running ring), `@keyframes` bodies, and the showcase surfaces `docs/` and `foundations/MotionLab.css`, which animate slowly on purpose so the curve can be seen.

```css
/* Bad */
.toast { transition: opacity .4s ease, transform .4s ease; }
/* Good */
.toast { transition: opacity .2s var(--ease-out), transform .2s var(--ease-out); }
.skel { animation: skel-pulse 1.6s var(--ease-in-out) infinite; }   /* ambient */
```

#### `css/no-global-class-collision` (error)

**Why:** shared classes are defined once, by their owner. A top-level redefinition elsewhere restyles that class on every screen (`.ghost` and `.side` broke things this way once). The rule checks every CSS file in `src/`, pages included. It flags a selector that is only a reserved class, optionally with pseudo-classes or attributes, and no other class or combinator, in any file except the owner. Files in `foundations/` may add shared interaction states.

| Class | Owner |
| --- | --- |
| `.btn` | `components/actions/Button/Button.css` |
| `.icon-btn` | `components/actions/IconButton/IconButton.css` |
| `.chip` | `components/data-display/Chip/Chip.css` |
| `.side` | `layout/Sidebar/Sidebar.css` |
| `.panel` | `layout/Panel/Panel.css` |
| `.row`, `.group-head` | `layout/List/List.css` |
| `.popover` | `overlays/Popover/Popover.css` |
| `.menu` | `overlays/Menu/Menu.css` |
| `.dialog` | `overlays/Dialog/Dialog.css` |
| `.toast` | `overlays/OverlayHost/OverlayHost.css` |
| `.tip` | `overlays/Tooltip/Tooltip.css` |
| `.halo` | `foundations/utilities.css` |

```css
/* Bad: in pages/issue/issue.css, restyles every popover in the app */
.popover { padding: 0; }
/* Good: compound with an own, prefixed class */
.popover.lm { padding: 0; }
.il-chips .chip { … }   /* scoped by a parent, also fine */
```

#### `icons/valid-icon-references` (error)

**Why:** an icon name nothing defines renders an empty box. Design system parts must use only shared icons. The rule collects names from `icons/icons.js` and from any `registerIcons` call in the design system. It then checks every static reference in design system code: `<Icon name="x" />`, `icon="x"`, and `icon: 'x'` or `fieldIcon: 'x'` in data tables and story args. Dynamic names such as `name={s.icon}` are covered through their data tables. In pages, `check:ui` missing-icon covers them at runtime.

```jsx
// Bad: page-only icon used inside a shared part
<Icon name="ilBoardCaret" />
// Good
<Icon name="caretDown" />
```

#### `stories/csf3-structure` (error, warning for a missing Playground)

**Why:** every part story file is CSF3, with a default export that has a `title`, then a `Playground` story with every prop on controls, then one story per state (README, "Storybook"). The rule accepts `export default { … }` and `const meta = { … }; export default meta`. A missing default export or `title` is an error. A missing `Playground` is a warning, and an error under `--strict`. `Foundations/*`, `Introduction/*` and `Docs/*` specimen stories need no `Playground`.

```jsx
export default { title: 'Components/Actions/Button', component: Button, args: { children: 'Save' } }
export const Playground = {}
export const Primary = { args: { kind: 'primary' } }
```

#### `stories/accessible-queries` (warning)

**Why:** `play` tests query the way a user finds things: by role, label or text through `within(canvasElement)`. A class selector still passes when the part has no accessible name. The rule flags `.querySelector`, `.querySelectorAll`, `.getElementsByClassName`, `.getElementsByTagName` and `.getElementById` inside `play` functions.

```jsx
// Bad
play: async ({ canvasElement }) => { expect(canvasElement.querySelector('.collapse')).not.toHaveAttribute('data-open') }
// Good
play: async ({ canvasElement }) => {
  const c = within(canvasElement)
  await userEvent.click(c.getByRole('button', { name: /Hide details/ }))
  await waitFor(() => expect(c.queryByText(/Announce the Q1 launch/)).not.toBeVisible())
}
```

#### `harness/exception-registry` (error)

The `EXCEPTIONS` registry is checked too. An entry with a field missing, a bad date, an unknown rule, or a date in the past is an error. An entry that matches nothing is a warning: remove it.

---

## Layer 2: Runtime and visual parity harness

Static rules can't see computed styles, stacking, layout or behaviour. This layer builds the app or Storybook and drives it in a real browser with `agent-browser`, at **1440×900**, the size of every design reference in `app/ref/png/`.

### `check-ui.mjs` (`npm run check:ui`)

This script builds the app to `/tmp/legan-check-ui` and opens every main route signed in (`?in#/issues`, `/team/mkt/issues?view=board`, `/issue/MKT-1`, `/documents`, `/settings/labels`, `/design-system`, …). On each route it runs these checks:

| Check | Rule | Fails on (regression it was written for) |
| --- | --- | --- |
| `hover-contrast` | A hover background reads darker than the surface under it, by at least 0.012 luminance. A hovered control still stands out from its hovered row. A selected or current item may keep its color on hover but never gets lighter. | `.il-chips:hover .il-chip { background: var(--hover-raised) }` |
| `nested-hover` | A small control (24px or less) inside a hoverable row or link changes only its color on hover. The row carries the background. | `.nav-twisty:hover { background: var(--hover-control) }` |
| `edge` | A control sits 2px or more inside the rounded surface (radius 6px or more) that holds it. Place it with the surface's padding, never a negative margin. | `.list-add { margin-right: -13px }` |
| `missing-icon` | Every rendered `span.ico` has a drawing. | A renamed `railSettingsOld` |
| `centered` | An icon-only round control keeps its icon within 1px of center. Scope parent rules with `>`. | `.list-head .ico { margin-right: 10px }` |
| Document round trip | A long edit survives the page breaks in Layout view, zoom does not change pagination, and Reading keeps the latest edit. | Lost text at a page break |

**Linear behaviour the runtime layer guards:**

- **Keyboard modality.** `html[data-focus=key]` exists only after Tab or arrow keys. `html[data-input=key|pointer]` tracks the last input. A layer opened from the keyboard renders with `data-instant` and skips its entrance animation (Popover, Dialog, CommandMenu, ShortcutSheet). Pointer presses never show the focus ring.
- **Popover anchoring.** `place()` in `overlays/Popover/Popover.jsx` aligns the popover edge to its trigger with a **4px gap** (`gap = 4`). It flips above the trigger when there's no room below, and it keeps 8px from the viewport edge.
- **Menus.** Rows are 32px, typing filters the list, Esc closes the top layer, Enter confirms and arrow keys move.
- **Layout.** At 1440×900 the frame is Rail (48px) + Sidebar (218px default, resizable, hideable with `[`) + Panel (8px inset, `--r-panel` 12px). Compare positions, sizes, type and colors against `ref/dump/<code>.txt` and `ref/png/<code>.png`.

Exceptions to a `check:ui` rule go in `EXCEPTIONS` in `scripts/check-ui.mjs`: `{ check, match, reason, expires, approvedBy }`.

### `check-stories.mjs` (`npm run test:stories`)

This builds Storybook into `storybook-static/` and serves it locally on port 6007. It opens every story at 1440×900 and remounts it while it listens on the preview channel. The run fails if any story throws while rendering, any `play` test fails, or any story takes longer than 10s.

### `check-linear-parity.mjs` (planned, not yet in `app/scripts/`)

This script is planned and does not exist yet. It will compare each screen to its Linear reference by numbers, not by eye:

- Element boxes from `ref/dump/<code>.txt` against the rendered DOM at 1440×900, within ±1px for position and size.
- Linear grid ratios: the Rail/Sidebar/Panel split, 44px list rows, 36px group heads, 32px menu rows and the 28px md control height.
- Type: size, weight and color per text role.
- Popover gap (4px) and edge alignment, measured after opening each menu trigger.
- Motion timing: computed `transition-duration` of 320ms or less on every interactive element.

Until it lands, follow the screenshot comparison in app/AGENTS.md ("Checking your work").

---

## Layer 3: Brand and domain adaptation contract

**Linear is the source of truth.** Layout, density, interaction, motion, keyboard behaviour and the domain model (Workspace, Team, Issue, Project, Initiative, Document) follow Linear. When in doubt, do what Linear does.

**Legan changes exactly three things:**

| Linear | Legan | Enforced by |
| --- | --- | --- |
| Linear logo | **Legan logo** (`LeganLogo`, never `Vessel`) | `ds/glossary-names`; review |
| Workbench | **Work** (rail label, page title, copy; the route stays `/workbench` and the icon stays `railWorkbench`) | `brand/no-workbench-copy` |
| Linear Blue `#5E6AD2` | **Legan Green** `#288164` (`--accent`; `--accent-hover` `#207056`; `--selected` `#DDEAE5`) | `brand/no-linear-blue`, `check:tokens` |

Anything else that differs from Linear is a bug, unless app/AGENTS.md or a design-system ADR (`src/design-system/docs/adr/`) records the decision. Names follow the glossaries: [design system](../app/src/design-system/GLOSSARY.md) for parts and states, [work management](../app/src/pages/GLOSSARY.md) for the domain, and [the glossary map](../GLOSSARY-MAP.md) for where each term lives.

---

## Exception policy

Fix the code first. If a rule must bend, use an exception, and only an exception: never weaken a rule, skip a file in the script, or comment out a check.

An exception lives in the `EXCEPTIONS` array of the script that owns the rule (`check-harness.mjs` or `check-ui.mjs`). It has all of these fields:

```js
const EXCEPTIONS = [
  {
    rule: 'css/motion-duration-cap',                               // check-ui.mjs uses `check`
    file: 'src/design-system/overlays/OverlayHost/OverlayHost.css', // check-ui.mjs uses `match` (selector)
    match: '.toast',                                                // optional: substring of the finding
    reason: '<why the code is right, with the Linear reference or screen code>',
    expires: '<YYYY-MM-DD, at most one quarter ahead>',
    approvedBy: '<design system owner, never the author>',
  },
]
```

- **Reason:** why the code is right and the rule is wrong here, with evidence (a Linear reference, a design screen code).
- **Expiry:** a date in at most one quarter. On that date the exception stops applying and the harness reports it as an error, so it is either fixed or approved again.
- **Approver:** a named person other than the author. An agent can't approve its own exception.
- An exception that matches nothing is reported, and you should remove it.

---

## Pre-deploy checklist for https://legan.app

Storybook is the deliverable. Deployment is manual from `main`, with no CI and no pull requests (see [AGENTS.md](../AGENTS.md)). Run each step from `app/` in this order, and stop at the first failure.

1. **Sync.** `git pull --ff-only origin main`, then check that `git status` shows only the changes you mean to ship.
2. **Static harness.** These take under 2s together:
   ```
   npm run check:tokens
   npm run check:icons
   node scripts/check-harness.mjs --strict
   ```
   Every command must exit 0. If `--strict` fails on warnings you did not add, at least `node scripts/check-harness.mjs` must exit 0. List the remaining warnings in the commit message.
3. **Runtime harness.**
   ```
   npm run check:ui
   npm run test:stories
   ```
   `check:ui` must print `check-ui: ok`, and `test:stories` must print `N/N stories passed`.
4. **Look at it.** Run `npm run storybook`. Open Introduction, a changed part's Playground, and the Pages story for every screen you touched. Check the exact state the user will see (hover, open menu, selected row, empty state) against `ref/png/<code>.png` at 1440×900.
5. **Brand pass.** Check for the Legan logo only, "Work" (never "Workbench") in visible copy, and Legan Green as the only accent, with no indigo anywhere.
6. **Exceptions.** In `check-harness.mjs` and `check-ui.mjs`, no exception is expired or near expiry without a plan, and each one has a reason and an approver.
7. **Commit and push.** Commit to `main` with a message that says what changed and how it was checked, then run `git push origin main`.
8. **Deploy.** Run `npm run deploy`. It builds `storybook-static/` and runs `wrangler deploy` with `wrangler.jsonc` (custom domain `legan.app`).
9. **Verify live.** Open https://legan.app. Load Introduction and one story from each section (Foundations, Components, Layout, Overlays, Pages). Confirm the new change is there, and that the browser console shows no errors.

The demo app (`npm run demo`) and the offline HTML exports stay local and are never deployed.
