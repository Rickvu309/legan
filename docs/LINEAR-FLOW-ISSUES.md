# Linear Issue flows: UX spec

These notes come from the live, signed-in Linear app on 2026-12-15. I drove an isolated headless Chromium profile (`/tmp/linear-flow-1`) at 1440×900 in light theme. All PNGs named below are in this folder. Measurements come from `getBoundingClientRect` and `getComputedStyle`.

Nothing was mutated. Each menu was closed with Esc. Filters were cleared. The `/assigned` layout was switched from Board to List and back to Board. The selection was cleared.

---

## 0. Shared popover grammar (applies to every menu below)

Every menu in these flows is built from the same parts.

| Part | Value |
|---|---|
| Surface | `role=dialog`, bg `lch(100 0 282)`, **radius 12px**, padding 0, no visible border |
| Shadow | `0 6px 18px lch(0 0 0/.02), 0 3px 9px lch(0 0 0/.04), 0 1px 1px lch(0 0 0/.04)` |
| Search header | Always present. 36px input row, 13px placeholder, followed by a hairline divider. The placeholder is specific to the menu: "Add Filter…", "Filter…", "Change status…", "Set priority to…", "Assign to…", "Add labels…". A 1-key shortcut hint (F, S, P, L, A) sits right-aligned in a small kbd box. |
| Item | **32px tall**, 13px Inter 400, padding `0 18px 0 14px` (`0 14px` when there is no trailing column). Hover is a full-width rounded highlight inset about 6px from the menu edge. |
| Item anatomy | `[checkbox slot (multi-select only)] [16px icon] label … [meta: count / "2 issues" / shortcut] [✓ if current] [▸ if submenu]` |
| Separator | 12px tall block with a centered 1px line |
| Section header | 12px muted text ("Team labels", "Workspace labels", "Frequently used", "Other agents", "New user", "Cloud", "Local") with no hover |
| Submenu | Opens on hover with no click. It is placed beside the parent and flips to the left when there is no room on the right (the Filter → Status submenu opened left). Its top aligns with the hovered row. Submenus have their own search input. |
| Type-to-search | The context menu has a hidden input. Typing filters across all submenus and flattens the results into breadcrumb rows ("Set priority to › Low", "Copy › Everything as Markdown  Ctrl Alt C"). The menu grows wider to fit (191px → 320px). |
| Status/priority numbering | Status and priority pickers show a digit hotkey per row: Backlog 1, Todo 2, In Progress 3, In Review 4, Done 5, Canceled 6, Duplicate 7, Triage 0. Priority: No priority 0, Urgent 1, High 2, Medium 3, Low 4. |
| Widths | Root filter menu 194px. Value and status submenus 230px. Detail-sidebar pickers 262px. Context menu 191px. Operator menu 175px. Build agent menu 190px. Environment menu 239px. Model menu 175px. |

---

## 1. Filter flow (`/issues/subscribed`)

**Toolbar:** four 28×28 round icon buttons at the top right of the tab row: Filter, Display, Insights, Details. They have a 1px transparent border, are fully rounded, and their bg is `lch(99.997 .5 282)`. Tooltips: "Show display options ⇧ V"; the Filter shortcut is **F**.

### 1a. Filter menu (`10-filter-menu.png`)
The menu is anchored under the Filter button and right-aligned to it, at 194×803. It starts with the input "Add Filter…" and the hint `F`.

```
AI filter
───
Advanced filter
───
Status ▸ · Assignee ▸ · Agent ▸ · Agent Session ▸ · Creator ▸ · Priority ▸ · Labels ▸
Relations ▸ · Suggested label ▸ · Dates ▸
───
Project ▸ · Project properties ▸ · Initiative ▸ · Review ▸
───
Subscribers ▸ · External source ▸ · Auto-closed (toggle, no ▸) · Content ▸ · Links ▸ · Template ▸
```
Every row has a 16px line icon. Hovering a row opens its value submenu.

### 1b. Value submenu (`11-filter-status-submenu.png`, 230×307)
- The input reads "Filter…". Rows: Triage, Backlog, Todo `2 issues`, In Progress `1 issue`, In Review `1 issue`, Done `1 issue`, Canceled `4 issues`, Duplicate.
- Each row shows a **live match count** right-aligned in muted 12px text. Rows with no matches show no count.
- A checkbox slot sits left of the icon and appears on hover (`12-…hover-todo.png`).
- **Clicking a row applies the filter immediately and closes both menus.** There is no Apply button.
- The Labels submenu (`20-…`) groups by label group: "No labels 4 issues", "Agent", "Feedback", and "Type › Bug" (a group label shows as a breadcrumb).

