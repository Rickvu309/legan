# Legan

A private AI agent for professionals. This folder holds the Legan design system and the real app built from it.

## Storybook

Use Node.js 22.12 or newer. From a fresh checkout, run

```sh
cd app
npm ci
npm run storybook
```

Open http://localhost:6006. The Pages stories load the React app with demo data. Components, Foundations, Layout and Overlays use the same design system as the app.

The browser checks use the `agent-browser` CLI and Chromium. With both installed, run `npm run test:stories` to build Storybook and run the stories and interaction tests. Run `npm run demo` to check the app and generate both offline HTML files locally.

The embedded Inter fonts use the [SIL Open Font License](app/ref/Inter-OFL.txt). The original canvas exports used by the icon extraction script stay local and are optional for Storybook.

## Generated offline files

| File | What it is |
| --- | --- |
| `Legan Design System.html` | Tokens, components, motion, icons and patterns, all live. Links into the real pages. |
| `Legan Demo.html` | The working app: 145 designed screens as real pages. Starts at sign in; the code is in the Demo inbox. |

Both open offline in any browser.

## Folders

```
app/                       the code (Vite + React)
  .storybook/              Storybook config (Legan theme, overlays, a11y)
  src/design-system/       the design system, one folder per part, each with its stories (see its README)
    tokens/  foundations/  icons/  components/  layout/  overlays/  hooks/
  src/styleguide/          the design system page (#/design-system)
  src/pages/               the real pages: issues, issue, workspace, org, assist, reviews, settings
  src/shell/  src/lib/     app frame (rail, sidebar, panel), store and router
  src/auth/                sign in and sign up
  src/data/                seed data and the empty workspace
  ref/fonts.css            embedded Inter fonts used by Storybook and the app
  scripts/check-ui.mjs     browser checks for hover contrast, edges and icon centering
  AGENTS.md                how to build a page, and the rules with what enforces them
```

## Commands (in `app/`)

| Command | Does |
| --- | --- |
| `npm run dev` | Dev server at http://localhost:5173 (`?in` signs in, `?in&fresh` opens an empty workspace) |
| `npm run storybook` | Storybook for the design system at http://localhost:6006 |
| `npm run test:stories` | Builds Storybook and renders every story, failing on errors or failing interaction tests |
| `npm run check:ui` | Runs the UI checks against a fresh build |
| `npm run demo` | Checks, then exports both HTML files to this folder |
| `npm run system` | Exports only `Legan Design System.html` |
