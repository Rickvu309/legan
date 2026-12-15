# Linear 2026 — Projects, DatePicker, Document editor, New View: UX flow spec

Captured 2026-12-15 from the live signed-in workspace `quanvm` (light theme) with headless Chromium at 1440×900, DPR 1. All measurements are computed styles or bounding boxes read over CDP. Screenshots referenced as `NN-*.png` live next to this file.

Nothing was created or saved. Every modal was closed with Esc, Cancel or navigation. The project's dates, the Demo document's content and AIR-82 were verified unchanged afterwards. The view list is still empty and there is still one project with no updates.

---

## 0. Shared primitives (seen in every flow)

| Primitive | Spec |
|---|---|
| **Popover / combobox menu** | White `lch(100 0 282)`, radius **12px**, shadow `0 6px 18px lch(0 0 0/.02), 0 3px 9px lch(0 0 0/.04), 0 1px 1px lch(0 0 0/.04)`. Opens 0–4px under the trigger, left-aligned with it. The top row is a **36px-tall filter input** with a contextual placeholder ("Change status…", "Change priority…", "Set lead…", "Add labels…", "Dependencies…", "Set project health", "Save to…", "Add Filter…", "Filter…"). Its right side shows the **keyboard chord hint** (e.g. `P` then `S`). Options are **32px** rows, full popover width. A right-aligned **numeric hotkey** (0–6) on status and priority lists. |
| **Nested / sub-menu popover** | Same shell but a heavier shadow: `0 9px 48px lch(0 0 0/.08), 0 6px 24px lch(0 0 0/.1), 0 1px 1px lch(0 0 0/.04)`. Opens to the **left** of the parent when space on the right runs out (filter → Status). |
| **Modal (dialog)** | Panel 920×792 centered (x 260, y 54), radius **21px**, no border, shadow `0 9px 48px lch(0 0 0/.08), 0 6px 24px lch(0 0 0/.1), 0 1px 1px lch(0 0 0/.04)`. The scrim is a grey wash over the app. **Esc closes the whole modal with no "discard?" confirm when it is empty.** An open popover inside eats the first Esc. |
| **Property pill** | 24px tall, radius full, 1px border, white fill, 16px icon + 12–13px label. An unset pill shows the property name as its placeholder (`Lead`, `Members`, `Start`, `Target`, `Labels`…). A set pill shows the value. |
| **Segmented tab pills** (Overview / Activity / Issues; Issues / Projects; Day / Month / …) | 28px tall, radius full. Active: fill `lch(95.5 0 282)` with `aria-pressed=true`. Inactive: white with a 1px border. |
| **Primary button** | Accent fill `lch(53 52.26 286.91)` (Linear indigo), white text, 12px, 24–28px tall, radius full. With an empty name, `Create project` renders as a visibly lighter (reduced-opacity) indigo, not grey. Opacity was not measured. |
| **Text tokens** | Title input 24px/38.4px weight 600, `lch(10 0 282)`. Body inputs 15px/24px weight 450, `lch(20 1 282)`. Placeholder is about `lch(62)`. |

---

## 1. New Project modal  (`/projects/all` → "+ New project")

Screens: `02-new-project-modal.png`, `03-np-*.png`, `04-*.png`, `05-np-milestone-add.png`

### 1.1 Layout (top → bottom, left gutter x=287, content width 866)
1. **Header row** (y 77): team breadcrumb chip `[team-icon Legan]` › `New project` on the left. On the right, a `Create with Agent` outline pill (141×24, sparkle/cursor icon) and a ✕ icon button (28×28, aria "Discard project").
2. **Project icon button** 28×28. A tinted square holds the default "box" icon in the project colour (the colour is random per open: cyan, indigo…).
3. **Project name** — single-line contenteditable, 866×32, placeholder `Project name`, 24px/600. Autofocused.
4. **Summary** — single line, placeholder `Add a short summary…`, 15px.
5. **Property pill row** (y 226, gap 8px, wraps), in order:
   `Backlog` (status, dashed-circle icon) · `No priority` (··· icon) · `Lead` · `Members` · `Start` · `Target` · `Initiatives` · `Labels` · `Dependencies`
6. 1px divider (y ≈ 271).
7. **Description** — rich-text editor, placeholder `Write a description, a project brief, or collect ideas…`. Fills the remaining height.
8. **Milestones card** (bordered, radius 12px, inset 6px from the modal edges): label `Milestones` on the left, `+ Add` ghost button on the right.
9. **Footer** separated by a 1px top border: right-aligned primary `Create project` (109×28).

