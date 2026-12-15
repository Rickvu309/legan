# Legan design system

Everything the app draws comes from here. Words for parts and states are fixed in [GLOSSARY.md](./GLOSSARY.md); decisions that look surprising are explained in [docs/adr](./docs/adr). Pages import only from the entry: `import { Button, Menu, toast } from '../../design-system'`.

```
design-system/
  index.js              the public API, and the CSS cascade order
  tokens/tokens.css     color, radius, shadow, hover overlays, easing
  foundations/          base.css (reset, type, focus ring), motion.css (keyframes, exits, reduced motion),
                        interaction.css (press and icon hover), utilities.css (.spacer, .halo)
  icons/                Icon.jsx, icons.js (82 shared icons, plain names), registerIcons for page-only icons (page prefix); npm run check:icons keeps one name per drawing
  components/<group>/<Name>/   Name.jsx + Name.css + Name.stories.jsx, grouped as in Storybook:
                        actions (Button, IconButton, SplitButton, ButtonGroup),
                        forms (Input, PrefixInput, Select, FilterBar, Composer, Checkbox, Toggle),
                        navigation (Tabs, SegmentedControl),
                        data-display (Avatar, Badge, Chip, Kbd, Status, Priority, ProgressRing, HealthBadge, Sparkline, RelationChip, MentionChip, ResourceLink, CodeBlock),
                        feedback (EmptyState + EmptyIllustrations, Skeleton, Banner, Callout),
                        disclosure (Collapse), brand (LeganLogo)
  layout/               Panel (Panel, Crumbs), Sidebar, List (GroupHead and row CSS),
                        Board (Board, BoardColumn, BoardCard, BoardHiddenRail),
                        PropertyList, ActivityTimeline, DataTable, SettingsList,
                        DocumentCard, DiffView, WorkSession, Timeline
  overlays/             Popover, Menu, ContextMenu, Dialog, CommandMenu, ShortcutSheet,
                        DisplayPopover, SelectionBar, DatePicker, OverlayHost (dialog stack and toasts),
                        Tooltip, modality.js (keyboard vs pointer), exit.js (exit animations on a detached copy)
  hooks/useHotkey.js    single keys, sequences ('g i') and 'mod+k'
  docs/                 Introduction, DomainModel, Specimens (foundation displays), adr/ (decisions)
  foundations/          base.css, motion.css, interaction.css, utilities.css, MotionLab (interactive Linear motion showcase)
  GLOSSARY.md           the canonical names for every part and state
```

## Adding a part

1. Make a folder `components/<group>/<Name>/` with `<Name>.jsx`, `<Name>.css` and `<Name>.stories.jsx`. The component imports its own CSS.
2. Export it from `index.js` in the right group. Plain-CSS parts (like Input) are imported at the top of `index.js`.
3. Use tokens only (`var(--hover-control)`, `var(--ease-out)`); no raw colors in hover rules. Token names follow the roles in `GLOSSARY.md`.
4. Give every class a name no other part uses. `.ghost` and `.side` were taken once and broke things.
5. Show it on the design system page, `src/styleguide/Styleguide.jsx`.
6. `npm run check:ui` and `npm run test:stories` must pass.

## Storybook

`npm run storybook` opens it at http://localhost:6006. `npm run test:stories` builds it and renders every story in a browser, failing on render errors and failing `play` tests.

Sections: Introduction, Foundations, Components, Layout, Overlays, Pages (the real app screens).

How stories are written here:

- **One file per part, next to it.** `Button/Button.stories.jsx`, CSF3: a default export with `title`, `component`, `args`, `argTypes`, then one named export per state.
- **A `Playground` story** with every prop on controls, then one story per meaningful state (`Primary`, `Disabled`, `WithShortcut`…). A state is a story, not a prop toggle buried in docs.
- **Describe props in `argTypes`** (`description`, `control`, `options`); hide internals with `table: { disable: true }`. Docs pages are generated for every component (`tags: ['autodocs']` in preview).
- **Events use `fn()`** from `storybook/test`, so clicks show in the Actions panel and can be asserted.
- **Interaction tests in `play`** for anything the user operates: toggles, tabs, menus, dialogs, collapse. Use `within`, `userEvent`, `expect`; query by role and name, not by class.
- **Controlled parts get a small `render` wrapper with `useState`**, so the story behaves like real use while still reporting through `fn()`.
- **Overlays** need nothing extra: the preview wraps every story in `<OverlayHost>`.
- **Real data**: Avatar and LabelChip read the seeded app store, so stories use real people and labels. Pages stories reset the store and route the app (`src/pages/Pages.stories.jsx`).
- **Foundations** render from `foundations/Specimens.jsx`, the same source the design system page uses.
- Config lives in `.storybook/`: `main.js` (drops the single-file plugin, telemetry off), `preview.jsx` (fonts, tokens, backgrounds, sort order, a11y), `manager.js` (Legan theme).
