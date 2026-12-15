# Linear 2026 — Motion System Deep Dive & Legan Implementation

Empirical motion engineering specification extracted from all **1,440 public client bundles** of `linear.app` (`style-*.css` + 1,439 JS chunks, December 2026): every CSS motion variable, easing curve, spring preset, Web Animations API (WAAPI) FLIP primitive, `@keyframes` rule, View Transition, anti-flicker loading constraint, and accessibility guard — paired with how each technique is implemented in Legan's design system.

---

## 1. Linear's Core Motion Philosophy

Linear feels extraordinarily fast not because it has *more* animation, but because it eliminates perceived latency while giving physical continuity to spatial changes:

1. **Zero latency on pointer enter, soft decay on pointer leave:** `--speed-highlightFadeIn: 0s`, `--speed-highlightFadeOut: .15s`. Sweeping across rows, sidebar items, menu items, or buttons lights up the target on the very first frame (`0ms`), then softly dissolves behind your cursor (`150ms`).
2. **Keyboard is always instant:** Any overlay, dialog, command palette, or toggle triggered from the keyboard skips entrance and exit animations (`[data-instant]` / `[data-input=key]`).
3. **Zero-bounce springs for everyday UI:** Linear's day-to-day Motion springs almost universally use `bounce: 0` (`75ms`, `125ms`, `200ms`, `250ms`), reserving subtle bounce (`bounce: 0.1–0.25`) only for large physical gestures (navigation rail, PR guide widget, onboarding).
4. **Short, GPU-composited transitions:** 85%+ of Linear's CSS transitions sit between `80ms` and `250ms` and animate `opacity`, `transform`, `clip-path`, `background-color`, or `color` — never `top`/`left` layout thrashing.
5. **Anti-flicker loading & accidental-drag rejection:** Loaders wait `100ms` before showing and hold for at least `500ms` once visible; pointer drags ignore jitter under `4px`.
6. **Non-blocking exits:** Closing a popover or menu unmounts the real interactive node immediately and plays the exit on a detached pointer-events-none ghost so the next click lands immediately.

---

## 2. Complete CSS Motion Token Table (Extracted Verbatim from `style-*.css`)

### Speed Tokens (5)

| Linear Token | Exact Value | Legan Token (`tokens.css`) | Usage |
| --- | --- | --- | --- |
| `--speed-highlightFadeIn` | `0s` | `--speed-highlight-in: 0s` | Hover-in background & text color on rows, nav items, menus, buttons |
| `--speed-highlightFadeOut` | `.15s` | `--speed-highlight-out: 150ms` | Hover-out decay after pointer leaves |
| `--speed-quickTransition` | `.1s` | `--duration-fast: 100ms` | Micro opacity fades, tooltips, caret swaps |
| `--speed-regularTransition` | `.25s` | `--duration-slow: 250ms` | Panels, sheets, toasts, height reveals |
| `--speed-slowTransition` | `.35s` | `--duration-drawer: 320ms` | Sidebars, large overlays, drawer peeks (strict `<= 350ms` cap) |

Additional specialized editor timing tokens extracted:
- `--editor-toolbar-reveal-delay: .1s` (100ms wait after text selection before floating toolbar appears)
- `--editor-toolbar-fade-duration: 40ms` (drops to `0s` when moving selection while toolbar is already open)

### Duration Distribution Across `style-*.css`

Top transition durations measured across the entire compiled Linear stylesheet:
`0s` (84) → `.15s` (54) → `.1s` (29) → `.2s` (24) → `.25s` (20) → `80ms` (10) → `.3s` (10) → `.12s` (6) → `.22s` (6) → `.125s` (4) → `.35s` (3) → `.18s` (3).

### Complete 18-Curve Penner Easing System (Extracted Verbatim)

