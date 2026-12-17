# Linear grid and ratios

Canonical engineering spec for Legan's Linear parity. Every number below was measured on 2026-12-15 from the live, signed-in Linear web app at 1440×900, DPR 1, light theme. Measurements use `getBoundingClientRect` and `getComputedStyle` over CDP in chrome-headless-shell. All values are CSS px unless marked otherwise.

The [typography comparison](LINEAR-TYPOGRAPHY.md) covers the 2× public demo, including optical size, number spacing, word wrapping and screenshot density. The machine-readable copy is [`app/scripts/linear-spec.json`](../app/scripts/linear-spec.json). [`app/scripts/check-linear-parity.mjs`](../app/scripts/check-linear-parity.mjs) loads its thresholds from that file.

Screens measured: My issues (board), a team's All issues (list with sub-issue tree), issue detail (AIR-82), project overview, a document, the Filter menu, the Issue options menu and the command menu (⌘K). The session was read-only: it only navigated, hovered, opened menus and pressed Esc.

## Legan adaptations

Legan copies Linear's geometry and behavior with three deliberate differences:

| # | Linear | Legan |
|---|---|---|
| 1 | Workspace initials avatar in the rail workspace button | `LeganLogo` in the same 38×32 button slot |
| 2 | "Workbench" (rail item, routes, labels) | "Work" in every visible string. The route may stay `/workbench`. |
| 3 | Linear Blue `#5e6ad2` (`rgb(94, 106, 210)`) as the accent, focus ring and primary | Legan Green `#288164` (`rgb(40, 129, 100)`); hover `#207056` |

`check-linear-parity.mjs` enforces 2 and 3 on every `Pages/*` story. Visible text must not contain "Workbench". Controls must not use Linear Blue. Every `.btn.primary` must be Legan Green.

## Key ratios

| Relation | Value | Ratio |
|---|---|---|
| Rail : sidebar : panel width | 48 : 244 : 1140 | ≈ 1 : 5.1 : 23.75 |
| Panel inset (top, right, bottom) | 8 | 1/6 of the rail; 1/4 of a rail item |
| Rail item : rail | 32 : 48 | 2/3; 8px side gutters |
| Rail item pitch | 38 = 32 + 6 | |
| Sidebar nav item pitch | 29 = 28 + 1px top and bottom margin (margins collapse to 1) | |
| Panel header : toolbar : list row | 44 : 44 : 44 | One 44px vertical module |
| Group head : row | 36 : 44 | 0.82 |
| Control : header | 28 : 44 | 8px above and below each control |
| Icon : icon button | 14 : 28 | 1/2, with a 7px optical inset |
| Icon button pitch | 34 = 28 + 6 | |
| Sub-issue indent step | 24 | Equals the status icon column (14 + 10) |
| Board column pitch | 348 | Card 324 + 2×8 padding + about 8 gap |
| Command menu width : viewport | 720 : 1440 | Exactly 1/2, centered (left 360) |
| Command menu top : viewport | 117 : 900 | ≈ 13% |
| Menu row : command row | 32 : 46 | |
| Detail main column | 800 (project, document) or 610 (issue with inspector) | Centered in the panel |
| Type ramp | 11 / 12 / 13 / 15 / 18 / 20 / 24 / 36 | 13 is the UI base and 15 the reading base |

## 1. Frame geometry

| Part | Measure | Value |
|---|---|---|
| Rail | width | **48** (x 0–48) |
| Rail item | size / radius / x | 32×32, r 8, x 8 (8px gutters) |
| Rail item | first y / pitch / gap | 59 / 38 / 6 |
| Rail item icon | size | 14 |
| Rail bottom items | y | 827 and 865 (help, changelog); help is round (r 9999) |
| Workspace button | box | 38×32 at (8, 14), r 8; avatar 24, padding-left 4, a 10px chevron at x 36 |
| Sidebar | width | **244** (`--sidebar-width: 244px`; the CSS var is 292 when it includes the rail). The 1440 layout measured only the default width; the resize min and max are set in JS, not CSS. |
| Sidebar header | height / padding | 52 / 0 12; title "Home" 13/500 at x 68 |
| Sidebar header buttons | size | 28 round, at x 216 and 252 (8px gap) |
| Nav item | box | 220×28, r 8, margin 1 0, pitch 29 |
| Nav item | padding / icon / gap | 0 9 0 8 / 14 / 6 |
| Nav item | type | 13px / 500, `transition: color .15s` |
| Nav item selected | background | `lch(89.54 0.5 282)` |
| Section header ("Workspace") | box / type | 215×28 at x 65, r 8, padding 0 4; 12px / 500 muted |
| Team sub-nav | indent | margin-left 19 (x 79, width 201) |
| Trailing row button ("Team menu") | size | 24 round at x 254 |
| Panel (`main`) | box | x 292, y 8, 1140×884 |
| Panel insets | top / right / bottom / left | **8 / 8 / 8 / 0** (meets the sidebar flush) |
| Panel | radius / border | **12** / `1px solid lch(95.24 0 282)` |
| Panel | shadow | `0 3px 6px -2px rgb(0 0 0/.02), 0 1px 1px rgb(0 0 0/.04)` |
| Panel / shell background | | `lch(97.94 0.5 282)` / `lch(94.44 0.5 282)` |