### 1.2 Pill popovers (all 12px-radius combobox menus unless noted)
| Pill | Popover | Contents |
|---|---|---|
| Icon | 410px tabbed picker (`03-np-icon.png`) | Tabs `Icons` / `Emojis` with an underline indicator. A **colour row** of 9 swatches (grey, slate, indigo, cyan ✓, green, yellow, orange, rose-tan, red), then a vertical divider, then a **custom-colour rainbow** swatch. `Search icons…` input. A scrolling grid of 16px glyphs in category groups (Smileys & People, Animals & Nature, Food & Drink, Activity…), tinted in the chosen colour. |
| Status | 307w | `Backlog 1 · Planned 2 · In Progress 3 · In Trial 4 · Completed 5 · Canceled 6`. Chord `P`→`S`. |
| Priority | 307w | `No priority 0 · Urgent 1 · High 2 · Medium 3 · Low 4`. Chord `P`→`P`. |
| Lead | 199w | `No lead 0`, a group header `Users from the project team`, then people. Chord `P`→`A`. |
| Members | small list | People list (avatar + name). Only one user exists, so multi-select was not exercised. |
| Start / Target | **Fuzzy DatePicker** (see §2) | Title `Start date` / `Target date`. |
| Initiatives | small | `Change initiatives…`. Empty state: `No matching initiatives`. |
| Labels | 307w | `Add labels…`. Empty state: `Start typing to create a new label` (create-on-type). Chord `P`→`L`. |
| Dependencies | 175w | Header `Add dependency`, then `Blocked by…`, `Blocking…`. |

### 1.3 Milestone inline composer (`05-np-milestone-add.png`)
`+ Add` expands the Milestones card **in place**, growing upward to about 200px tall:
- Card title `Create milestone`
- Row: ◇ diamond icon + `Milestone name` (bold placeholder) + a calendar-plus icon button on the right (target date)
- `Add a description…`
- Right-aligned `Cancel` (outline) + `Add milestone` (primary)

---

## 2. Fuzzy DatePicker (Start / Target — the same component everywhere)

Screens: `03-np-target.png`, `04-target-{month,quarter,half-year,year}.png`, `04-target-typed-nextfriday.png`, `04-target-typed-q2-year.png`, `16-dates-start-picker.png`, `17-dates-target-picker.png`

**Shell:** 305px wide, radius **8px** (tighter than menus), 432px tall in Day mode and 332px in the other modes. Anchored under the trigger.

1. **Header label** `Start date` / `Target date` (12px, secondary).
2. **Natural-language input** 271×32, radius 8px, 1px border `lch(86.5)`, focus ring in accent. Placeholder: **`Try: May 2027, Q4, 05/20/2027`**. Autofocused. A clear ⊗ button appears once it has text. An existing value is prefilled **pre-selected** as `MM/DD/YYYY` so typing replaces it.
3. **Granularity segmented row**: `Day | Month | Quarter | Half-year | Year`. Each is 28px tall with fully rounded ends. Active fill `lch(95.5)`.
4. 1px divider, then the **mode body**:
   - **Day**: `December 2026` header with ‹ › (28×28 ghost) on the right. Mon-first weekday header `Mo Tu We Th Fr Sa Su`. 6×7 grid of **26×26 circular** day buttons. The **weekend columns (Sa, Su) sit on a tinted vertical band** `lch(95)` with rounded ends. Outside-month days are muted. **Today** gets a grey filled circle `lch(90.5)`. The **selected** day gets an accent fill `lch(53 52 287)` with white text. In the Target picker the **Start date is ring-outlined** (accent ring with a light tint `lch(94 5 282)`) as a range anchor.
   - **Month**: a scrolling list grouped by year (`2022…2030`). Each year shows a 4-column grid of `Jan…Dec` pills, 85×24.
   - **Quarter**: per year, 4 pills `Q1 Q2 Q3 Q4` (62×24, outlined, radius full).
   - **Half-year**: per year, 2 pills `H1 H2` (132×24).
   - **Year**: full-width rows `2022 … 2031` (271×24).
5. **Fuzzy parsing is live as you type:**
   - `next friday` stays in Day mode and ring-highlights **Dec 25** (no commit until Enter or click).
   - `Q2` **auto-switches the granularity to Quarter**, scrolls to the next upcoming match and ring-highlights **2027 · Q2**.
   - Esc closes **without committing** (verified: project dates unchanged).
6. **Display of fuzzy values** elsewhere: Day → `Dec 2nd` / `Dec 2nd, '26`. Pills keep the calendar icon. Start uses a "calendar-start" glyph and Target a "calendar-flag" glyph, joined by a `→` arrow in the project's Dates row.