### 1c. Active filter bar (`14-filter-pill-bar.png`, `21-filter-two-pills.png`)
- A new **row appears under the toolbar**. It is a full-width rounded panel (bg about `lch(95)`) with about 44px of height. The list content shifts down; there is no animation.
- Each filter is one **segmented pill**, 24px tall, with a 1px `lch(0 0 0/.105)` outer border, **8px radius**, and 1px internal dividers `lch(84.44)`. The segments are:
  1. Field: "Status". It is a static label.
  2. Operator: "is". It is a button, 12px/400, padding `0 6px`.
  3. Value: icon + "Todo". It is a button with `aria-label=Status` and opens the value menu.
  4. ✕ remove, 24px wide, with right corners `0 7.5 7.5 0`.
- After the last pill comes a **+** icon button (24×24, "Add another filter").
- The right side holds **Clear** (ghost pill, 24px, padding `0 8px`) and **Save** (pill with bg, "Create new view…").
- Multiple values collapse to "**2 statuses**" with stacked status icons. The operator auto-changes from "is" to "**is any of**".
- Content effects:
  - The parent of a matching sub-issue still shows, **dimmed** as context.
  - Under the list sits a footer line: "**7 issues** hidden by filters   Clear Filters ✕".
  - When zero issues match, the page shows an empty state: an illustration, "No issues matching the filters", and a bordered card reading "9 issues hidden by filters  Clear Filters ✕" (`21-…`).

### 1d. Operator dropdown (`15-…`, `19-…`, `22-…`)
The menu is 175px wide and anchored under the operator segment. It has no search input. The options depend on the field and the number of values:

| Field / values | Options |
|---|---|
| Status, 1 value | `is` · `is not` |
| Status, 2+ values | `is any of` · `is not` |
| Labels | `include` · `do not include` |

(The brief guessed "includes" for Status. Status has no includes operator. Labels uses include / do not include.)

### 1e. Value dropdown from the pill (`16-filter-value-menu.png`)
The header reads "Status". **Selected values are pinned at the top with a checked checkbox, then a separator**, followed by the remaining values. Clicking toggles the value; the menu stays open for multi-select.

### 1f. Clear
**Clear** removes the whole bar in one action (`24-filter-cleared.png`).

---

## 2. Display options flow (`/issues/assigned` = Board, `/issues/subscribed` = List)

### 2a. Popover (`31-display-popover-assigned.png`, Board mode, 302×593)
The popover is anchored under the Display button and right-aligned to it. It has the same surface and 12px radius as the other menus. Its contents, top to bottom:

1. **Layout tabs:** two equal pills, "≡ List" and "▦ Board", each 137×28, 9999px radius, 12px text. The active tab has bg `lch(95.5)` and text `lch(10)`. The inactive tab has a white bg, a hairline border, and text `lch(40)`. Tooltip: "Toggle layout view  Ctrl B".
2. **Rows of label + 160×24 select** (select radius 8px, padding `1px 18px 1px 8px`, 12px text, chevron on the right):
   - Board mode:
     - `Columns [⇅ group-order btn] Status`
     - `Rows  No grouping`
     - `Ordering [↧ direction btn] Created`
     - `Order completed by recency [switch]`
   - List mode:
     - `Grouping  No grouping`
     - `Ordering [↧] Created`
   - The 24px round icon button between label and select toggles direction.
3. A divider, then:
   - `Completed issues  Past day`
   - `Show sub-issues [switch on]`
   - `Show triage issues [switch on]`
4. A divider, then a mode-specific section:
   - **Board options:** `Show empty columns [switch]`
   - **List options:** `Nested sub-issues  Show matching`
5. **Display properties:** wrapping chips, 24px tall, 9999px radius, padding `0 8px`, 12px text, 5px gap.
   - **On** chips are filled `lch(94.9)` with text `lch(10)`.
   - **Off** chips are white with a hairline outline and text `lch(40)`.
   - Order: ID, Status, Assignee, Creator, Priority, Project, Due date, Milestone, Release, Labels, Links, Time in status, Created, Updated, Pull requests, Sentry issues.

The switches are 22×14 pills. On is accent `lch(53 52 287)`; off is `lch(82.5)`.