## 2. Header and toolbar rhythm

| Part | Measure | Value |
|---|---|---|
| Panel header | height | **44** (panel top 8 to 52) |
| Header title | inset / type | x 311, 18px from the panel's left edge (with an optional 28px Menu button at x 301 first) / 13px 500 |
| Breadcrumb | type / separator | 13/500; "›" in the muted color; crumb link r 6–8, padding 2 4 |
| Header buttons | size | 28 high, round |
| Label button ("New issue") | box | 102×28, padding 0 10 0 8, icon 14, icon→label 6, 12px/500 |
| Toolbar | height / inset | **44** (52 to 96) / x 301 (8px from the panel edge) |
| View tab pill | box | 28 high, r 9999, padding 0 10, `1px solid transparent` border, 12px/500 |
| View tab pills | gap | 8 (Assigned 301–380, Created 388) and 4 on team views (Active 301–361, Backlog 365) |
| Tab selected / idle background | | `lch(93.48 0.5 282)` / `lch(99.997 0.5 282)` |
| Icon buttons | size / gap / pitch | 28 round / 6 / 34 (Filter 1291, Display 1325, Insights 1359, Details 1393) |
| Icon button icon | optical size | 14 (7px inset) |
| Right edge | trailing control | ends at x 1421, 10px from the panel's right edge |
| Content start | y | 96 |
| Control transition | | `border .15s, background-color .15s, color .15s, opacity .15s` |

## 3. List and table rhythm

| Part | Measure | Value |
|---|---|---|
| Group head | box | x 301, width 1112, **36** high, r 8, background `lch(94.44 0.5 282)`, padding-right 8 |
| Group head inset | | 8 from the panel on both sides |
| Group chevron | | 20×20 round button at x 309, padding 2 |
| Group title / count | type | 13/500 / 13/450 **tabular-nums**, count gap 8 |
| Group trailing "+" | | 24 round at x 1381 |
| Row | box | full panel width (1128), **44** high, r 8, `display: grid`, column gap 8 |
| Row columns (x) | | checkbox 313 · priority 335 (16) · ID 359 · status 413–437 (14) · title 437 · chips right-aligned to 1303 · avatar 1311 (18) · date right edge 1395 |
| ID | type | 13px / 450, letter-spacing **-0.26px** (−0.02em), muted |
| Title | type | 13px / 500, single line with ellipsis; the only column that shrinks |
| Chips | box | 24 high, r 9999, 12px/450 |
| Date | type | 12px / 450, right edge 26 from the panel's right edge |
| Sub-issue tree | indent step | **24** (ID at 359 → 383 → 407) |
| Tree connector | stroke | 1px vertical line, 16 tall, at left 27.5 + 24n; elbow is a 10×9 SVG at the row's vertical center (top 15) |
| Hidden-rows footer | | "7 issues" 12/500 tag (r 3, padding 3 5) plus a "Show options" 24-high pill |

## 4. Board and card geometry

| Part | Measure | Value |
|---|---|---|
| Column pitch | | **348** (head x 315 → 663 → 1011) |
| Column | width / gap | about 342 / about 6 (read from the screenshot) |
| Column head | height | 50 (98 to 148); title 13/500, count 13/450 tabular, gap 8; two 24px round buttons |
| Card | box | **324** wide, r **8**, padding 8, background white `lch(100 0 282)` |
| Card | shadow | `0 0 0 1px lch(0 0 0/.029), 0 3px 6px -2px lch(0 0 0/.02), 0 1px 1px lch(0 0 0/.04)`: a hairline drawn as a shadow, with no border |
| Card | gap | 8 (card 155–273, next 281) |
| Card ID → title | | ID 12/450 ls −0.24 at y 164; title 13/16/500 at y 185 (status icon 14, gap 6) |
| Title → chips | | 10 (title bottom 201 → chips 211) |
| Card chip | | 24 high, r 48, padding 0 8, `1px solid` border, 12/450 |
| Card meta ("Created Dec 15") | | 12/450 muted, 10 below the chips |
| Avatar | | 18 round, top-right at inset 8 |
| Add-issue button | | 322×28, r 9999, background `lch(100 0 282/.5)` |
| Hidden columns | header | "Hidden columns" 24-high pill, 12/500 |
| Hidden columns | item | 13/500, pitch **48**, item about 36 high, raised white card |

