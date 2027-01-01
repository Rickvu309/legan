# Legan Docs (docs.legan.app)

Static docs site built on the Legan stack: the app's own Vite and React, the design system in `app/src/design-system`, MDX through `@mdx-js/rollup`, rendered to HTML at build time. No comments in code or MDX files.

## Build and check

From the repository root, install the app once: `bun install --frozen-lockfile --cwd app`. Then in `docs-site/`:

- `bun install`
- `bun run dev` rebuilds on every change and serves `dist/` with live reload on http://localhost:4400
- `bun run build` writes `dist/`. It fails on missing frontmatter and on a broken internal link or `#anchor`, naming the file and the link. Entries in `meta.json` whose file does not exist yet are skipped with a warning.
- `bun run build` also writes `_headers` from `worker/headers.js` and starts the pinned wrangler on this computer to ask for every built file (`scripts/check-routing.mjs`). A new top-level folder of pages goes on `run_worker_first` in `wrangler.jsonc`; the build names the file until it is there. Files on `FREE_FILES` skip the Worker and must answer exactly as it does.
- The build also writes `dist/version.json` with the commit it was built from, and whether the checkout had changes. A deploy adds the commits before it.
- `bun run test` runs the unit tests in `test/`
- `bun run check:browser` loads every built page in Chromium at 390px and 1440px, light and dark, runs axe, and checks the theme switch, the mobile sidebar, tabs and the search shortcut. It also checks the frame with long names, words that cannot break and accents (`scripts/worst-case.mjs`, page `test/fixtures/worst-case.mdx`, never published). Locally set `CHROME` to a chrome-headless-shell and `LEGAN_LOCAL` to a reason.
- `bun run check` runs build, test and check:browser

## Where things live

- `content/{docs,learn,use-cases}/` pages and `meta.json` files, one folder per tab
- `public/` copied to `dist/` as is; `public/shots/` holds screenshots
- `src/tree/tree.mjs` reads `content/` into the page tree (tabs, groups, order, previous and next)
- `src/render.tsx` renders one page to a full HTML document
- `src/page/` the page shell (header, tabs, sidebar, outline, pager) and its client code
- `src/mdx/` the MDX components, their client code and styles, Shiki highlighting (`rehype-code.mjs`), the heading outline plugin and the Markdown form (`markdown.mjs`)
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
- Order and groups: each folder has a `meta.json` in Fumadocs' format: `{ "title": "Office", "pages": ["work", "agent", "---Section label---", "search", "..."] }`. Entries are file slugs or subfolder names, `---Label---` is a separator, `...` means the rest alphabetically. A folder at the top of a tab renders as a sidebar group with its title as heading; a nested folder renders collapsible. An entry whose file does not exist yet is skipped with a build warning, so writers can land in any order.
- A group can list a page that sits in another folder of the same tab. Write its address, starting with `/`: `"/get-started/connect-your-computer"`. The page keeps its file and its address, and `...` in its own folder leaves it out. Each page is listed once; the build fails on a second listing.
- The Docs tab has one group per product: Start (`get-started`), the main app (`product`), Factory (`software-factory`), Router (`your-computer`), Bot (`channels`), Admin and access (`admin`), Resources (`resources`). A product's group has `"product": "task"` in place of a title and takes its name from the product list.
- Root meta files:
  - `content/docs/meta.json`: `{ "pages": ["get-started", "product", "software-factory", "your-computer", "channels", "admin", "resources"] }`
  - `content/learn/meta.json`: `{ "pages": ["index", "tutorials", "best-practices", "paths"] }`
- Headings: `##` for sections, `###` for sub-sections. They feed the "On this page" outline; keep them short.
- Links: internal links are absolute paths without the domain or `.mdx`: `[Connect your computer](/get-started/connect-your-computer)`. The build fails on a broken internal link or anchor.
- Addresses: name only an address that a product has open now. `test/address.test.mjs` reads them from the product list. The page about addresses and the changelog may name an old one.

## MDX components

They live in `src/mdx/` (`components.tsx`, their client code in `client.ts`, styles in `mdx.css`). Props are exact; the build warns on a wrong tone, a Tab missing from `items`, or a missing screenshot. Nothing else is allowed: no raw HTML, no other images, no imports, no `{/* */}` comments. `bun run dev` serves every component at http://localhost:4400/__kit (source `test/fixtures/kitchen-sink.mdx`); check a new page against it.

### Callout

