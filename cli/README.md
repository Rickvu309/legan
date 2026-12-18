# LeganDsCli

Build a Legan page from the shared components, store and navigation. Use Node.js 24 or newer. Run `npm ci --prefix app` once from the checkout root. The CLI uses those dependencies.

## Create a feature

```sh
node cli create triage --template issues --dry-run
node cli create triage --template issues
node cli check triage
npm --prefix app run storybook
```

Open [Pages -> Features -> Triage](http://localhost:6006/?path=/story/pages-feature-triage--page). You can also open [Triage in the app](http://localhost:5173/?in#/triage) with the app dev server running.

| Template | Example | Behavior |
| --- | --- | --- |
| `collection` (default) | `node cli create release-notes --item "release note"` | Search, create, edit, duplicate, bulk delete via SelectionBar and ContextMenu with `c` and `/` hotkeys. |
| `issues` | `node cli create triage --template issues` | Grouped open and closed issues with `GroupHead`, `Collapse`, `IssueRow.keyColumn`, `SelectionBar`, `ContextMenu`, `hrefTo` links and `j`/`k`/`x`/`c` hotkeys. |
| `settings` | `node cli create team-alerts --template settings --icon bell` | Linear `SettingsPage` column with `SettingsSection`, `SettingsCard`, `SettingsRow`, `Select`, `Toggle`, `EmptyState` and `toast` feedback. |
| `table` | `node cli create approvals --template table` | Sortable `DataTable` (`stackOnNarrow showActions`) with search filter, `FormDialog` editor, row `Menu` actions, `EmptyState` and `toast`. |
| `detail` | `node cli create brief --template detail` | `Panel` + `Crumbs` with an `ActionMenu`, `DetailView` with a `.type-title` header, `.type-reading` editor, `PropertyList` inspector pickers, `ActivityTimeline` and `Composer`, and delete through `confirmDialog`. |
| `board` | `node cli create pipeline --template board` | Contained `Board` with `BoardColumn` and `BoardCard` across workflow stages, context stage movement, `FormDialog` and `EmptyState`. |

Use a lowercase name such as `weekly-reports`. Override the defaults with `--title "Weekly reports"`, `--route /reports/weekly` and `--icon file`. Use `--dry-run --json` to inspect every source file before writing. The CLI rejects existing folders, duplicate sidebar labels, unknown icons and conflicting routes, including parameterized routes.

## Edit the page

The only files created live in `app/src/pages/<slug>/`. The app and Storybook discover them automatically.

| File | Edit |
| --- | --- |
| `feature.json` | Sidebar label, icon and route. Keep `key` equal to the folder name. |
| `pack.yml` | What the page may import. `npm run check:boundaries` in `app/` checks it. Give the reason in the PR for each dependency you add. |
| `index.jsx` | Page behavior and layout. Import UI from `../../design-system`. |
| `data.js` | Session data for demo and fresh workspaces. |
| `Feature.stories.jsx` | Keep `Page` and `Fresh`. Match the title to `Pages/Features/<label>`. Extra story exports appear in the Overview. |

## Discover parts, tokens, icons and recipes

```sh
node cli list --layer molecules
node cli list --layer hooks
node cli list --for kanban
node cli show Button
node cli show Button --props
node cli show Button --usages
node cli show FormDialog --code
node cli show useHotkey --source
node cli tokens 13px
node cli tokens '#288164'
node cli tokens --category motion
node cli parity
node cli parity row --check height
node cli icons delete
node cli recipe
node cli recipe filterable-list
node cli routes team
```

`list` indexes all 144 public exports from `app/src/design-system/index.js` (Atoms, Molecules, Organisms, Templates, Hooks and Utilities) plus CSS utility classes (`.type-title`, `.type-reading`, `.spacer`, `.sr-only`, `.halo`). Pass `--for <intent>` to search by UI goal (`kanban`, `modal`, `dropdown`, `bulk`, `inspector`, `toast`, `loading`, `hotkey`, `table`, `empty`, `search`, `confirm delete`, `more menu`, `detail page inspector`). The best match comes first.

`show` extracts descriptions, exact import lines, props merged from source and story `argTypes`, named stories, dependency and reverse-dependency graphs, real `app/src/pages/` usages and copy-ready example code.

`tokens` categorizes every token in `tokens.css`, resolves `var(--...)` aliases to computed values and matches by name, category, semantic role or raw value.

`parity` lists every class the parity check holds to a measured Linear value: the class, the check (`type`, `height`, `width` or `top`), the Linear value, its role in `app/scripts/linear-spec.json` and the part to use. It reads `app/scripts/linear-roles.json`, the same table the check reads. Build a page from these classes and it is checked without being added anywhere. A row marked `not measured` is a page variant Linear has no value for.

`icons` matches shared icon names and semantic synonyms (`delete`, `add`, `edit`, `settings`, `close`, `search`).

`recipe` lists and prints 10 copy-ready Linear-craft composition recipes with exact imports, shortcuts, layout rules and state checklists.

## Audit and check

```sh
node cli audit app/src/pages/issues-list
node cli audit --changed
node cli audit triage --strict --json
node cli audit app/src/pages --quiet
node cli check
node cli check triage team-alerts
node cli check issues-list --no-build
node cli check triage --storybook-dir app/storybook-static
```

`audit` runs fast, zero-browser static design-craft analysis: comments, banned punctuation, undefined tokens, invalid icons, deep imports, raw CSS spacing/font-size/radius/hover/focus/motion rules, raw `#/...` hash links, raw primitives (`<table>`, unclassed `<button>`), design-system prop traps (`Button variant`, `IconButton variant`, `Select aria-label`, `PrefixInput ariaLabel`), inline style magic numbers, missing `EmptyState` or `toast` states, and hand-rolled more menus or confirmations that `ActionMenu` and `confirmDialog` replace. A hand-rolled menu or confirmation is an error, so the audit fails on it without `--strict`; the `static` lane of `node ci/run.mjs` runs `node cli/legan-ds.js audit app/src/pages --quiet` to keep both at zero. `--quiet` lists errors only.

`check` runs token, icon and strict design checks. Pass one or more feature names or page areas under `app/src/pages/` to verify light and dark themes, initial and empty states, interactions, accessibility, 320px layout, typography and Overview links. Typography and geometry use the rules `parity` lists. Pass `--no-build` to reuse `app/storybook-static` or `--storybook-dir <path>` to target an existing build. Browser checks use cached Chromium or `CHROME=/path/to/chrome`.

Run `node cli --help` for all options. To use `legan-ds` from a nested directory, run `npm link` inside `cli/`. Use `--root <checkout>` to target another Legan checkout. With `--json`, results go to stdout and errors go to stderr with a nonzero exit code.

## Test the CLI

```sh
npm --prefix cli test
npm --prefix cli run test:stories
```

The tests generate all six templates in temporary copies of the app. The CLI stays separate from the app build and deployment.