## 5. Detail and inspector geometry

| Part | Measure | Value |
|---|---|---|
| Issue main column | | x 361, width **610**, wrapper padding-left 24 |
| Issue title | | y 112, **24/32/600, ls −0.16** |
| Issue description | | 15/24/450, ls −0.1, 24 below the title |
| Sub-issues header | | 105×24 pill; "Sub-issues" 12/500 and "0/3" 12/450 |
| Sub-issue row | | 616 wide, **36** high, r 8 |
| Activity heading | | 15/23/600 |
| Activity line | | 12/16.8/450, pitch about 29, 14px avatars |
| Inspector | | x 1014, width **363** (to 1377); no border, the panel color shows through |
| Inspector section heading | | 13/500 muted, padding 0 8 |
| Inspector section gap | | about 33 (section ends to the next heading) |
| Heading → first property | | 26 |
| Property row | | 28 high, pitch **32**, r 9999, padding 0 10 0 6, icon 14, label at +28 |
| Project overview column | | x 462, width **800**, centered in the panel (center 862) |
| Project icon | | 36×36, r 6, tinted background |
| Project title | | y 208, 24/32/600 ls −0.16 |
| Project property chips | | 28 high, r 9999, padding 0 10 0 8, 12/450, gap 8, row gap 6 |
| Project update card | | about 832 wide (446 to 1278), raised with a hairline, about 66 high |
| Document | | column 800 wide (x 462), wrapper 828 with padding 0 14; title 24/32/600 at y 161 |

## 6. Overlays and popovers

