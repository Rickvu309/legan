# Legan verification harness

How Legan checks that its design system and app screens stay correct, on brand and close to Linear. There are three layers. Each one catches what the layer before it can't.

| Layer | What it reads | Scripts | Speed |
| --- | --- | --- | --- |
| 1. Static harness and lint rules | Source files in `app/src/` | `check-tokens.mjs`, `check-icons.mjs`, `check-harness.mjs` | Seconds |
| 2. Runtime and visual parity | A built app or Storybook in a real browser | `check-ui.mjs`, `check-stories.mjs`, `check-linear-parity.mjs` | Minutes |
| 3. Brand and domain adaptation contract | People, helped by layers 1 and 2 | Review against Linear and the glossaries | Judgment |

Every script lives in `app/scripts/`, needs no npm packages beyond the app's own, and exits non-zero when it fails. Run them from `app/`.

Rules come from [app/AGENTS.md](../app/AGENTS.md), [the design system README](../app/src/design-system/README.md), [the design system glossary](../app/src/design-system/GLOSSARY.md) and [the work management glossary](../app/src/pages/GLOSSARY.md). If this handbook and those files disagree, those files win. Fix this handbook.

---

## Layer 1: Static harness and lint rules

These scripts read source text. Run them before the build. They need no browser. Use `npm run test:contracts` to test the checks themselves with valid and invalid fixtures.

### `check-tokens.mjs` (`npm run check:tokens`)

**Rule: every `var(--token)` names a token that exists.**

An undefined custom property renders nothing, and the browser gives no warning. The script collects every definition (`--name:` in CSS, `'--name':` in a style object, `setProperty('--name')`) and every `var(--name)` use, then lists each use that has no definition. Design system references need a definition inside the system. The theme check also reports cyclic aliases and differences between light and dark color roles.

[Text and surface roles](../app/src/design-system/tokens/contrast.ts) list the pairs for regular text. The script resolves aliases in each theme and tests opaque six-digit colors against a 4.5:1 minimum before rounding. The Contrast story in Foundations → Color uses the same pairs and reads the active theme from the browser. Check overlays, imagery and user content separately.

```css
/* Bad: --hover-a was renamed, so this background renders nothing */
.row:hover { background: var(--hover-a); }

/* Good */
.row:hover { background: var(--hover-row); }
```

### `check-icons.mjs` (`npm run check:icons`)

**Rule: one drawing has one name, and one name has one drawing.**

The script reads `src/design-system/icons/icons.ts` and every `registerIcons({...})` call. It fails if one name is defined twice, or if two names draw the same SVG. An icon two areas use lives in `icons.js` under a plain name (`file`, `teams`). A page registers only its own icons, with its page prefix (`il`, `org`, `s`).

```js
// Bad: a page re-registers the shared mail glyph under a new name
registerIcons({ libMail: '<svg …same path as mail…>' })

// Good: use the shared name
<Icon name="mail" />
```

### `check-harness.mjs` (`node scripts/check-harness.mjs`)