### 2b. Select menus (`32`–`35`)
These are compact listboxes **matched to the select width (160px)**, with **24px rows**, padding `4px 0`, and a ✓ on the current value. They differ from the 32px command menus.
- Columns / Grouping: Status, Status type, Agent, Project, Priority, Cycle, Label, Label group, Parent issue, Team.
- Rows: No grouping + the same list.
- Ordering: Manual, Title, Status, Priority, Agent, Estimate, Updated, Created, Due date, Link count, Time in status.
- Completed issues: All, Past day, Past week, Past month, Current cycle, None.

### 2c. List ↔ Board transition (`36`, `37`, `38`, `39`)
- The swap is **instant**; there is no crossfade (at 120ms the content is already in List).
- **The popover stays open.** It reflows in place (height 593 → 529):
  - "Columns/Rows" collapse to "Grouping".
  - "Order completed by recency" disappears.
  - "Board options" becomes "List options".
- The toolbar does not change; the same four icon buttons and tabs stay put.
- Board → List: the horizontal kanban with the "Hidden columns" rail becomes tree rows with sub-issue connector lines. The "1 issue hidden by display options · Show options" footer stays.

---

## 3. Right-click context menu

### 3a. Row on `/issues/subscribed` (`50-context-menu-row.png`, 191×670)
The menu opens at the cursor and is clamped to the viewport; it shifted up to fit 670px. **The right-clicked row gets a hover bg and shows its checkbox** while the menu is open.

```
◐ Status            S  ▸
▮ Priority          P  ▸
👤 Assignee          A  ▸
📅 Due date        ⇧ D  ▸
🏷 Labels            L  ▸
⬡ Project         ⇧ P  ▸
⋯ More properties      ▸
───
⊕ Create related       ▸
⚑ Mark as              ▸
───
⧉ Copy                 ▸
↻ Convert to           ▸
⧉ Make a copy…
✥ Move                 ▸
↗ Open                 ▸
↗ Open in      W then O ▸
───
☆ Favorite        Alt F
🔕 Unsubscribe      ⇧ S
⏰ Remind me       ⇧ H  ▸
───
🗑 Delete     Ctrl Delete
```
Shortcuts are muted 12px text and sit to the left of the ▸ caret. Keys render as glyphs: `⇧`, "Ctrl", "Alt", and "W then O" for chords.

**Submenus:**

| Submenu | Search input | Items |
|---|---|---|
| Status (`51`, 230×307) | "Change status…" | Backlog 1 … Duplicate 7, Triage 0. The current value has a ✓ and the row's highlight. |
| Priority (`52`) | "Set priority to…" | No priority 0 ✓, Urgent 1, High 2, Medium 3, Low 4 |
| Mark as (`53`) | — | Parent of…, Sub-issue of… `Ctrl ⇧ P`, Related to… `M then R`, Blocked by… `M then B`, Blocking… `M then X`, Duplicate of… `M then M` |
| Copy (`54`, 272px) | — | ID `Ctrl .`, URL `Ctrl ⇧ ,`, Title `Ctrl ⇧ '`, Title as link `Ctrl C`, ─, As Markdown, Everything as Markdown `Ctrl Alt C`, As prompt `Ctrl Alt P`, ─, Branch name `Ctrl ⇧ .` |
| Create related (`55`) | — | Issue…, Sub-issue… `Ctrl ⇧ O`, Parent issue…, Blocked issue…, Blocking issue… |
| More properties (`56`) | — | Team `Ctrl ⇧ M`, Release `Alt R`, Add link… `Ctrl Alt L`, Add pull request…, Add document, ─, Rename… `⇧ R` |

Typing in the menu shows the flattened search (`57-ctx-type-filter.png`).

### 3b. Card on `/issues/assigned` board (`61-context-menu-card.png`)
The card menu matches the row menu, with three differences:
- It **adds "Remove ▸"** after Mark as, for removing a relation or parent.
- It **drops "Unsubscribe"**, because the user is the assignee here.
- Its Assignee submenu (`62`) reads:
  - "Assign to…"
  - No assignee 0, [signed-in person] ✓ 1, Linear 2
  - *Other agents*: Build, GitHub Copilot, Warp
  - *New user*: Invite and assign…

Its Labels submenu (`63`) reads "Add labels…", then *Team labels* (Agent, Feedback), then *Workspace labels* (Type ▸, AI Quality). The menu is contextual: items depend on the user's relation to the issue.

---

## 4. Multi-select and the bulk SelectionBar (`/issues/subscribed`)

- Each row has a **12×12 checkbox at x=313** in the left gutter. It has opacity 0 and appears on row hover (`70`).
- The two ways to select:
  - Click the checkbox.
  - Hover a row and press **`x`**.