| Part | Measure | Value |
|---|---|---|
| Anchor gap | | **4** (Issue options trigger bottom 44.5 → menu top 49); the menu's start edge aligns to the trigger's x (705 = 705) |
| Menu | box | width **240** (min 229), r **12**, `1px solid lch(90.55 0 282)` |
| Menu | shadow | `0 6px 18px lch(0 0 0/.02), 0 3px 9px lch(0 0 0/.04), 0 1px 1px lch(0 0 0/.04)` |
| Menu | padding-y | 7 from the outer edge, 1 of it the border (6 inside) |
| Menu row | | **32** high, padding 0 18 0 14, 13px/450, icon 14 with the label at +24 |
| Menu separator block | | 12 (row bottom 539 → next row 551) |
| Menu search field | | 36 high, with a Kbd hint on the right |
| Command menu | box | **720×450** at (360, 117), r **12**, same border as menus |
| Command menu | shadow | `0 9px 48px lch(0 0 0/.08), 0 6px 24px lch(0 0 0/.1), 0 1px 1px lch(0 0 0/.04)` |
| Command menu | backdrop | none (transparent, no dimming) |
| Command menu input | | 40 high, padding 11 12, placeholder "Type a command or search…" |
| Command menu group label | | 30 high, 12/500 muted, padding 8 12 |
| Command menu row | | **46** high, padding 0 12, label 13/450, icon 14 at x+12 |
| Kbd (command menu) | | 23.2 high, min-width 20, padding 4, r **3**, 12/450, `1px solid lch(97.3 0 282)`, no shadow, transparent background |
| Kbd (menus) | | 19.2 high, min-width 18, padding 2, r 4, 12/400 |
| Key sequence | | `N` then `P` with a "then" word at 12/450 muted between the keys |
| Dialog | | r **12** for small dialogs ("Add link to workspace", public demo at 2×; title 15/500, content inset 32). The New issue composer is r **21** with the command menu shadow (live). Legan keeps a 24 inset for now. |
| Menu shortcut (live) | | Plain text, no key cap: keys 12/500 and "then" 12/450 in `lch(40 1 282)`, 3px apart, ending 18px from the row's right edge. The search field's hint keeps the 19.2px key cap. |
| Workspace menu (live) | | 229 wide (fits its longest row), at trigger x + 5 and 5px below it. Groups: Preferences… / Workspace settings, Invite and manage members / Switch workspace ▸, Log out. Shortcuts 11/500 with an 11/450 "then": `G then S`, `G then K`, `O then W`, `Alt ⇧ Q`. No header. |
| Workspace button (live) | | Logo 24 with r 8; a 10px chevron in the muted color at x 36 |
| Tooltip (live) | | r 8, `1px solid lch(91.9 0 282)`, shadow `0 3px 6px -2px lch(0 0 0/.02), 0 1px 1px lch(0 0 0/.04)`, padding 5 8, label 11/450/16.5 in `lch(20 1 282)`, 8px from the trigger. Keys: 18×18 caps, r 4, the same 1px border, 11/400 in `lch(40 1 282)`, 3px apart with a 10/450 "then"; 8px after the label. 30 high with keys. |
| Command menu, no results (live) | | The card shrinks to its content (134 high with Linear's "Quick results" heading): a 46px row with a search icon and "No results found" in the primary text color. |
| Sidebar counts (live) | | 11/450 muted, tabular, 9px from the row's right edge |
| Team row (live) | | A toggle, padding-left 9, icon 14 then the name 7px after it, a 16px caret 6px after the name in `lch(62.33 1.25 282)`. Its pages indent 19 with padding-left 6. |

## 7. Typography

Font family is `"Inter Variable", "SF Pro Display", -apple-system, …`. Body font-size is 16; UI text sets its own size.

| Role | size / line-height / weight / letter-spacing |
|---|---|
| Document or issue title | **24 / 32 / 600 / −0.16** |
| Page title (panel header) | 13 / 16 / 500 |
| Section heading (Activity) | 15 / 23 / 600 |
| Body (description, editor) | 15 / 24 / 450 / −0.1 |
| UI label (nav, row title, menu) | 13 / – / 500 (rows) or 450 (menus) |
| Caption / meta | 12 / 16.8 / 450 |
| Tab pill and button label | 12 / – / 500 |
| Issue ID | 13 / – / 450 / −0.26 (list); 12 / 450 / −0.24 (card) |
| Count (group, badge) | 13 or 12 / 450, **tabular-nums** |
| Kbd | 12 / 13.2 / 450 |

Linear's size tokens: micro 11, mini 12, small 13, regular 15, large 18, title3 20, title2 24, title1 36. Weight tokens: light 300, **normal 450**, medium 500, semibold 600, bold 700. "Normal" body text is 450, not 400.

## 8. Micro-details

| Detail | Value |
|---|---|
| Hover highlight | appears instantly (`--speed-highlightFadeIn: 0s`) and fades out over **.15s** (`--speed-highlightFadeOut`) |
| Transition speeds | quick .1s, regular .25s, slow .35s; control colors .15s |
| Press | `transform: scale(.97)` on buttons (`.94` on small icon buttons), only when `prefers-reduced-motion: no-preference`; the pressed background darkens by about 4 L (`lch 99.997 → 95.883`) |
| Hover gating | every hover rule sits inside `@media (any-hover: hover) and (any-pointer: fine)`, so touch never gets sticky hovers. Headless browsers report no fine pointer, so hover colors were read from tokens. |
| Cursor | `default` on every control, links included; no pointer hand |
| Tabular numbers | group counts, sidebar badges and the "0/3" progress counts |
| Scrollbar | `--scrollbar-width: 10px`, thumb `lch(64.94% 1.25 282)`, hover `lch(65.44%…)`, active `lch(64.64%…)` |
| Focus ring | `1px solid` accent (`--focus-ring-width: 1px`). In Legan the accent is Green. |
| Easing | ease-out-quad `cubic-bezier(.25,.46,.45,.94)` (sidebar margin, .25s), ease-out-quint `cubic-bezier(.23,1,.32,1)` |
| Control border | 1px transparent border on pills, so selected and idle states keep the same box |
| Avatars | 18 in rows, 14 in inspector and activity, 24 for the workspace |
| Truncation | ellipsis on titles and crumbs only; IDs, counts, dates and chips never truncate |

## Legan today vs Linear

Measured on the Legan Storybook `Pages/*` stories (`VERBOSE=1` in the parity script prints these):

| | Linear | Legan |
|---|---|---|
| Rail | 48 | 48 |
| Panel radius | 12 | 12 |
| Panel header | 44 | 44 |
| Panel inset | 8 8 8 0 | 8 8 8 0 (`.panel { margin: 8px 8px 8px 0 }`) |
| Sidebar | 244 | 218 (`.side`, border-box, 12px padding inside); 26px narrower than Linear |
| Toolbar | 44 (52–96) | 46 (`.panel-tools`) |

## Verification

```sh
cd app
npx storybook build -o storybook-static --quiet      # or reuse an existing build
node scripts/check-linear-parity.mjs storybook-static
# ONLY='^pages--' to check a subset, VERBOSE=1 for per-page measurements, CHROME=/path/to/chrome-headless-shell to override the binary
```

By default the script loads every `Pages/*` story in `index.json`. It prints a pass/fail table with a row for each section it checked, and it exits non-zero when any check fails.
