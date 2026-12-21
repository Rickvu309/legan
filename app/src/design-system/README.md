# Legan design system

Open **Introduction → Overview** to browse previews by layer. Press `/` to filter, then Enter to open a match. **Inspect issue list** shows how the parts fit together. **Composition** follows a checkbox through Row, IssueRow and Collection. The [glossary](GLOSSARY.md) defines the terms used in stories and [decision records](docs/adr).

## Choose a layer

Organize source by purpose and declare the layer in the Storybook title. A part has exactly one layer. Its dependencies can include lower layers or peers that do not form a cycle.

| Layer | What belongs here | Example |
| --- | --- | --- |
| Atoms | One primitive or control | [Checkbox](components/forms/Checkbox/Checkbox.tsx) |
| Molecules | A small interaction assembled from controls | [Row](layout/Row/Row.tsx) gives selection and opening separate targets |
| Organisms | A complete section or specialized record | [IssueRow](layout/IssueRow/IssueRow.tsx) adds issue properties |
| Templates | Structure and slots for an entire view or flow | [Collection](templates/Collection/Collection.tsx), [Frame](templates/Frame/Frame.tsx), [FormDialog](templates/FormDialog/FormDialog.tsx) |
| Pages | Records, navigation, permissions and persistence | [My issues](../pages/issues-list/IssuesPage.jsx) supplies filters, grouping and actions |

Foundations support every layer. [Tokens](tokens/tokens.css) hold shared scales and light and dark roles. [Foundations](foundations) supply base styles, interaction states and motion. [Hooks](hooks) and [overlay helpers](overlays/layers.ts) share keyboard and focus behavior.

For records with shared columns, reuse [DataTable](layout/DataTable/DataTable.tsx). Pass records, column renderers, sort state and row actions from the page. Switch on `stackOnNarrow` to keep text labels and values together on small screens. Use a Row for a single title with optional metadata.

## Use a part

In Docs, try the **Example**, copy its **Code** or adjust props in **Playground**. **Related components** shows direct dependencies. The [Storybook catalog](../../.storybook/partCatalog.mjs) reads the same graph that the harness checks.

Pages, the shell and sign-in import the [public entry](index.js). It also sets the CSS cascade order.

Keep page stories next to the area that owns the route. Follow [Workspace](../pages/workspace/Workspace.stories.jsx) for a `Pages/<area>` group. Keep existing IDs and choose unique exports for groups sharing `id: 'pages'`. The [sidebar order](../../.storybook/preview.jsx) and story exports generate the Overview directory. Put new feature examples under `Pages/Features`.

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

Inside the system, import each implementation directly. Supply data as props or use [DesignSystemProvider](provider/DesignSystemProvider.tsx) for people, labels, the agent, theme and `routeHref`, which turns a route such as `/issues` into a link. Runtime components have no dependency on the app, story files or documentation.

Use a slot when a smaller part needs to display a larger one. For example, Collection accepts results as children. The page can render a board or issue rows without introducing a dependency from the template to an individual page.

## Choose a text style

Use a named [Text](components/primitives/Text/Text.tsx) variant for a known role. The Typography foundation and Text → Workspace story show these styles in context. The HTML element and color remain independent choices.

```jsx
<Text as="h1" variant="title" tone="heading">{title}</Text>
<Text variant="id" tone="muted">{issue.id}</Text>
<Text variant="reading">{description}</Text>
```

Other variants include `editor-heading`, `section`, `caption` and `card-id`. For a native editor, apply the corresponding class from [typography.css](foundations/typography.css) to the bare control. For example, `<Textarea bare autoSize className="type-title" aria-label="Title" />` renders the same title as Text. Use size and weight when no named style fits. See [the Linear measurements](../../../docs/LINEAR-TYPOGRAPHY.md) for the metrics and source files.

## Add a part

1. Look for a matching control or slot first. Use shared Input and Textarea even inside custom editors. Their `bare` option lets the parent draw the surrounding field.
2. Keep the implementation `Name.tsx`, its CSS and `Name.stories.tsx` together under `components/<group>/<Name>`, `layout/<Name>`, `overlays/<Name>` or `templates/<Name>`. Import the CSS from the component. Scope class names to the part.
3. Use semantic tokens for color, type, spacing and motion. Add color roles to both themes. Document a new role in [Specimens](docs/Specimens.tsx), which reads computed values in the current theme. For regular text, add the intended backgrounds to [textSurfaces](tokens/contrast.ts). Foundations → Color → Contrast and the token check use those pairs.
4. Export the part in [index.ts](index.ts) and show it in the [local styleguide](../styleguide/Styleguide.jsx). Add an Overview preview under its first export in [OverviewSamples.jsx](docs/OverviewSamples.tsx).
5. Give the story a literal title such as `Molecules/Layout/Row`. Keep the existing `id` when reorganizing an established story. The title declares the layer and the ID keeps links stable.
6. Add one [live example](../../.storybook/examples) named for a public export. Import from `../../src/design-system` and React. The Code tab displays that file with the import path adjusted for a page.
7. Include a CSF3 `Playground`, named states and `argTypes` for props that cannot be inferred. Put story-only controls in the `Example` table category. Mount stateful demos as child components and test keyboard interactions in `play`.
8. Add cross-component tests to [Workflows](../pages/Workflows.stories.jsx). [StoryPage](../pages/StoryPage.jsx) resets the workspace and opens the route. Storybook provides the theme and overlay host.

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

For a focused run against an existing build, use `node scripts/check-stories.mjs --theme dark --only '^(templates-|pages-workflows-)'`. Omit `--only` to render every story and documentation page in that theme. The runner checks types, links and rendered fonts. `npm run test:stories` also passes `--narrow` to check 320px layouts, the reference tabs and both copy actions. The accessibility check covers Overview, Playgrounds, Foundations and every page example. Use `npm run check:a11y -- --only layout-board` to inspect all the board states. See the [harness guide](../../../docs/LEGAN-HARNESS-RULES.md) for details.

### Capture a screen

After building Storybook, select one entry by ID. Add `--theme dark` for dark mode.

```sh
node scripts/check-stories.mjs --only '^pages--my-issues$' --capture /tmp/legan-issues.png
```

The browser waits for fonts and short transitions, then captures the 1440 × 900 layout at double density with grayscale text smoothing. The PNG is 2880 × 1800. Display it at 1440 × 900 to review layout, or open it at full resolution to inspect an edge.