- Selected rows (`72-two-selected-bulkbar.png`):
  - The checkbox fills with the accent `lch(53 52 287)` and has a 3px radius.
  - The row gets an accent tint, about `lch(94 4 287)`.
  - **Adjacent selected rows merge into one rounded block**, rounded only at the outer corners, with no gap between them.
- **Bulk bar:**
  - It floats bottom-centre over the content area, with its bottom about 16px above the panel edge, at **224×44**.
  - It is a **fully rounded pill** (9999px) in white with the standard menu shadow.
  - Contents: `2 selected` (13px; the number is medium weight and "selected" is muted), then a `⌘ Actions` pill button (87×28, hairline border, "Open command menu"), then a `✕` 28×28 round ghost button ("Clear selected").
- **Actions** opens the **command palette**, scoped to the selection (`74`):
  - It is centred near the top, about 718px wide.
  - Input: "Type a command or search…"
  - *Workbench*: Open in workbench `Ctrl Alt J`
  - *2 issues*: Assign to… `A`, Assign to me `I`, Change status… `S`, Set priority… `P`, Add to project… `⇧ P`, Change or add labels… `L`, …
  - Palette rows are 46px tall and shortcuts render as boxed kbd keys.
- **Right-clicking a selected row** gives the bulk context menu (`75`). It is the row menu minus the single-issue items (Convert to, Make a copy…, Open in), **plus "▶ Run automation…"** before Delete.
- **Esc** clears the selection and the bar disappears (`76`).

---

## 5. Issue detail pickers (`/issue/AIR-86/test-demo`, `80-issue-detail.png`)

**Right sidebar:**
- Top: the **Build split button**:
  - "▷ Build" is 69×28.
  - A "⌄" chevron segment (28×28) sits flush against it, with radius `0 9999 9999 0`.
  - The two form one pill with a hairline border.
- Below it are ghost rows: "☁ Automatic" (environment) and "⟨⟩ Auto" (model).
- Then sections, each with a 13px muted header:
  - **Properties**: Todo, AirDesign (team), Set priority, [assignee].
  - **Labels**: Add label.
  - **Project**: AirDesign.
- Each value is a **28px ghost pill**: radius 9999px, padding `0 10px 0 6px`, 13px/500, icon + text. A grey fill appears on hover or when open.

| Trigger | Popover | Placement | Contents |
|---|---|---|---|
| Status "Todo" (`81`) | 262×307 | Below, left-aligned to the pill | "Change status…" `S`. Backlog 1, **Todo ✓ 2** (highlighted), In Progress 3, In Review 4, Done 5, Canceled 6, Duplicate 7, Triage 0 |
| "Set priority" (`82`) | 262×211 | Below | "Set priority to…" `P`. No priority ✓ 0, Urgent 1, High 2, Medium 3, Low 4 |
| Assignee (`87`) | 262×335 | Below | "Assign to…" `A`. No assignee 0, Me ✓ 1, Linear 2. *Other agents*: Build, GitHub Copilot, Warp. *New user*: Invite and assign… |
| "Add label" (`83`, `83b`) | 262×277 | **Left of the trigger** (right edge at the trigger's left), top-aligned | "Add labels…" `L`. *Frequently used*: Bug `Type` (group name as a muted suffix), Feedback, Agent. *Workspace labels*: Type ▸ (opens a 172px flyout: Bug, Feature, Improvement), AI Quality. Rows have colour dots and an indent for the checkbox slot (multi-select). |
| Build ⌄ (`84`) | 190×144 | Below the chevron, left-aligned to it | *Cloud*: ▷ Linear Code ✓. ─. *Local*: + Set up local agents… (The search input "Choose build agent" exists but is visually collapsed.) |
| Environment "Automatic" (`85`) | 239×122 | Below | Automatic ✓, Rickvu309/AirDesign, ─, Set up a coding environment |
| Model "Auto" (`86`) | 175×154 | Below | Default · Auto ✓, ─, Anthropic ▸, OpenAI ▸, Google ▸ |

All pickers: the item height is 32, the item width is the popover width minus 2px, the padding is `0 18px 0 14px`, and the text is 13px. Pressing Esc closes the picker with no change.

---

## Side note
During the session a **"Drafts 1"** sidebar entry appeared. The draft is titled "Triage agent", is in AirDesign, and was created "now" (`77-drafts-check.png`). Profiles linear-flow-2…5 were running in parallel, and none of this session's inputs opened a create form, so another agent most likely created it. I left it untouched.
