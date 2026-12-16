# LeganDsCli

Build a Legan page from the shared components, store and navigation. Use Node.js 22.12 or newer. Run `npm ci --prefix app` once from the checkout root. The CLI uses those dependencies.

## Create a feature

```sh
node cli create triage --template issues --dry-run
node cli create triage --template issues
node cli check triage
npm --prefix app run storybook
```

Open [Pages → Features → Triage](http://localhost:6006/?path=/story/pages-feature-triage--page). You can also open [Triage in the app](http://localhost:5173/?in#/triage) with the app dev server running.

| Template | Example | Behavior |
| --- | --- | --- |
| `collection` (default) | `node cli create release-notes --item "release note"` | Search, create and rename records. The demo starts with names from workspace projects. |
| `issues` | `node cli create triage --template issues` | Browse open and closed issues, open issue details and create issues in the shared workspace. |
| `settings` | `node cli create team-alerts --template settings --icon bell` | Enable a preference per team and see the active count. |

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

## Find and check parts

```sh
node cli list --layer molecules
node cli list button
node cli show FormDialog --code
node cli icons bell
node cli tokens accent
node cli routes team
node cli check
node cli check triage team-alerts
```

`check` runs token, icon and strict design checks. Pass one or more feature names to build a temporary Storybook and test the initial states, interactions, accessibility, 320px layout, typography and Overview links. Browser checks use cached Chromium or `CHROME=/path/to/chrome`.

Run `node cli --help` for all options. To use `legan-ds` from a nested directory, run `npm link` inside `cli/`. Use `--root <checkout>` to target another Legan checkout. With `--json`, results go to stdout and errors go to stderr with a nonzero exit code.

## Test the CLI

```sh
npm --prefix cli test
npm --prefix cli run test:stories
```

The tests generate all three templates in temporary copies of the app. The CLI stays separate from the app build and deployment.