---

## 3. Project detail  (`/project/airdesign-…/overview`)

Screen: `10-project-overview.png`

**Chrome:** breadcrumb `[team] AirDesign › [project] AirDesign` + ☆ favorite + ··· actions. Top right: link and bell icons. **Tab pills** `Overview | Activity | Issues` + a "layers" (add view) icon. On the right: insights (bar chart), a details-panel toggle, and `Agent`.

**Main column (≈ 650px):** 36px tinted icon tile, then title 24px/600, then summary 15px. **Two pill rows**: `In Progress · No priority · Lead · Members`, then `[start] Dec 2nd, '26 → [target] Target date · [team] AirDesign · +`. Below that: **Resources** (collapsible, `+ Add`), with a list item `Weekly review (template)`. Then an outlined (1px border, radius 10px) **`✎ Write first project update`** card (full-width, 64px). Then **Description** (`Add description…`) and `+ Milestone`.

**Right panel (≈ 384px, cards with radius 12px):**
- **Properties ▾ (+)** as a label/value grid (label column 96px, 36px rows): Status, Priority, Lead (`Add lead`), Members (`Add members`), **Dates** (`Dec 2nd → Target`), Teams, Slack (`Slack channel`), Initiatives (`No initiative`), Labels (`Add label`).
- **Milestones ▾ (+)** empty copy: "Add milestones to organize work within your project and break it into more granular stages. Learn more".
- **Progress ▾**: legend `■ Scope 4 / ■ Started 2 (yellow) / ■ Completed 0 (indigo)`. A burn-up chart (grey scope line, yellow started curve with an end dot, indigo dashed projection band). X-axis `Dec 2 · Dec 15 · Dec 31`. Segmented `Assignees | Labels` breakdown below.
- **Activity · See all**: a compact feed.

### 3.1 Project Update composer (clicking "Write first project update" jumps to **Activity** tab)
Screens: `11-update-composer.png`, `12-update-health-menu.png`, `14-composer-comment-mode.png`

- Card 696×252, radius **10px**, **1px accent border when focused** `lch(53 52 287)`, shadow `0 3px 6px -2px lch(0/.02), 0 1px 1px lch(0/.04)`.
- **Top-left mode switch** `Comment | Update` (small segmented control; Update active). In Comment mode the card collapses to a plain comment box.
- **Health pill** next to it: `↗ On track` in green text on a green-tinted pill.
  - The menu (175w) has filter `Set project health` and options **On track** (green ↗ circle), **At risk** (yellow), **Off track** (red ↘).
- **Body**: editor placeholder `Write a project update…` (15px).
- **Auto-generated diff block** (left 2px rule, 2-column key/value, 12–13px):
  - `Start date` → `set to Dec 2nd`
  - `Progress since Dec 2` → `0% → 13%`
- **Footer**: `✦ Write with Agent` outline pill on the left. 📎 attach icon and `Post update` (outline until there is content) on the right.

### 3.2 Activity tab (`/activity`) — `15-activity-tab.png`
The composer sits on top, then a vertical feed of 13px system events: `[project-icon] Minh Quân Vũ created the project · Dec 2`. The right panel persists.

### 3.3 Issues tab (`/issues`) — `18-issues-tab.png`
A full issue list scoped to the project, **grouped by status** with tinted 36px group headers (`● In Review 1`, `In Progress 1`, `Todo 2`) and a `+` on hover-right. Rows are 44px: `···` priority, ID (muted), status icon, title, then on the right a sub-issue progress pill `◌ 0/3`, avatar and date. **Sub-issues nest under parents with L-shaped tree connectors** and repeat in context (muted when out of group). The toolbar gains filter and display-options icons. The right panel persists.

---

## 4. Document editor  (`/document/demo-…`)

Screens: `20-document.png`, `21-doc-share.png`, `22-doc-options.png`, `24-doc-created.png`, `26-doc-slash-menu.png`, `26b-doc-slash-arrow.png`, `27/28-doc-slash-menu-*.png`, `29b-doc-slash-nomatch.png`, `31-doc-title-selection.png`