Use at most two per page. `neutral` is a note, `accent` a tip, `pending` a caution, `error` is for "this will lose data". The title is optional; leave it out when the sentence says it all.

```mdx
<Callout tone="pending" title="Your computer must stay on">
Runs work on your computer. If it sleeps, the run waits until it wakes.
</Callout>
```

### Steps

Use for any task with two or more actions. Each `<Step>` has a short imperative title and a Markdown body; numbers are added for you. Put a blank line after the opening tag when the body has more than one paragraph or a code block.

```mdx
<Steps>
<Step title="Open Settings">
Open **Settings**, then **Router**.
</Step>
<Step title="Copy the install command">
Select **Copy** next to the command and run it in a terminal.
</Step>
</Steps>
```

### Cards

Use for "See also" and for the main areas on an index page: 2 to 4 cards, one line each. `icon` is a name from `node cli/legan-ds.js icons`. Links to other sites open in a new tab.

```mdx
<Cards>
<Card title="Quickstart" href="/get-started/quickstart" icon="book">Send your first request and get a document back.</Card>
<Card title="Connect your computer" href="/get-started/connect-your-computer" icon="link">Install the runner and pair it.</Card>
</Cards>
```

### Products

Prints every product with its name, stage, line and note, and its named parts with their own stage. It is for the home page: a page that holds it gets the home page's layout. It reads `src/products.mjs`, the generated copy of `server/src/platform/products.json`, so never type a product's stage on a page: `test/stages.test.mjs` finds one beside the name of a product or its part. The changelog is history, so it may say what was true then. A product whose address is not open has no link.

```mdx
<Products />
```

### Product and ProductSteps

`<Product of="router" show="stage" />` prints one fact from the product list: `show` is `name`, `line`, `stage` or `note`. A note prints with a space before it, and nothing when the product has none, so write it right after the text it follows. Add `part="hub"` for a named part of a product. It works inside a sentence or a table cell. `<ProductSteps />` prints the five steps of how the products fit, from the same list.

```mdx
| <Product of="task" show="name" /> | <Product of="task" show="stage" /> |
```

### When, and pages that wait

`src/held.mjs` holds one switch per thing the docs must not mention yet: `OPEN = { conversation: false, notices: true, mailNotices: true, dailyNote: true, mailTryAgain: true, telegramButtons: true, subagents: false, ownSources: false, messagesNow: false }`. A page waits with `waits: conversation` in its frontmatter: while the switch is off it is in no build output, so not in the sidebar, the search, the sitemap or the Markdown forms. A sentence waits inside `When`. Give it `open` or `held`, never both. A table row waits when each of its cells does. A link to a waiting page goes inside `<When open>`, or the build fails on it. A picture in `public/shots/` waits too when only waiting pages and sentences show it: the build leaves it out until the switch is on.

```mdx
Legan reads linked items.<When open="conversation"> In your conversation, it can also search your items.</When>
```

### ProductAddresses

Prints the table of what lives where: a row for `legan.app`, then one for each product whose address is open, with its name and line from the product list. `site` is the text of the `legan.app` row.

```mdx
<ProductAddresses site="Sign-in, and a page to choose a product." />
```

### Kbd

One `<Kbd>` per key, separated by a space. Write keys as printed on a Mac keyboard (`⌘`, `⌥`, `⇧`, `Enter`, `Esc`); they print as written.

```mdx
Press <Kbd>⌘</Kbd> <Kbd>K</Kbd> to search.
```

### Tabs

Use only when the same step differs by platform or channel. Every `items` entry needs a `<Tab value>` with the same text. The reader's choice carries to every tab group with that value, on this page and the next.

```mdx
<Tabs items={["macOS", "Windows", "Linux"]}>
<Tab value="macOS">Open **Terminal**.</Tab>
<Tab value="Windows">Open **PowerShell**.</Tab>
<Tab value="Linux">Open a terminal.</Tab>
</Tabs>
```

### Accordion

Use for questions a reader may skip, such as troubleshooting and FAQs. The title is the question; the body answers it in one to three sentences. Accordions start closed, so never put a required step inside one.

```mdx
<Accordion title="What happens when my computer is off?">
Requests wait until the computer is back online.
</Accordion>
```

### Screenshot

`story` is the real Storybook story id: the meta `id` if the story file sets one (most page stories set `id: 'pages'`), otherwise the meta `title` in kebab case; then `--`; then the export name in kebab case (`id: 'pages'` + `export const SettingsMembers` -> `pages--settings-members`). Verify the story file and export exist by grepping. Images live in `public/shots/<story-id>-light.webp` and `-dark.webp` and follow the reader's theme. A missing image renders nothing and warns at build time. `alt` says what the screen shows, not "screenshot of".

