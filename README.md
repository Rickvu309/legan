# Legan Design System

[design.legan.app](https://design.legan.app) hosts the design system in Storybook. The React app supplies interactive examples for the Pages stories. Storybook is the only production deployment.

## Storybook

Use Node.js 24 (the exact version CI uses is in `.node-version`). From a fresh checkout, run

```sh
cd app
npm ci
npm run storybook
```

Open http://localhost:6006 and start with **Introduction → Overview**. Search Components, Foundations or Pages. The Pages tab follows the sidebar order. Try `settings members` to distinguish access settings from the member directory.

Open **Pages → Workspace → Home** to try shared pins, resource sections and recent documents. **People and teams → Team home** has its own documents. **Documents → Recent** is personal. **Workflows** runs tasks across pages. Each example starts a new demo session.

The browser checks (`test:stories`, `check:ui`, `check:parity`) drive headless Chromium directly over CDP (using Playwright's cached Chromium or `CHROME=/path/to/chrome`). Run `npm run test:stories` to build Storybook and verify every story, interaction test and documentation page. Run `npm run demo` to check the app and generate both offline HTML files locally.

Storybook and the local app share the self-hosted upright and italic [Inter Variable](https://rsms.me/inter/) fonts under the [SIL Open Font License](app/src/design-system/fonts/Inter-OFL.txt). See the [Linear typography comparison](docs/LINEAR-TYPOGRAPHY.md) for the measured settings and 2× PNG capture commands. The original canvas exports used by the icon extraction script stay local and are optional for Storybook.

## Publishing to design.legan.app

Changes land through pull requests. GitHub Actions runs one required check, `ci`, which runs only the lanes a change needs (see [AGENTS.md](AGENTS.md) and `ci/changes.rule.md`). Run the same lanes locally with `node ci/run.mjs changed` from the repository root. A merge alone does not publish the site; deployment stays manual.

From `app/`, use a clean checkout of a green `main`. Authenticate Wrangler with the Cloudflare account that owns `legan.app` if needed.

```sh
npm run deploy
```

The deploy command rebuilds Storybook and uploads only `app/storybook-static/` to the `legan-storybook` Worker. The [Cloudflare configuration](app/wrangler.jsonc) binds it to `design.legan.app`. It also still answers on `legan.app` until the landing page takes that domain over. Check the introduction and a Pages story after publishing.

## LeganDsCli

After installing the app dependencies, run these commands from the repository root to preview a new page.

```sh
node cli list --layer templates
node cli show Collection --code
node cli create triage --template issues --dry-run
```

Remove `--dry-run` to create the page, then run `node cli check triage`. The [CLI guide](cli/README.md) covers all three templates, discovery and browser checks. LeganDsCli runs separately from Storybook. ts-packwerk enforces the app's pack boundaries with `npm run check:boundaries`; see Packs in [app/src/README.md](app/src/README.md).

## Local offline exports

| File | What it is |
| --- | --- |
| `Legan Design System.html` | Tokens, components, motion, icons and patterns, all live. Links into the real pages. |
| `Legan Demo.html` | The working app: 145 designed screens as real pages. Starts at sign in; the code is in the Demo inbox. |

Both open offline in any browser.

## Finding your way around

Start with the [glossary map](GLOSSARY-MAP.md) for product and design terminology. The [page guide](app/AGENTS.md) lists routes and interaction rules. The [design system guide](app/src/design-system/README.md) explains how to add a reusable component and its stories.

### Product areas

Each directory under [app/src/pages](app/src/pages) owns its routes in `index.jsx` and its demo and empty workspace data in `data.js`. The app discovers both files automatically. Keep records that several areas build on in [the shared seed](app/src/data/seed.js).

| Area | What lives there |
| --- | --- |
| [issue](app/src/pages/issue) | Create and edit an issue, manage sub-issues, comments and attachments |
| [issues-list](app/src/pages/issues-list) | Browse the same issues in lists and boards, filter and group them |
| [workspace](app/src/pages/workspace) | Workspace home, initiatives, projects and updates |
| [workspace/documents](app/src/pages/workspace/documents) | Document library, editor, reading and layout views, pagination and Word export |
| [org](app/src/pages/org) | Members, teams, saved views, automations and access restrictions |
| [assist](app/src/pages/assist) | Inbox, Work, agent runs, search and command menu |
| [reviews](app/src/pages/reviews) | Review queue, approval decisions and delivery outcomes |
| [settings](app/src/pages/settings) | Personal and workspace settings, connections, billing and security |

### Shared code

- [App.jsx](app/src/App.jsx) connects page routes to the [shell](app/src/shell) and [sign-in flow](app/src/auth). The [store and router](app/src/lib) manage session state and navigation.
- [Design system](app/src/design-system) holds tokens, controls, layouts, overlays, templates and their stories. The [style guide](app/src/styleguide) presents them at `#/design-system`.
- [Storybook configuration](app/.storybook) sets up the preview. [Page stories](app/src/pages) live with their product area and use [StoryPage](app/src/pages/StoryPage.jsx) to load demo data.
- [Scripts](app/scripts) check tokens, icons, harness lint rules, Linear geometry/brand parity, pages and stories, and extract icons from local design references.
- [Research and specs](docs) holds the extracted Linear 2026 architecture, domain schema, complete component catalog, motion deep dive, grid and ratios, color system, keyboard/action registry, interactive flow specs, and Legan harness rules.

## Commands (in `app/`)

| Command | Does |
| --- | --- |
| `npm run dev` | Dev server at http://localhost:5173 (`?in` signs in, `?in&fresh` opens an empty workspace) |
| `npm run storybook` | Storybook for the design system at http://localhost:6006 |
| `npm run build-storybook` | Builds the static Storybook site locally |
| `npm run deploy` | Builds and publishes Storybook to https://design.legan.app |
| `npm run check:tokens` | Checks token references, alias cycles, theme coverage and text contrast in both themes |
| `npm run check:icons` | Enforces one drawing per icon name |
| `npm run check:harness -- --strict` | Checks layer dependencies, shared control use, styling, naming, icons and stories |
| `npm run test:contracts` | Tests the layer and token checks against valid and invalid examples |
| `npm run check:a11y` | Checks Playgrounds, Foundations, Overview and all page examples with axe. Add `-- --theme dark` for dark mode |
| `npm run check:parity` | Checks the existing Storybook build in Chromium against measured workspace geometry and brand rules |
| `npm run test:stories` | Builds Storybook and checks stories, interactions, documentation, public imports and internal links |
| `npm run check:ui` | Runs the UI checks against a fresh build |
| `npm run demo` | Checks, then exports both HTML files to this folder |
| `npm run system` | Exports only `Legan Design System.html` |