### 4.1 Layout
- Breadcrumb `[ws-avatar] quanvm › Documents › [doc-icon] Demo` + ☆ + ···. Top right: `[building-icon] Share` (ghost, 75×28) + link icon + bell. `Agent` pill floats below on the right.
- **Single ProseMirror surface** 828px wide (content 800px), centered at x 448–1276. The title lives *inside* the editor: a 32px doc icon button, then **title** `Demo` (≈24px bold) with **`+ Add page`** ghost button on the far right of the title row, then a meta chip `[avatar] Created 2d ago`. Body paragraphs are 15px/24px. A drag handle (16×20) appears in the left gutter at x 462.
- **Meta chip popover** (`24`): `Owned by [avatar] Name ▾` / `Created by [avatar] Name  Dec 13, 4:54 PM`.
- Selecting title text shows **no** formatting toolbar; the title is plain text.

### 4.2 Share popover (`21`) — 400w, under the Share button
1. `Add people…` input (focused, accent ring)
2. **People with access**: avatar + name with `Owner` on the right
3. **General access**: `[building] Everyone in the workspace` with an `Edit ▾` dropdown
4. Divider, then footer `[building] Workspace ▾` on the left and `🔗 Copy link` on the right

### 4.3 Document options (···, `22`) — 217w, 14 items
`Move to ⇧P · Add document page · Rename… ⇧R · Duplicate · Share… · Owner ⌥O · Copy ▸ · Add to ▸ · Favorite ⌥F · Remind me ⇧H · Show document history · Show author names ⇧A · Download ▸ · Delete`