The suite uses the Babel parser to check imports, JSX and Storybook declarations. Use `--list` to see all current rules.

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
check-harness: failed (20 rules, 2 error(s), 0 warning(s))
```

**Severity.** An `error` fails the run. A `warning` prints but fails only under `--strict`. Two findings are warnings by default: a story file without a `Playground`, and `stories/accessible-queries`. Use `--strict` to keep the warning count at zero.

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

#### `copy/no-em-dash` and `copy/no-middle-dot` (error)

Keep sentences short. Separate related metadata with layout spacing, use commas in inline lists and write a second sentence when it helps. Both rules check the application and Storybook, including copyable examples, MDX pages and HTML entities.

```jsx
<EmptyState title="No issues yet" />
<Inline gap={3}><Text>Marketing</Text><Text tone="muted">4 members</Text></Inline>
```

#### `ds/entry-only-imports` (error)

**Why:** pages import UI only from the design system entry. The entry is the public API, and its import order is the CSS cascade order. A deep import skips both. The rule checks application code, including the shell and sign-in. The sign-in screens in `src/auth/` import from `design-system/signin.js` instead, a smaller entry with only the parts they draw, so `/login` does not download the whole design system; it keeps the entry's CSS order. The local styleguide can also import documentation examples.

```js
// Bad
import { Menu } from '../../design-system/overlays/Menu/Menu.tsx'
// Good
import { Menu } from '../../design-system'
```

#### `ds/no-app-imports` (error)

**Why:** `src/design-system/` is an extractable atomic UI package. If any atom or organism imports app state (`src/lib/store.ts`), routes, shell or pages, the design system cannot be reused or tested in isolation. Workspace entities (people, agent, labels, theme) enter through `<DesignSystemProvider>`.

```js
// Bad (inside src/design-system/)
import { useStore } from '../../../../lib/store.js'
// Good
import { useDesignSystem } from '../../../provider/DesignSystemProvider.tsx'
```

#### `ds/atomic-layers` (error)

A literal story title declares the layer for a component folder. The first segment is Atoms, Molecules, Organisms or Templates. Templates live in `templates/`. Runtime code may use lower layers and peers if the graph stays acyclic. A part imports implementations directly. Importing the public entry, documentation or a story from a runtime part is an error.

For example, IssueRow can import Row and Row can import Checkbox. A Checkbox that imports IssueRow would pull a complete work item into every selection control. Pass content into the smaller part or compose both parts at a higher layer.

#### `ds/reuse-controls` (error)

Use Input or Textarea for text entry. The `bare` option keeps the native editing behavior when the surrounding component draws the field. File, range, color and hidden inputs remain native. A native element in application code cannot claim a shared class such as `btn` or `row` to imitate the matching component.

#### `ds/no-raw-hex-in-css` (error)

The rule checks CSS throughout `src/` for literal colors outside `tokens/tokens.css`. It covers hex and color functions such as `rgb()`, `hsl()` and `oklch()`, along with black and white keywords. Use a role defined for both themes.

```css
/* Bad */
.btn.primary { color: #fff; }
/* Good */
.btn.primary { color: var(--on-accent); }
```

#### `ds/complete-part-trio` (error)

**Why:** a part is one folder, `Name.jsx` + `Name.css` + `Name.stories.jsx`, so it is styled, documented and tested in one place (README, "Adding a part"). The rule checks every folder in `components/<group>/*`, `layout/*`, `overlays/*` and `templates/*`. It reports:

- A folder with neither a `.jsx` nor a `.css` entry.
- A folder with no `*.stories.jsx`. The story file may have another name, such as `OverlayHost/Toast.stories.jsx`.
- A part with no CSS file that uses class names no design system CSS defines. A part drawn only with SVG and shared classes, such as `Status`, `Priority` or `LeganLogo`, needs no CSS file.
- A `.jsx` that imports `./X.css` when that file does not exist.

The shared Input and Textarea implementations live together with their styles and stories.

#### `ds/exported-from-index` (error)

**Why:** pages can't use a part that `src/design-system/index.ts` does not export. That part also drifts out of the styleguide. Every non-story `.jsx`/`.js` in a part folder must be referenced from `index.js`. In a CSS-only part, the entry must import the CSS.

```js
// index.js
export { Banner } from './components/feedback/Banner/Banner.tsx'
import './components/forms/Input/Input.css'   // CSS-only part
```

#### `ds/glossary-names` (error)

**Why:** GLOSSARY.md fixes the names: `Tooltip` not `Tip`, `EmptyState` not `Empty`, `LeganLogo` not `Vessel`, `--hover-row` and `--hover-control` not `--hover-a` and `--hover-b`. The rule flags:

- Exports of `Tip`, `Empty` or `Vessel` from design system modules.
- Imports of those names in design system files, or in page files from the design system.
- Any `--hover-a` or `--hover-b` in design system CSS, JS or MDX.

A story named `Empty` (`export const Empty = { args: { data: [] } }`) is the empty state of a part, not an old part name, so the rule allows it.

**Where the craft rules look.** `css/no-raw-hover-color`, `css/no-bare-focus-outline`, `css/motion-duration-cap` and `icons/valid-icon-references` check the design system and also every file in `src/pages/` and `src/shell/`. A page cannot get around a design-system rule by restyling a part in its own CSS. `routing/no-raw-hash-links` checks `src/pages/` and `src/shell/`.

#### `css/no-raw-hover-color` (error)

**Why:** hover and press colors come from tokens. Then a hover always reads darker than the surface under it, on any surface. The rule checks color properties (`background`, `color`, `border-*`, `outline`, `box-shadow`, `fill`, `stroke`) in rules whose selector has `:hover` or `:active`.

**Allowed:** `var(--hover-row)`, `var(--hover-control)`, `var(--hover-raised)`, `var(--press)`, any other token, `color-mix(in srgb, var(--surface), var(--ink) 7%)` for an opaque control on a tinted row, and `color: var(--on-accent)` on primary buttons.

```css
/* Bad */
.side-section:active { background: rgba(0, 0, 0, .06); }
.btn.secondary:hover { background: #F0F0F1; }
/* Good */
.side-section:active { background: var(--press); }
.btn.secondary:hover { background: var(--hover-raised); }
.icon-btn.tinted:hover { background: color-mix(in srgb, var(--panel), var(--ink) 6%); }
```

#### `css/no-bare-focus-outline` (error)

**Why:** the focus ring is 1px and shows only after Tab or arrow-key navigation, never on click. `overlays/modality.ts` sets `html[data-focus=key]` on navigation keys and clears it on `pointerdown`. A plain `:focus { outline }` flashes a ring on every click. The rule flags a selector with `:focus` (not `:focus-visible` or `:focus-within`) that sets a visible outline without `[data-focus=key]`.

Input fields may show a focus state on click (`.input:focus { box-shadow: inset 0 0 0 1px var(--accent) }`). That is a field edge, not an outline, so the rule allows it.

```css
/* Bad */
.board-card:focus { outline: 1px solid var(--accent); }
/* Good: base.css draws the ring; parts only adjust offset */
[data-focus=key] .board-card.interactive:focus-visible { outline-offset: 1px; }
```

#### `css/motion-duration-cap` (error)

**Why:** Linear motion is snappy. Interactive motion stays under 320ms (`--duration-drawer` is the ceiling), and the hard cap is **350ms**. The rule reads `transition`, `transition-duration`, `animation` and `animation-duration` in design-system, page and shell CSS. It resolves `var(--duration-*)` from `tokens.css` and checks each comma-separated item. In a shorthand, the first time value is the duration and the second is the delay.

**Exempt:** `infinite` ambient loops (skeleton pulse, spinner, running ring), `@keyframes` bodies, and the showcase surfaces `docs/` and `foundations/MotionLab.css`, which animate slowly on purpose so the curve can be seen.

```css
/* Bad */
.toast { transition: opacity .4s ease, transform .4s ease; }
/* Good */
.toast { transition: opacity .2s var(--ease-out), transform .2s var(--ease-out); }
.skel { animation: skel-pulse 1.6s var(--ease-in-out) infinite; }   /* ambient */
```

#### Motion rules with a list that can only shrink (error)

**Why:** motion reads from the tokens (`--duration-*`, `--speed-*`, `--ease-*`, and `design-system/foundations/motion.ts` in JS), names its curve, lights a highlight at once, never animates layout, and plays an entrance only for what arrives. These rules came after many raw values were already on main. Each hit already there sits in `app/scripts/motion-todo.txt`, one line per hit, `<rule> | <file> | <what>`, sorted. A new hit fails at once. A listed hit that is fixed does not fail: `check:harness` prints one `stale` line per entry and a count, and `npm --prefix app run check:harness -- --prune` rewrites the list without them, so PRs that fix hits in parallel never turn main red. `scripts/motion-rules.test.mjs` caps each rule's count at its first size, so a new hit cannot be listed instead of fixed, and a line added to the list shows in the diff. An entry is keyed on the file and the offending value only: the declaration (`transition: background .12s`), the `@keyframes` name, or the matched JS fragment (`keys="Ctrl F"`, `useExit(160)`, `cubic-bezier(.23, 1, .32, 1)`). Renaming a selector or a label next to it neither frees the entry nor flags it again. Two equal hits in one file are two equal lines. Changing the offending value without fixing it changes its key, and it fails as new.

`check-harness.mjs` runs them over design-system, page and shell code with the showcase exemptions of `css/motion-duration-cap` (`docs/`, `foundations/MotionLab.*`). `legan-ds audit` runs the per-declaration ones on the files it is given, and skips listed hits.

| Rule | Fails on |
| --- | --- |
| `css/motion-token-only` | a `transition` or `animation` (or their `-duration`, `-delay`, `-timing-function`) with a time other than `0s`, or a `cubic-bezier(` literal. Infinite loops and `@keyframes` bodies are exempt |
| `css/motion-explicit-easing` | a `transition` item with no timing function, or `ease` |
| `css/highlight-in-zero` | on an element with a `:hover` or `:active` rule, a `background` or `color` transition not on `var(--speed-highlight-out)`, and its `:hover` rule without `var(--speed-highlight-in)` |
| `css/no-layout-transition` | a transition or `@keyframes` on `width`, `height`, `min-*`, `max-*`, `margin*`, `padding*`, `top`, `right`, `bottom`, `left`, `inset*`, `grid-template-*`, `flex-basis` or `gap` |
| `css/no-transition-all` | `transition: all`, a transition item with no property, or `transition-property: all` |
| `css/no-unused-keyframes` | a `@keyframes` that no CSS `animation` plays and no JS string names |
| `css/no-duplicate-keyframes` | a `@keyframes` whose body equals an earlier one's (by name order) |
| `css/enter-needs-exit` | `.popover`, `.hcard`, `.dialog`, `.ap`, `.side-peek`, `.cmdm` or `.selbar` with an entrance animation, when no component beside its CSS calls `useExit` or `exitGhost` |
| `css/reduced-motion-opacity-only` | under `prefers-reduced-motion: reduce`, a transition or a time-based animation on anything but `opacity`, `color` or `background-color`. Scroll-driven animations are exempt |
| `css/entrance-on-arrival` | in `pages/`, an `as-enter`, `enter`, `rise`, `pop` or `fade` animation on a selector without `.arrived`, a `*-new` class or an overlay class |
| `css/shimmer-owner` | outside `design-system/foundations/`, `background-clip: text` with an animation |
| `js/motion-token-only` | a number as `duration` or `delay` in `.animate(`, `useExit(`, `exitGhost(` or `useFlip(`, a number as their default duration, or a `cubic-bezier(` string, outside `foundations/motion.ts` |
| `js/thread-scroll-owner` | `scrollIntoView(` or `scrollTop =` in `pages/assist/chat.jsx`, `SessionView.jsx`, `AgentPanel.jsx`, `work/SessionPage.jsx` or `work/ChatPage.jsx`, outside `useFollow` |
| `js/keys-use-mod` | a `keys` prop that starts with `Ctrl` |
| `js/status-stable-key` | in `pages/assist`, an element with `role="status"` and a `key` |

```css
/* Bad */
.chip { transition: background .12s; }
.chip:hover { background: var(--hover-control); }
/* Good */
.chip { transition: background var(--speed-highlight-out) var(--ease-quad-out); }
.chip:hover { background: var(--hover-control); transition-duration: var(--speed-highlight-in); }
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
| `.scroll-fade` | `foundations/scroll-fade.css` |
| `.text-fade`, `.text-fade-block` | `foundations/scroll-fade.css` |

```css
/* Bad: in pages/issue/issue.css, restyles every popover in the app */
.popover { padding: 0; }
/* Good: compound with an own, prefixed class */
.popover.lm { padding: 0; }
.il-chips .chip { … }   /* scoped by a parent, also fine */
```

#### `css/edge-fade-owner` (error)

**Why:** a fade of the surface color drawn over the edge of a list washes out whatever sits there. If it is always on, it does so at rest: an 8px gradient under the Home sidebar header lay over the top of the selected Issues row. `.scroll-fade` in `foundations/scroll-fade.css` is the one way to fade a scroll edge. Put it on the scroll container. Its top fade shows once the list has scrolled under the edge, and its bottom fade shows while more is below. Both are driven by `@container scroll-state()`, with no animation. Set `--scroll-fade-inset` to move the top fade below a sticky header inside the scroller, `--scroll-fade-end` to turn on the bottom fade, and `--scroll-fade-bg` to the surface color.

The rule reads every CSS file in `src/` except the owner and `docs/`. It flags a `background` or `background-image` whose `linear-gradient()` mixes a surface token (`--shell`, `--panel`, `--raised`, `--paper`, `--field`, `--viewer-bar`, `--side-bg`, `--scroll-fade-bg`) with `transparent`. A rule with a negative `z-index` paints behind the content and is skipped.

```css
/* Bad: on at rest, over the first row */
.side-head::after { content: ""; position: absolute; inset: 100% 0 auto; height: 8px; background: linear-gradient(var(--side-bg, var(--shell)), transparent); }
/* Good: Sidebar.jsx puts .scroll-fade on the scroller, and the sidebar only says where its header ends */
.side:has(> .side-inner > .side-head) { --scroll-fade-inset: var(--side-head-height); }
```

#### `icons/valid-icon-references` (error)

**Why:** an icon name nothing defines renders an empty box. Design system parts must use only shared icons. The rule collects names from `icons/icons.ts` and from any `registerIcons` call in the design system. It then checks every static reference in design system code: `<Icon name="x" />`, `icon="x"`, and `icon: 'x'` or `fieldIcon: 'x'` in data tables and story args. Code in `src/pages/` and `src/shell/` is checked the same way, and may also use any name a page registers with `registerIcons` (`sOverview`, `ilBoardCaret`). Dynamic names such as `name={s.icon}` are covered through their data tables, and `check:ui` missing-icon catches the rest at runtime.

```jsx
// Bad: page-only icon used inside a shared part
<Icon name="ilBoardCaret" />
// Good
<Icon name="caretDown" />
```

#### `routing/no-raw-hash-links` (error)

**Why:** the app runs on `#/…` URLs locally and in Storybook, and on `/<workspace>/…` paths in the product. A link built by hand as `'#/' + …` works in one and breaks in the other. The rule flags an `href` in `src/pages/` or `src/shell/` whose value starts with `#/`, as a string or as the first string in an expression.

```jsx
// Bad
<a href={'#/issue/' + issue.id}>{issue.id}</a>
<Button href="#/inbox">Inbox</Button>
// Good: design-system parts resolve to through DesignSystemProvider's routeHref
<Button to="/inbox">Inbox</Button>
<IssueRow id={issue.id} title={issue.title} to={'/issue/' + issue.id} />
// Good: a plain link goes through the router
<a href={hrefTo('/issue/' + issue.id)}>{issue.id}</a>
```

`Button`, `Row`, `IssueRow`, `DocumentCard`, `SettingsRow` and `ResourceLink` take `to`. `href` still wins when both are set.

#### `channels/source-lookup` (error)

**Why:** a request reaches Legan by email, by Telegram, and later by channels this app build has never heard of. The channel is data. The channel's words live in one place, `SOURCES` in `src/lib/triage.ts`, and every screen reads them through `sourceOf(kind)`. It returns `{ id, label, icon, noun, via }` and never returns nothing. For an unknown kind it builds the words from the id ("Memo", "a Memo message", "on Memo") with a neutral icon. A screen that writes `kind === 'telegram' ? 'on Telegram' : 'by email'` calls every new channel "by email". A screen that reads `SOURCES[kind]` shows nothing for one. The rule reads the channel ids from `SOURCES`, so a new descriptor widens it on its own. Outside `src/lib/triage.ts` (stories and tests aside), it flags three things in app code: a comparison of `kind`, `channel`, `.channel` or `source.kind` to a channel id, an object keyed by a channel id that holds `label`, `icon`, `noun` or `via`, and `SOURCES[…]`. Comparing some other object's `kind` to `'email'`, such as a review kind in `pages/reviews`, is a different thing and stays legal.

```jsx
// Bad
action: c.source.kind === 'telegram' ? 'on Telegram' : 'by email'
const CHANNEL = { email: { icon: 'mail', label: 'email' }, telegram: { icon: 'telegram', label: 'Telegram' } }
const src = SOURCES[issue.source.kind]
// Good
action: sourceOf(c.source.kind).via
const src = sourceOf(issue.source.kind)
```

A setup page that needs different words or fields per channel keeps them in a table keyed by kind, like `CHANNELS` in `src/pages/settings/channels.js`, and takes the label and icon from `sourceOf`.

#### `stories/csf3-structure` (error, warning for a missing Playground)

**Why:** every part story file is CSF3, with a default export that has a `title`, then a `Playground` story with every prop on controls, then one story per state (README, "Storybook"). Use a literal title in `export default { … }` so the layer check can read it too. A missing default export or `title` is an error. A missing `Playground` is a warning, and an error under `--strict`. `Foundations/*`, `Introduction/*` and `Docs/*` specimen stories need no `Playground`.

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

#### `stories/overlay-visible-waits` (error)

**Why:** menus, popovers, dialogs and toasts enter with an animation that starts at opacity 0. `toBeVisible` fails when any ancestor's computed opacity is exactly 0, so a check made the moment overlay content appears passes or fails with frame timing: under load, the first frame of the animation can land between the part appearing and the check. The rule flags `expect(await screen.findBy…(…)).toBeVisible()` in any story, including `scripts/flows/`. It also flags a single `expect(x).toBeVisible()` or `expect(x.getBy…(…)).toBeVisible()` when `x` came from `await screen.find…` or `within(await screen.find…)` in the same story. Content found through `screen` lives in an overlay; wait for it to be visible instead.

```jsx
// Bad
await expect(await screen.findByText('No results')).toBeVisible()
// Good
await waitFor(() => expect(screen.getByText('No results')).toBeVisible())
// Bad
const menu = within(await screen.findByRole('menu', { name: 'Model' }))
await expect(menu.getByText('Claude Code')).toBeVisible()
// Good
await waitFor(() => expect(menu.getByText('Claude Code')).toBeVisible())
```

#### `harness/exception-registry` (error)

The `EXCEPTIONS` registry is checked too. An entry with a field missing, a bad date, an unknown rule, or a date in the past is an error. An entry that matches nothing is a warning: remove it.

---

## Layer 2: Runtime and visual parity harness

Static rules can't see computed styles, stacking, layout or behaviour. This layer builds the app or Storybook and drives it in a real browser over the Chrome DevTools Protocol at **1440×900**, the size every value in `app/scripts/linear-spec.json` was measured at.

### `check-ui.mjs` (`npm run check:ui`)

This script builds the app to `/tmp/legan-check-ui` and opens every main route signed in (`?in#/issues`, `/team/mkt/issues?view=board`, `/issue/MKT-1`, `/documents`, `/settings/labels`, `/design-system`, …). On each route it runs these checks:

| Check | Rule | Fails on (regression it was written for) |
| --- | --- | --- |
| `hover-contrast` | A hover background reads darker than the surface under it, by at least 0.012 luminance. A hovered control still stands out from its hovered row. A selected or current item may keep its color on hover but never gets lighter. | `.il-chips:hover .il-chip { background: var(--hover-raised) }` |
| `nested-hover` | A small control (24px or less) inside a hoverable row or link changes only its color on hover. The row carries the background. | `.nav-twisty:hover { background: var(--hover-control) }` |
| `edge` | A control sits 2px or more inside the rounded surface (radius 6px or more) that holds it. Place it with the surface's padding, never a negative margin. | `.list-add { margin-right: -13px }` |
| `missing-icon` | Every rendered `span.ico` has a drawing. | A renamed `railSettingsOld` |
| `centered` | An icon-only round control keeps its icon within 1px of center. Scope parent rules with `>`. | `.list-head .ico { margin-right: 10px }` |
| `selected-edge` | Nothing paints over a selected row at rest. For each `[aria-current]` or `[aria-selected=true]` element with a fill, a 1px strip 2px inside its top edge must match one 3px inside its bottom edge, away from its corners and content. It runs on every route in light, and on Home, Inbox, Reviews, Work and Settings in dark. | The Home sidebar header's always-on fade over the selected Issues row, and Settings' floating Help button over a selected Billing row |
| Narrow layout | At 390×844, profile fields and table controls stay within the screen. Stacked tables stay within their containers. | Unreachable actions, hidden inputs and clipped table rows |
| Mobile editors | At 390px, long Vietnamese and English titles wrap in issues, documents, projects and initiatives. Toolbar actions stay within the viewport. | A one-line editor hiding the end of a title or a toolbar squeezing its content |
| Document round trip | A long edit survives the page breaks in Layout view, zoom does not change pagination, and Reading keeps the latest edit. | Lost text at a page break |

**Linear behaviour the runtime layer guards:**

- **Keyboard modality.** `html[data-focus=key]` exists only after Tab or arrow keys. `html[data-input=key|pointer]` tracks the last input. A layer opened from the keyboard renders with `data-instant` and skips its entrance animation (Popover, Dialog, CommandMenu, ShortcutSheet). Pointer presses never show the focus ring.
- **Popover anchoring.** `place()` in `overlays/Popover/Popover.tsx` aligns the popover edge to its trigger with a **4px gap** (`gap = 4`). It flips above the trigger when there's no room below, and it keeps 8px from the viewport edge.
- **Menus.** Rows are 32px, typing filters the list, Esc closes the top layer, Enter confirms and arrow keys move.
- **Layout.** At 1440×900 the frame is Rail (48px) + Sidebar (244px default, resizable, hideable with `[`) + Panel (8px inset, `--r-panel` 12px). Compare positions, sizes, type and colors against `app/scripts/linear-spec.json` (classes in `app/scripts/linear-roles.json`) and `docs/LINEAR-GRID-AND-RATIOS.md`.

Exceptions to a `check:ui` rule go in `EXCEPTIONS` in `scripts/check-ui.mjs`: `{ check, match, reason, expires, approvedBy }`.

### `check-stories.mjs` (`npm run test:stories`)

This builds Storybook into `storybook-static/` and serves it on an available loopback port. It renders every story and documentation page at 1440×900 and listens to the preview channel. A render error, failed interaction, empty page, timeout or invalid Storybook link fails the run. So does an uncaught exception, a `console.error` call or a browser error log entry, such as a failed request, in the entry's preview. Each shared part’s documentation must include a public import. The list of imports and direct dependencies comes from the same source graph as the layer check.

Chromium reports the actual fonts used for the wordmark, sidebar and overview heading. The [type contract](LINEAR-TYPOGRAPHY.md) also checks each bundled font’s digest. Use an existing build for a second theme, one lossless capture or a narrower set of story IDs.

```sh
node scripts/check-stories.mjs --theme dark
node scripts/check-stories.mjs --only '^pages--issue$' --capture /tmp/legan-issue.png
node scripts/check-stories.mjs --only '^(templates-|pages-workflows-)'
```

`--shard k/n` splits a run so that n parallel runs against one build check each story and documentation page exactly once. It splits whatever `--only` or `--a11y` selects and works with `--narrow` and `--theme`. When the selection has fewer entries than n, each extra shard prints a note and passes. `--list` prints the IDs a run would check and starts no browser.

```sh
node scripts/check-stories.mjs storybook-static --narrow --shard 2/4
node scripts/check-stories.mjs storybook-static --shard 2/4 --list
```

Every browser check (`check-ui.mjs`, `check-stories.mjs` and `check-linear-parity.mjs`) uses chrome-headless-shell revision 1254 from Playwright 1.65.0 through `scripts/chrome.mjs`. Install it with `npx --yes playwright@1.65.0 install --only-shell chromium`, or point `CHROME=/path/to/chrome-headless-shell` at another binary.

### Accessibility (`npm run check:a11y`)

The browser runner loads axe in an isolated JavaScript context, waits for fonts and short transitions and checks the rendered DOM with WCAG 2.0 and 2.1 A and AA rules. By default it covers Introduction → Overview, every Playground, Foundations and every group under Pages except Workflows. Run `npm run check:a11y -- --theme dark` to repeat the check in dark mode. An explicit `--only` regular expression replaces that selection, so `npm run check:a11y -- --only layout-board` also covers other board states and its docs.

Each failure names the rule, affected entry and an example element. Check keyboard flows, focus order and assistive technology behavior by hand as well.

### `check-linear-parity.mjs` (`npm run check:parity`)

Run after building Storybook. The script renders every `Pages/*` story and checks its browser errors and interactions. It also checks frame dimensions, title positions, row heights, document width, type sizes, weight, line height, tracking, optical size, OpenType features, identifier clipping, control insets, brand colors, copy, icons and images against [the measured specification](../app/scripts/linear-spec.json). `check-stories.mjs` checks browser errors and interactions for every other story.

Which classes are checked, and against which values, lives in one table, [`linear-roles.json`](../app/scripts/linear-roles.json). Each entry names a selector, a check (`type`, `height`, `width` or `top`), a role path under `measured` in the spec, the part it belongs to, the part or token to use instead and a witness story. Most entries are design-system classes: the `.type-*` utilities, the `Row` title and date, `GroupHead`, `Panel`, `PropertyList`, `Board` and the `DetailView` columns. So a new page built from those parts is held to Linear without being added to a list, and `legan-ds create` templates are checked in the `cli` lane. Page classes such as `.iss-title` keep their own entries.

- Every visible element a selector matches is checked, not only the first, and each distinct mismatch is reported once.
- For each check, the first entry that matches an element owns it. A legitimate variant, such as a two-line triage row, goes above the general rule. When Linear has no measured value for it, the entry says `unmeasured` with the reason instead of a role. It owns its elements and checks nothing.
- An entry whose selector matches nothing in its witness story fails the run, so a renamed class cannot silently stop being checked. A witness that is missing from the build fails at the start.
- A failure line names the story, the element, the entry's part and selector, the actual and expected values, the spec role and what to use instead.
- `node cli parity` prints the table with resolved values. `scripts/linear-roles.test.mjs` checks that every role exists in the spec and that the witnesses are valid.

Add a value to `linear-spec.json` only from a measurement of Linear (see [the typography study](LINEAR-TYPOGRAPHY.md) and [the grid study](LINEAR-GRID-AND-RATIOS.md)), then point an entry at it.

`ONLY` replaces the default selection with a story ID regular expression, such as `ONLY='^pages--issue$' npm run check:parity`. The parity rules apply only to Pages, so other stories get only the browser error and interaction checks. Compare the rendered state with the source capture separately when local reference files are available.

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

## Pre-deploy checklist for https://design.legan.app

Storybook is the deliverable. Every change reaches `main` through a pull request, and the `ci` check runs the harness lanes before it merges. Deployment stays manual, from a clean checkout of a green `main` (see [AGENTS.md](../AGENTS.md)). Before you open the pull request, run `node ci/run.mjs changed` from the repository root, the same lanes CI runs for your diff. Before you deploy, run each step below from `app/` in this order, and stop at the first failure.

1. **Sync.** `git pull --ff-only origin main`, then check that `git status` is clean and the `ci` check on the head commit passed.
2. **Static harness.** Run the contract tests and source checks.
   ```
   npm run test:contracts
   npm run check:tokens
   npm run check:icons
   node scripts/check-harness.mjs --strict
   ```
   Every command must exit 0, including `--strict`.
3. **Runtime harness.**
   ```
   npm run check:ui
   npm run test:stories
   npm run check:a11y
   npm run check:a11y -- --theme dark
   npm run check:parity
   ```
   `check:ui` must print `check-ui: ok`, and `test:stories` must print `N/N stories passed`.
4. **Look at it.** Run `npm run storybook`. Open Introduction, a changed part's Playground, and the Pages story for every screen you touched. Check the exact state the user will see (hover, open menu, selected row, empty state) against `app/scripts/linear-spec.json` at 1440×900 with `node ci/dev.mjs remote parity`.
5. **Brand pass.** Check for the Legan logo only, "Work" (never "Workbench") in visible copy, and Legan Green as the only accent, with no indigo anywhere.
6. **Exceptions.** In `check-harness.mjs` and `check-ui.mjs`, no exception is expired or near expiry without a plan, and each one has a reason and an approver.
7. **Deploy.** Run `npm run deploy`. It builds `storybook-static/` and runs `wrangler deploy` with `wrangler.jsonc` (custom domain `design.legan.app`).
8. **Verify live.** Open https://design.legan.app. Load Introduction and one story from each section (Foundations, Atoms, Molecules, Organisms, Templates, Pages). Confirm the new change is there, and that the browser console shows no errors.

The demo app (`npm run demo`) and the offline HTML exports stay local and are never deployed.
