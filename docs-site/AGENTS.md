# Legan Docs (docs.legan.app)

Static docs site built on the Legan stack: the app's own Vite and React, the design system in `app/src/design-system`, MDX through `@mdx-js/rollup`, rendered to HTML at build time. No comments in code or MDX files.

## Build and check

From the repository root, install the app once: `bun install --frozen-lockfile --cwd app`. Then in `docs-site/`:

- `bun install`
- `bun run dev` rebuilds on every change and serves `dist/` with live reload on http://localhost:4400
- `bun run build` writes `dist/`. It fails on missing frontmatter and on a broken internal link or `#anchor`, naming the file and the link. Entries in `meta.json` whose file does not exist yet are skipped with a warning.
- `bun run test` runs the unit tests in `test/`
- `bun run check:browser` loads every built page in Chromium at 390px and 1440px, light and dark, runs axe, and checks the theme switch, the mobile sidebar, tabs and the search shortcut. Locally set `CHROME` to a chrome-headless-shell and `LEGAN_LOCAL` to a reason.
- `bun run check` runs build, test and check:browser

## Where things live

- `content/{docs,learn,use-cases}/` pages and `meta.json` files, one folder per tab
- `public/` copied to `dist/` as is; `public/shots/` holds screenshots
- `src/tree/tree.mjs` reads `content/` into the page tree (tabs, groups, order, previous and next)
- `src/render.tsx` renders one page to a full HTML document
- `src/page/` the page shell (header, tabs, sidebar, outline, pager) and its client code
- `src/mdx/` the MDX components, their client code and the heading outline plugin
- `src/search/` the search button and dialog
- `src/styles/` the stylesheet: design system parts, then the docs styles
- `src/client/` the client islands entry and the theme script that runs before paint
- `scripts/build.mjs`, `scripts/links.mjs`, `scripts/dev.mjs`, `scripts/check-browser.mjs`

## Content contract

- One page = one `.mdx` file. URL = its path under its tab folder without `.mdx`; `index.mdx` is the folder's own URL. Examples: `content/docs/index.mdx` -> `/`, `content/docs/product/work.mdx` -> `/product/work`, `content/learn/index.mdx` -> `/learn`, `content/learn/tutorials/send-your-first-request.mdx` -> `/learn/tutorials/send-your-first-request`.
- Slugs: lowercase, words joined by `-`, named after what the reader does or the UI name.
- Frontmatter, required on every page:
  ```
  ---
  title: Quickstart
  description: Send your first request and get a document back.
  ---
  ```
  `description` is one sentence under 160 characters. Optional `icon: <name>` from the shared icon set (`node cli/legan-ds.js icons`), used on cards. Do NOT repeat the title as a `#` heading in the body; the page shell prints title and description.
- Order and groups: each folder has a `meta.json` in Fumadocs' format: `{ "title": "Product", "pages": ["work", "agent", "---Section label---", "search", "..."] }`. Entries are file slugs or subfolder names, `---Label---` is a separator, `...` means the rest alphabetically. A folder at the top of a tab renders as a sidebar group with its title as heading; a nested folder renders collapsible. An entry whose file does not exist yet is skipped with a build warning, so writers can land in any order.
- Root meta files:
  - `content/docs/meta.json`: `{ "pages": ["index", "get-started", "how-it-works", "product", "channels", "your-computer", "admin", "resources"] }`
  - `content/learn/meta.json`: `{ "pages": ["index", "tutorials", "best-practices", "paths"] }`
- Headings: `##` for sections, `###` for sub-sections. They feed the "On this page" outline; keep them short.
- Links: internal links are absolute paths without the domain or `.mdx`: `[Connect your computer](/get-started/connect-your-computer)`. The build fails on a broken internal link or anchor.

## MDX components

They live in `src/mdx/components.tsx`. Props are exact.

- `<Callout tone="neutral|accent|pending|error" title="Optional title">Text</Callout>`. Use `neutral` for a note, `accent` for a tip, `pending` for a caution, `error` for "this will lose data". At most two per page.
- `<Steps>` containing `<Step title="Connect your computer">Body in Markdown</Step>` items. Numbered automatically.
- `<Cards>` containing `<Card title="Quickstart" href="/get-started/quickstart" icon="book">One line.</Card>` items. Two columns on desktop.
- `<Kbd>⌘</Kbd>` for keys. Write shortcuts as `<Kbd>⌘</Kbd> <Kbd>K</Kbd>`.
- `<Tabs items={["macOS", "Windows", "Linux"]}>` containing `<Tab value="macOS">...</Tab>` items.
- `<Accordion title="Question">Answer</Accordion>`.
- `<Screenshot story="pages--settings-members" alt="The Members settings page" />`. `story` is the real Storybook story id: the meta `id` if the story file sets one (most page stories set `id: 'pages'`), otherwise the meta `title` in kebab case; then `--`; then the export name in kebab case (`id: 'pages'` + `export const SettingsMembers` -> `pages--settings-members`). Verify the story file and export exist by grepping. Images live in `public/shots/<story-id>-light.webp` and `-dark.webp`. A missing image renders nothing and warns at build time.
- Fenced code blocks with a language (` ```bash `), GFM tables, bold for UI names, inline code for things people type.
- Nothing else: no raw HTML, no other images, no imports.

## Writing guide

- Plain, short sentences. One idea per sentence. Second person ("you"), present tense.
- Lead with what the reader can do, not with what the feature is called.
- Name UI exactly as it appears, in **bold**: Open **Settings**, then **Computers**.
- Each page: frontmatter title and one-line description, one short intro paragraph, then `##` sections. Task pages use `<Steps>`. End with a `## See also` section of `<Cards>` (2 to 4 cards) when there are related pages.
- One task per tutorial. Tutorials start with what you need and end with what you have now.
- No marketing words (powerful, seamless, effortless, revolutionary), no exclamation marks, no emoji, no "simply" or "just".
- Prefer a table when comparing parts or options, like 8090's Work Orders page.
- Keep pages tight: most pages 300 to 900 words.

## Product truth

- `app/src/lib/available.ts` lists features with NO server (`NO_SERVER`): automations, reviews, Gmail integration, invitations, security/audit, billing, usage, sessions, Legan agent access, project updates and more. The live app hides them. NEVER document them.
- Sources of truth, in order: the app source (`app/src/pages/*`, `app/src/shell`, `app/src/auth`), its Storybook stories (`*.stories.tsx`), the server modules (`server/src/modules/*`: channels, documents, files, identity, machines, runs, workspace), the runner (`runner/`, `runner/install`), the landing page copy (`site/src/index.html`), and Done issues in Linear project "Legan Beta" (team LEG). Use `node ci/dev.mjs find`.
- Name every button, menu, page and setting exactly as the UI copy does (grep the string). If you are not sure a flow works live, leave it out rather than guess.
