# Legan design system

Open **Introduction → Overview** in Storybook. Open Atoms, toggle the checkbox and follow the same choice through Row, IssueRow and Collection. The Pages step opens the working My issues screen with demo data. The [glossary](GLOSSARY.md) defines the terms used in stories and [decision records](docs/adr).

## Choose a layer

Organize source by purpose and declare the layer in the Storybook title. A part has exactly one layer. Its dependencies can include lower layers or peers that do not form a cycle.

| Layer | What belongs here | Example |
| --- | --- | --- |
| Atoms | One primitive or control | [Checkbox](components/forms/Checkbox/Checkbox.jsx) |
| Molecules | A small interaction assembled from controls | [Row](layout/Row/Row.jsx) gives selection and opening separate targets |
| Organisms | A complete section or specialized record | [IssueRow](layout/IssueRow/IssueRow.jsx) adds issue properties |
| Templates | Structure and slots for an entire view or flow | [Collection](templates/Collection/Collection.jsx), [Frame](templates/Frame/Frame.jsx), [FormDialog](templates/FormDialog/FormDialog.jsx) |
| Pages | Records, navigation, permissions and persistence | [My issues](../pages/issues-list/IssuesPage.jsx) supplies filters, grouping and actions |

Foundations support every layer. [Tokens](tokens/tokens.css) hold shared scales and light and dark roles. [Foundations](foundations) supply base styles, interaction states and motion. [Hooks](hooks) and [overlay helpers](overlays/layers.js) share keyboard and focus behavior.

For records with shared columns, reuse [DataTable](layout/DataTable/DataTable.jsx). Pass records, column renderers, sort state and row actions from the page. Switch on `stackOnNarrow` to keep text labels and values together on small screens. Use a Row for a single title with optional metadata.

## Use a part

Open a component’s Docs tab in Storybook. **Copy import** gives you the public names. **Uses** and **Used by** show direct dependencies between shared parts. The [Storybook catalog](../../.storybook/partCatalog.mjs) reads the same graph that the harness checks.

Pages, the shell and sign-in import the [public entry](index.js). It also sets the CSS cascade order.

```jsx
import { Collection, IssueRow } from '../../design-system'

function Issues({ issues, open }) {
  return (
    <Collection title="My issues">
      {issues.map(issue => (
        <IssueRow key={issue.id} {...issue} onOpen={() => open(issue.id)} />
      ))}
    </Collection>
  )
}
```

Inside the system, import each implementation directly. Supply data as props or use [DesignSystemProvider](provider/DesignSystemProvider.jsx) for people, labels, the agent and theme. Runtime components have no dependency on the app, story files or documentation.

Use a slot when a smaller part needs to display a larger one. For example, Collection accepts results as children. The page can render a board or issue rows without introducing a dependency from the template to an individual page.

## Choose a text style

Use a named [Text](components/primitives/Text/Text.jsx) variant for a known role. The Typography foundation and Text → Workspace story show these styles in context. The HTML element and color remain independent choices.

```jsx
<Text as="h1" variant="title" tone="heading">{title}</Text>
<Text variant="id" tone="muted">{issue.id}</Text>
<Text variant="reading">{description}</Text>
```

Other variants include `editor-heading`, `section`, `caption` and `card-id`. For a native editor, apply the corresponding class from [typography.css](foundations/typography.css) to the bare control. For example, `<Textarea bare autoSize className="type-title" aria-label="Title" />` renders the same title as Text. Use size and weight when no named style fits. See [the Linear measurements](../../../docs/LINEAR-TYPOGRAPHY.md) for the metrics and source files.

## Add a part

1. Look for a matching control or slot first. Use shared Input and Textarea even inside custom editors. Their `bare` option lets the parent draw the surrounding field.
2. Keep the implementation, CSS and `Name.stories.jsx` together under `components/<group>/<Name>`, `layout/<Name>`, `overlays/<Name>` or `templates/<Name>`. Import the CSS from the component. Scope class names to the part.
3. Use semantic tokens for color, type, spacing and motion. Add color roles to both themes. Document a new role in [Specimens](docs/Specimens.jsx), which reads computed values in the current theme. For regular text, add the intended backgrounds to [textSurfaces](tokens/contrast.js). Foundations → Color → Contrast and the token check use those pairs.
4. Export the part in [index.js](index.js) and show it in the [local styleguide](../styleguide/Styleguide.jsx).
5. Give the story a literal title such as `Molecules/Layout/Row`. Keep the existing `id` when reorganizing an established story. The title declares the layer and the ID keeps links stable.
6. Include a CSF3 `Playground`, named states and prop descriptions. Keep controlled values in sync with Controls via `useArgs`. Use `fn()` to report events. Exercise the keyboard path in `play` with role and name queries.
7. Add cross-component tests to [Workflows](../pages/Workflows.stories.jsx). [StoryPage](../pages/StoryPage.jsx) resets the workspace and opens the route. Storybook provides the theme and overlay host.

## Verify

Run these commands in `app/`. The contract tests challenge the rules with broken imports, cycles, copied controls and missing theme roles. Parity reads the Storybook build created by the preceding command.

```sh
npm run test:contracts
npm run check:tokens
npm run check:icons
npm run check:harness -- --strict
npm run check:ui
npm run test:stories
npm run check:a11y
npm run check:a11y -- --theme dark
npm run check:parity
```

For a focused run against an existing build, use `node scripts/check-stories.mjs --theme dark --only '^(templates-|pages-workflows-)'`. Omit `--only` to render every story and documentation page in that theme. The runner checks public imports, internal links and the font Chromium actually used in the manager and preview. The accessibility check covers the Overview, Playgrounds, Foundations stories and workspace pages. Use `npm run check:a11y -- --only layout-board` to inspect all the board states. See the [harness guide](../../../docs/LEGAN-HARNESS-RULES.md) for details.

### Capture a screen

After building Storybook, select one entry by ID. Add `--theme dark` for dark mode.

```sh
node scripts/check-stories.mjs --only '^pages--my-issues$' --capture /tmp/legan-issues.png
```

The browser waits for fonts and short transitions, then captures the 1440 × 900 layout at double density with grayscale text smoothing. The PNG is 2880 × 1800. Display it at 1440 × 900 to review layout, or open it at full resolution to inspect an edge.