| Family | `ease-in-*` | `ease-out-*` | `ease-in-out-*` |
| --- | --- | --- | --- |
| **Quad** | `cubic-bezier(.55, .085, .68, .53)` | `cubic-bezier(.25, .46, .45, .94)` *(most used in Linear)* | `cubic-bezier(.455, .03, .515, .955)` |
| **Cubic** | `cubic-bezier(.55, .055, .675, .19)` | `cubic-bezier(.215, .61, .355, 1)` | `cubic-bezier(.645, .045, .355, 1)` |
| **Quart** | `cubic-bezier(.895, .03, .685, .22)` | `cubic-bezier(.165, .84, .44, 1)` *(FLIP reorder)* | `cubic-bezier(.77, 0, .175, 1)` |
| **Quint** | `cubic-bezier(.755, .05, .855, .06)` | `cubic-bezier(.23, 1, .32, 1)` *(Linear signature default)* | `cubic-bezier(.86, 0, .07, 1)` |
| **Expo** | `cubic-bezier(.95, .05, .795, .035)` | `cubic-bezier(.19, 1, .22, 1)` | `cubic-bezier(1, 0, 0, 1)` |
| **Circ** | `cubic-bezier(.6, .04, .98, .335)` | `cubic-bezier(.075, .82, .165, 1)` | `cubic-bezier(.785, .135, .15, .86)` |

### Custom Production Curves (JS & StyleX)

| Curve | Linear Source Chunk | Purpose |
| --- | --- | --- |
| `cubic-bezier(.28, .48, .04, 1)` | `shared-OmaMF_xg` (`list-row-shift`) | 300ms list row insertion & sibling FLIP shift (`--ease-list-shift` in Legan) |
| `cubic-bezier(.16, 1, .3, 1)` | StyleX + modals | Command palette / dialog entrance (`--ease-expo-out` in Legan) |
| `cubic-bezier(.32, .72, 0, 1)` | Drawers & peek | iOS/macOS-style drawer slide (`--ease-drawer` in Legan) |
| `cubic-bezier(.43, .07, .59, .94)` | `shared-NwzOx6fi` (220ms) | Gentle review input / sheet settle (`--ease-spring-gentle` in Legan) |
| `cubic-bezier(.2, 0, 0, 1)` | `DesktopNavigator`, `WorkbenchFocusPage` | Material-deceleration blur-fade & additive `translateY` shift (220ms) |
| `cubic-bezier(.34, 1.56, .64, 1)` | StyleX micro-pop | Rare playful overshoot on celebration/badge pop |

---

## 3. Spring Physics Catalog (Extracted from 94 Configs Across JS Chunks)

Linear uses Motion (`framer-motion` / `motion`) for **31 `layoutId`** shared-element morphs, **7 `whileTap`** / **6 `whileHover`** gestures, and spring-driven panels:

| Preset Category | Exact Extracted Parameters | Where Linear Uses It |
| --- | --- | --- |
| **Micro UI snap** | `{ type: "spring", duration: 0.075, bounce: 0 }` | Instant-feel indicator snap (`shared-AjXuYPjz`) |
| **Fast UI glide** | `{ type: "spring", duration: 0.125, bounce: 0 }` | Small badges, compact panels (`shared-AjXuYPjz`) |
| **Standard UI spring** | `{ type: "spring", duration: 0.2, bounce: 0 }` | Popovers, footer bars, sliding tabs (`Footer`, `shared-AjXuYPjz`, `MigrationAssistantPage`) |
| **Panel / Sheet spring** | `{ type: "spring", duration: 0.25, bounce: 0 }` | Resizable drawer / agent panel (`shared-AjXuYPjz`, `shared-OlWL23z3`) |
| **Navigation Rail spring** | `{ type: "spring", duration: 0.3, bounce: 0.1 }` | Rail expand/collapse (`NavigationRailLayout`) |
| **Work / Agent focus card** | `{ type: "spring", stiffness: 420, damping: 32, mass: 0.9 }` | Work session panel & card transitions (`WorkbenchFocusPage`) |
| **PR Guide chapters** | `{ type: "spring", stiffness: 260, damping: 29, mass: 0.9 }` & `{ stiffness: 340, damping: 24, mass: 0.85 }` | AI PR Guide chapter expand & active marker (`PullRequestGuideWidget`) |
| **Developer toolbar** | `{ type: "spring", stiffness: 900, damping: 50, duration: 0.1 }` | Ultra-snappy bottom dock (`DeveloperToolbar`) |
| **Onboarding / Changelog** | `{ type: "spring", stiffness: 280, damping: 18, mass: 0.2 }` | Celebratory modal cards (`ChangelogDialog`, `Onboarding`) |

---

## 4. Web Animations API (WAAPI) & FLIP Patterns (Extracted Verbatim)

Linear reaches for native `Element.prototype.animate()` whenever layout changes dynamically (17 call sites across 9 chunks), keeping animations completely off the React render loop:

