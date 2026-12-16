# Legan — Linear 2026 Knowledge Base & Harness Specs

Empirical UX, UI, architecture, domain, motion, grid, and verification blueprints extracted directly from a live signed-in Linear 2026 workspace and adapted for Legan.

## Brand adaptation contract

Linear 2026 is the source of truth. Legan changes **three things only**:

1. **Legan logo** (`<LeganLogo />`) in place of the Linear mark.
2. **Work** in place of **Workbench**.
3. **Legan Green** (`--accent: #288164`, `--accent-hover: #207056`, `--selected: #DDEAE5`, `--accent-tint: #ECF2EF`) in place of Linear Blue.

## Knowledge index

| Document | What it captures |
| --- | --- |
| [LINEAR-ARCHITECTURE-BLUEPRINT.md](./LINEAR-ARCHITECTURE-BLUEPRINT.md) | Full frontend tech stack (React 19, Router 8, MobX, Vite/Rolldown, StyleX, LCH theming, ProseMirror, Yjs, react-window), local-first IndexedDB sync engine (295 stores), `wss://sync.linear.app` msgpack+zstd protocol, agent `streamData` protocol, and 7-stage Legan roadmap |
| [LINEAR-COMPLETE-COMPONENT-CATALOG.md](./LINEAR-COMPLETE-COMPONENT-CATALOG.md) | Exhaustive catalog of every component shipped inside `linear.app` (1,440 bundles / 41.55 MB): 15 component layers, 762 feature chunks, 366+ named components, 29 contexts, 34 empty-state illustrations, 317 decorative icons, 3,874 file icons, 30+ CSS variable namespaces, and full Legan coverage matrix |
| [LINEAR-MOTION-DEEP-DIVE.md](./LINEAR-MOTION-DEEP-DIVE.md) | Empirical motion bible from all 1,440 Linear bundles: `--speed-highlightFadeIn: 0s` / `--speed-highlightFadeOut: 150ms`, 18 Penner curves, 94 spring configs, 17 WAAPI FLIP & clip-path animations, 31 `layoutId` usages, 188 `@keyframes`, anti-flicker loading (`100ms`/`500ms`), drag thresholds (`4px`), and Legan implementation |
| [LINEAR-DOMAIN-SCHEMA.md](./LINEAR-DOMAIN-SCHEMA.md) | 171 client models, 4,184 properties, 376 domain enums, 133 notification types, 28 filter operators, 69 filter keys, IndexedDB store inventory, and Linear → Legan entity mapping |
| [LINEAR-KEYBOARD-AND-ACTIONS.md](./LINEAR-KEYBOARD-AND-ACTIONS.md) | 1,090 registered actions, 328 keyboard shortcuts (including 135 undocumented shortcuts), chord grammar (`G`, `O`, `N`, `M`, `P`, `R`, `W`), 1,200ms chord buffer, and central ActionRegistry design |
| [LINEAR-GRID-AND-RATIOS.md](./LINEAR-GRID-AND-RATIOS.md) | Measured 1440×900 pixel geometry for Frame (48px rail, 244px sidebar, 12px panel), 44px module rhythm, lists, board cards, detail inspectors, overlays, typography weights (450 normal), and micro-timing (`0s` hover fade-in, `150ms` fade-out); paired with `app/scripts/linear-spec.json` |
| [LINEAR-COLOR-AND-THEME-SYSTEM.md](./LINEAR-COLOR-AND-THEME-SYSTEM.md) | Complete Light & Dark surface hierarchy (LCH neutral math, 12-step gray scale), Legan Green light/dark token mapping, semantic status colors, shadow/hover/press mechanics, and micro-interaction & copywriting playbook |
| [LINEAR-AGENT-UX-STUDY.md](./LINEAR-AGENT-UX-STUDY.md) | Live deep-dive into Linear's Agent / **Work** experience (115 timed screenshots): 336px watermark, 700×110 composer, Chat/Code modes, model/effort menus, instant transition to 44px reply pill, 2.4s shimmer, `"Worked for Ns"` collapsible tool steps, Overview/Guide/Diff artifact split view, and 388px in-context Agent drawer |
| [LINEAR-FLOW-ISSUES.md](./LINEAR-FLOW-ISSUES.md) | Interactive Issue flows: Filter pills & context-sensitive operators, Display popover, right-click ContextMenu with cross-submenu search, multi-select merged block & floating bulk bar, and Issue detail numbered pickers |
| [LINEAR-FLOW-WORKSPACE.md](./LINEAR-FLOW-WORKSPACE.md) | Interactive Workspace flows: New Project modal, 305px Fuzzy DatePicker (`Day/Month/Quarter/Half-year/Year`), Project Update composer with auto-diff summary, Document `/` slash menu with markdown shortcuts, Share popover, and full-page New View builder |
| [LINEAR-FLOW-ORG-SETTINGS.md](./LINEAR-FLOW-ORG-SETTINGS.md) | Interactive Reviews (`Overview · Guide · Diff` chapters, stacked PRs), Automation Builder (natural-language schedule sentence, MCP connectors, version history), inline Label creation + color swatches, Global menus, and modal Preferences |
| [LEGAN-HARNESS-RULES.md](./LEGAN-HARNESS-RULES.md) | Complete 3-layer executable verification harness: 14 static lint rules (`app/scripts/check-harness.mjs`), token/icon checks, headless Chromium checks of every story (`app/scripts/check-stories.mjs`), and Linear-parity checks of the Pages stories (`app/scripts/check-linear-parity.mjs`) |