### 4.4 Slash command menu (type `/` on an empty line)
- The trigger `/` renders as a **grey inline token**. The query typed after it stays in the token (`/zzqq`).
- Menu 240×496, max height with scroll (scrollHeight 619), anchored 18px below the caret and left-aligned with it. Same shadow as popovers. **Rows 34px, 13px label, 16px leading icon, right-aligned monospace markdown shortcut hint.** The first row is highlighted (`lch(95)` fill, radius 6px). ↑/↓ move the highlight.
- **Items and groups** (1px separators between groups):
  1. `H1 Heading 1  #` · `H2 Heading 2  ##` · `H3 Heading 3  ###`
  2. `Bulleted list  -` · `Numbered list  1.` · `Checklist  []`
  3. `Insert media…` · `Attach files…`
  4. `Blockquote  >` · `Callout  !!` · `Collapsible section  >>>` · `` Code block  ``` `` · `Table  |--` · `Divider  ---` · `Date` · `Diagram` · `LaTeX math block  $$`
- **Filtering** is fuzzy across labels: `/ta` gives **Table, Checklist**. No match gives a single row: **`No results found` + `Dismiss`** link.
- Esc closes the menu but leaves the typed `/text` as plain text.

---

## 5. New View  (`/views` → "+ New view" → `/views/issues/new`)

Screens: `40-views.png`, `41-new-view.png`, `42-view-icon.png`, `43-view-saveto.png`, `44-view-addfilter.png`, `45-view-filter-status.png`, `45b-view-filter-status-sub.png`, `46-view-filter-checked.png`, `47-view-display.png`, `48-view-named.png`, `49-view-projects-tab.png`

**Empty state (`/views`)**: tabs `Issues | Projects | Views`. A centered illustration, then the copy "Create custom views using filters to show only the issues you want to see. You can save, share, and favorite these views for easy access and faster team collaboration. You can also save any existing view by clicking the [icon] icon or by pressing `Alt V`." Buttons: `Create new view` (primary) and `Documentation`.

**Creation is not a modal.** It is a **full-page "unsaved view" editor** whose live preview *is* the real list.

1. **Header card** (1120×137, radius **10px**, 1px border `lch(97.3)`, soft shadow) pinned at the top:
   - Row 1: icon button (28×28, tinted square, default "layers" icon) · **name input** (15px, placeholder = the base view name `All issues` / `All projects`) · on the right `Save to [🔒 Personal ▾]` · `Cancel` (ghost) · **`Create view`** (primary).
   - Row 2: `Description (optional)` (13px), aligned with the name.
   - 1px divider, then row 3: **entity switch** `Issues | Projects` (segmented pills) on the left, and the **filter** (funnel) and **display options** (sliders) icon buttons, 28×28 outlined circles, on the right.
   - Row 4 (only once filters exist): the **filter chip bar** (see below).
2. **Icon picker** (`42`): the same component as the project icon (Icons/Emojis tabs, 9 swatches + custom, search, grouped grid), with grey selected by default.
3. **Save to** menu (`43`, 230w): `Save to…` filter → `Personal`, `Workspace`, team names (`Legan`, `AirDesign`). The pill icon changes: 🔒 for Personal, 🏢 for Workspace. *The default was Personal on the first visit and Workspace on later visits (it remembers the last choice).*
4. **Add filter** menu (`44`, 194w, full-height): `AI filter`, `Advanced filter`, then `Team · Status · Assignee · Agent · Agent Session · Creator · Priority · Labels · Relations · Suggested label · Dates · Project · Project properties · Initiative · Review · Subscribers · External source · Auto-closed · Content · Links · Template`. Hotkey `F`.
   - Typing searches **across property and value** in a wide results list (`Status › Todo  2 issues`, `Dates › Time in current status › 1 week  8 issues`, …).
   - Choosing a property opens a **value sub-menu** to the left (`45b`): checkbox rows with a status icon, the value and a right-aligned **live count** (`7 issues`, `1 issue`).
5. **Filter chip** (`46-view-filter-checked.png`): a segmented, bordered chip **`Status | is | ● In Progress | ×`** (each segment is separately clickable: property, operator, value, remove), followed by a `+` add-filter ghost button. **The list below re-renders instantly** (here, down to one group and one row).
6. **Display options** (`47`, ≈300w): `List | Board` toggle (icon + label, 2 big pills). `Grouping` (with a ⇅ swap icon) `Status ▾`. `Sub-grouping No grouping ▾`. `Ordering` (with a sort icon) `Priority ▾`. `Order completed by recency` toggle. Divider. `Completed issues All ▾`. `Show sub-issues` (on) and `Show triage issues` (on) toggles. Divider. **List options**: `Nested sub-issues Show matching ▾`, `Show empty groups` toggle. **Display properties** as a wrap of toggle chips (filled = on): `ID, Status, Assignee, Creator, Priority, Project, Due date, Milestone, Release, Labels, Links, Time in status, Created, Updated, Pull requests, Sentry issues`.
7. **Projects entity** (`49`): the URL becomes `/views/projects/new`. The name placeholder becomes `All projects` and the preview becomes the projects table (`Name · Health · Priority · Lead · Target date · Issues · Status`). *Switching entity resets the name, description and filters.*
8. **Cancel** and **Esc** both do a history back (no confirm, even with a typed name).

---

## 6. What Legan should replicate (priority order)

1. **One popover primitive**: 12px radius, 3-layer soft shadow, a 36px filter input with a contextual verb placeholder ("Change status…"), 32px rows, a right-aligned numeric hotkey and a chord hint. Status, priority, lead, labels, health, save-to and filter menus are all the same component.
2. **Fuzzy DatePicker** as its own component: the NL input (`Try: May 2027, Q4, 05/20/2027`), a 5-way granularity segmented control, auto-switching granularity from the parsed text, a ring preview before commit, a weekend band, today/selected/anchor states, and Esc that never commits. Use it for project Start/Target and milestone dates.
3. **New Project modal anatomy**: breadcrumb with team chip, then icon, then the big name field, then summary, then a **wrapping pill row** (status → priority → lead → members → start → target → initiatives → labels → dependencies), then the rich description, then an **inline-expanding Milestones card**, then a single primary in the footer.
4. **Icon + colour picker** shared by projects and views: 9 preset swatches + custom, Icons/Emojis tabs, search, grouped grid tinted live.
5. **Project update composer**: Comment/Update mode switch, a health pill (On track / At risk / Off track, green / yellow / red), and an **auto-generated "what changed" block** (date changes, `0% → 13%` progress) above Post.
6. **Project detail split**: a main column with pill rows plus a right properties panel (label/value grid, Dates `start → target`), a milestones card and a progress burn-up. The Overview / Activity / Issues tabs keep the right panel.
7. **Slash menu**: grouped items with markdown shortcut hints (`#`, `-`, `[]`, `>`, `!!`, `>>>`, ```` ``` ````, `|--`, `---`, `$$`), the inline grey `/query` token, fuzzy filtering and a "No results found · Dismiss" state.
8. **New View = inline editor over a live list**, not a modal: a header card (icon, name, description, Save-to scope, Cancel, Create view), an entity switch, and **segmented filter chips (`property | operator | value | ×`)** with instant preview and live counts in value menus.
9. **Share popover**: an invite input, "People with access" and "General access" with a role dropdown, and a footer with scope + Copy link.

## 7. Notes / caveats
- Linear binds single-key shortcuts globally (`Esc` = back on document and new-view pages; letters act on a selected list row). Legan's Storybook interactions should keep that in mind if they emulate hotkeys.
- A pre-existing draft ("Automations · Triage agent") appeared under Drafts during the session. It was not created by this run and was left untouched.
- Emoji tab, the Members multi-select with existing members, `Create with Agent`, `Write with Agent` and `+ Add page` were not exercised, because they would create content or start agent runs.