### Pattern A — List Row Insert & Sibling FLIP Shift (`shared-OmaMF_xg`)
- **Inserted row:** Two parallel WAAPI animations:
  1. `[{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0)" }]` — `300ms`, `cubic-bezier(0.28, 0.48, 0.04, 1)`
  2. `[{ opacity: 0 }, { opacity: 1 }]` — `250ms`, **`delay: 75ms`**, `ease-out`, `fill: "backwards"`
- **Shifted sibling rows:** `[{ transform: "translateY(${dy}px)" }, { transform: "translateY(0)" }]` — `300ms`, `cubic-bezier(0.28, 0.48, 0.04, 1)`, `id: "list-row-shift"`.
- Cancels any in-flight `list-row-shift` animations before re-measuring on user `pointerdown` / `pointerup` / `keydown`.

### Pattern B — Resource / Card FLIP Reorder (`shared-Ga35ZeC2`)
- Targets elements carrying `data-flip-key`.
- Checks `window.matchMedia("(prefers-reduced-motion: reduce)").matches` first.
- Culls elements outside `viewport ± 400px` (`viewportMargin: 400`).
- Animates `[{ transform: "translate(${dx}px, ${dy}px)" }, { transform: "none" }]` over **`200ms`** with `cubic-bezier(0.165, 0.84, 0.44, 1)` (`--ease-quart-out`).

### Pattern C — Inline Toolbar Blur-Slide Reveal (`shared-GMMFASik`)
- Container expands width (`0px → offsetWidth`, negative `marginInlineStart` compensation) over **`220ms`**, `cubic-bezier(0.23, 1, 0.32, 1)`.
- Inner content enters with `[{ opacity: 0, transform: "translateX(-8px)", filter: "blur(2px)" }, { opacity: 1, transform: "translateX(0)", filter: "blur(0)" }]` over `220ms` with `delay: 40ms`.

### Pattern D — Composer / Drawer Clip-Path Morph (`DesktopNavigator`)
- Morphs outer shell via `clipPath`, scales `[data-composer-content]` from `transformOrigin: "50% 100%"`, and de-blurs text (`opacity: 0, filter: blur(2px) → opacity: 1, filter: blur(0px)`) with `cubic-bezier(0.2, 0, 0, 1)`.

### Pattern E — Additive Stacked Shifts (`WorkbenchFocusPage`, `shared-NwzOx6fi`)
- Uses WAAPI **`composite: "add"`** (`[{ transform: "translateY(${dy}px)" }, { transform: "translateY(0)" }]`, `220ms`, `cubic-bezier(0.2, 0, 0, 1)`) so rapid sequential inserts stack cleanly without snapping or canceling previous motion.

### Pattern F — View Transitions (`startViewTransition`, 11 usages)
- Used selectively for workspace/theme switches and high-level view swaps via `wrapInViewTransition`.

---

## 5. Taxonomy of Linear's 188 Extracted `@keyframes`

All 188 keyframes in `style-*.css` and Sonner fall into **9 functional families**:

1. **Overlay & Entrance (pop / zoom / rise / blur-in):** `sx-14o8evg-B` (`translateY(4px) → 0`), `sx-6eqvi2-B` (`translateY(6px) → 0`), `sx-rngkwq-B` (`translateY(8px) → none`), `sx-aevw0m-B` (`scale(.8) blur(2px) → scale(1) blur(0)`), `sx-iekrje-B` (`scale(.6) → 1`), `sx-qw6dk1-B` (`scale(.5) → 1.15 → 1` micro-pop), `sx-6ylr5f-B` (`clip-path: inset(0 0 0 80px round 14px) → inset(0 round 14px)`).
2. **Toasts (Sonner):** `sonner-fade-in` (`scale(.8) → 1`), `sonner-fade-out`, `sonner-spin`, `swipe-out-{up,down,left,right}`.
3. **Grid Collapse & Label Row Insert:** `sx-g2jgno-B` (`grid-template-rows: 0fr → 1fr`), `sx-147arsm-B` (`1fr → 0fr`), `_newLabelRowEnter_1t4db_1`, `_newLabelRowLeave_1t4db_1`.
4. **Shimmer & Streaming Text:** `sx-13yk7n2-B` (`background-position: 200% → -200%`), `sx-8lg6pe-B` (`180% → -80%`), `_mdStreamFadeIn_18nqr_1`, `editor-agent-word-in-0/1`, `workbench-preview-fade-in/out`.
5. **SVG Stroke Draw & Checkmarks:** `sx-atw9dd-B` (`stroke-dashoffset: 1px → 0`), `sx-1u8hbi1-B`, `sx-5ou7kv-B`, `sx-c5nc68-B`.
6. **Spinners & Activity Pulses:** `sx-1wc8ddo-B` (`rotate 0 → 360deg`), `sx-9brfyo-B` (`opacity 1 → .3 → 1`), `sx-325l0f-B`, `sx-tut5q7-B`.
7. **Focus, Highlight Flash & Diff Tint:** `sx-11yxiib-B` (outline flash), `sx-1vwed9j-B` (ring flash), `editor-diff-code-addition-color-change`, `editor-diff-code-removal-color-change`.
8. **Carets & Collaboration Cursors:** `_ProseMirror-cursor-blink_pz23m_1`, `new-line-caret-blink`, `editor-collab-cursor-fade-out` (`opacity: 1 → 0; scale: .75`).
9. **Scroll-Driven Table Fades:** `tableScrollFadeStartIn` (`--table-scroll-fade-start: 0px → 32px`), `tableScrollFadeEndOut` (`32px → 0px`), `columnResizeHandleFadeIn`, `tableDropIndicatorFadeIn`.