```mdx
<Screenshot story="pages--settings-members" alt="The Members settings page with two people" />
```

### Code blocks

Always name the language. Shiki highlights at build time; the block gets a language label and a **Copy** button. Add a file name with `title="..."` and highlight lines with `{2,4-5}`. Languages: bash, sh, shell, zsh, powershell, bat, json, jsonc, js, jsx, ts, tsx, yaml, toml, ini, md, html, css, diff, python, sql, http, xml, text.

On a phone, `text` lines wrap and every other language scrolls. Write `text nowrap` for a drawing or a table of values, where the line breaks carry the meaning.

````mdx
```bash
curl -fsSL https://legan.app/install.sh | sh
```

```ts title="config.ts" {2}
export const config = {
  machine: 'studio-mac',
}
```
````

### Tables, links and inline code

- GFM tables for comparing options. Keep cells short; wide tables scroll sideways on phones.
- Internal links are absolute paths: `[Connect your computer](/get-started/connect-your-computer)`. Links to other sites open in a new tab with an arrow icon.
- Inline code for what people type or see verbatim: a command, a file name, an address. Bold for UI names.

### Markdown form

`src/mdx/markdown.mjs` exports `mdxToMarkdown(source, { origin })`, which turns a page into plain Markdown for `.md` pages and `llms-full.txt`. Callout becomes a blockquote led by its title or tone, Steps a numbered list, Cards a link list, Tabs and Accordion bold labels with their bodies, Kbd its text, Screenshot an image (with `origin`) or nothing. `componentToMarkdown` holds one converter per component. A new component needs an entry there and a test in `test/markdown.test.mjs`.

## Writing guide

- Plain, short sentences. One idea per sentence. Second person ("you"), present tense.
- Lead with what the reader can do, not with what the feature is called.
- Name UI exactly as it appears, in **bold**: Open **Settings**, then **Router**.
- Each page: frontmatter title and one-line description, one short intro paragraph, then `##` sections. Task pages use `<Steps>`. End with a `## See also` section of `<Cards>` (2 to 4 cards) when there are related pages.
- Callouts: use one only when the reader would lose time or data without it. Never stack two in a row; if a callout grows past three sentences, make it a section.
- File names and slugs: lowercase words joined by `-`, named after what the reader does (`connect-your-computer`) or the UI name (`labels-and-lists`). Add the slug to the folder's `meta.json`.
- Page template:

  ````mdx
  ---
  title: Connect your computer
  description: Install the runner and pair your computer with your workspace.
  ---

  Legan runs your work on your own computer. Connect it once and every request can use it.

  ## Getting started

  <Steps>
  <Step title="Open Settings">Open **Settings**, then **Router**.</Step>
  <Step title="Run the install command">Copy the command and run it in a terminal.</Step>
  </Steps>

  ## What the runner does

  Details, tables and at most two callouts go here.

  ## See also

  <Cards>
  <Card title="What runs where" href="/your-computer/what-runs-where" icon="info">Which parts run on your computer.</Card>
  <Card title="Troubleshooting" href="/your-computer/troubleshooting" icon="alert">Fix a computer that shows as offline.</Card>
  </Cards>
  ````

- One task per tutorial. Tutorials start with what you need and end with what you have now.
- No marketing words (powerful, seamless, effortless, revolutionary), no exclamation marks, no emoji, no "simply" or "just".
- Prefer a table when comparing parts or options, like 8090's Work Orders page.
- Keep pages tight: most pages 300 to 900 words.

## Product truth

- `app/src/lib/available.ts` lists features with NO server (`NO_SERVER`): automations, reviews, Gmail integration, invitations, security/audit, billing, usage, sessions, Legan agent access, project updates and more. The live app hides them. NEVER document them.
- Sources of truth, in order: the app source (`app/src/pages/*`, `app/src/shell`, `app/src/auth`), its Storybook stories (`*.stories.tsx`), the server modules (`server/src/modules/*`: channels, documents, files, identity, machines, runs, workspace), the runner (`runner/`, `runner/install`), the landing page copy (`site/src/index.html`), and Done issues in Linear project "Legan Beta" (team LEG). Use `node ci/dev.mjs find`.
- Name every button, menu, page and setting exactly as the UI copy does (grep the string). If you are not sure a flow works live, leave it out rather than guess.