---

## 6. Anti-Flicker, Drag Thresholds & Reduced Motion

| Guard | Exact Value in Linear | Purpose |
| --- | --- | --- |
| **Delayed loader** | `{ delay: 100, minDuration: 500 }` (and `300ms` for audio, `500ms` for upload progress) | Prevents spinner flashes on fast local-first ops; prevents blink-outs once shown |
| **Shimmer reveal delay** | `delay: 200` or `300ms` | Avoids skeleton flicker during instant IndexedDB hydration |
| **Pointer drag activation** | `activationConstraint: { distance: 4 }` | Clicks with 1–3px hand jitter never accidentally start a card drag |
| **Touch drag activation** | `activationConstraint: { delay: 200, tolerance: 5 }` | Prevents scroll gestures from hijacking drag-and-drop |
| **Reduced motion** | 23 `@media (prefers-reduced-motion: reduce)` CSS blocks + JS `matchMedia` check before every WAAPI FLIP | Collapses spatial motion to clean opacity fades; disables active scale & continuous loops |

---

## 7. How Legan Implements Linear's Motion System

Every core technique above is now shipped directly in `/home/quanvm/Legan/app/src/design-system/`:

| Technique | Legan File(s) |
| --- | --- |
| **Speed & Easing tokens** (`--speed-highlight-in: 0s`, `--speed-highlight-out: 150ms`, `--ease-out`, `--ease-quad-out`, `--ease-cubic-out`, `--ease-quart-out`, `--ease-expo-out`, `--ease-list-shift`, `--ease-drawer`, `--ease-spring-gentle`) | `tokens/tokens.css` |
| **Asymmetric 0ms-in / 150ms-out hover** | `List.css`, `Sidebar.css`, `Menu.css`, `CommandMenu.css`, `Button.css`, `IconButton.css`, `Tabs.css`, `SegmentedControl.css`, `Composer.css` |
| **Sliding pill indicator (`layoutId` feel)** | `SegmentedControl.jsx/.css`, `Composer.jsx/.css` |
| **WAAPI FLIP shift & clip-path row insert** (`useFlip` hook with `composite: 'add'`, off-viewport culling, reduced-motion guard) | `hooks/useFlip.js`, wired into `FilterBar.jsx` & `MotionLab.jsx` |
| **Anti-flicker delayed loader** (`useDelayedPending(active, { delay: 100, minDuration: 500 })`) | `hooks/useDelayedPending.js`, showcased in `MotionLab.jsx` |
| **Origin-aware Popover & detached exit ghost** | `overlays/Popover/Popover.jsx`, `overlays/exit.js` |
| **SVG stroke-draw checkmark** (`pathLength="1"` + `check-draw`) | `components/forms/Checkbox/Checkbox.jsx/.css` |
| **Keyboard-instant layers & reduced-motion net** | `overlays/modality.js`, `foundations/motion.css`, `foundations/interaction.css` |
| **Interactive Storybook Lab** (`Foundations/Motion lab`) | `foundations/MotionLab.jsx/.css/.stories.jsx` |
