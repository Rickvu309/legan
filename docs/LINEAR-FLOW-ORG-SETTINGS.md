# Linear 2026 — Reviews, Automations, Global Nav, Settings flows

Captured 2026-12-15 from the live signed-in workspace `quanvm` with headless Chromium at 1440×900 in the light theme. The screenshots (`NN-*.png`) are in this folder.

## Side effects during capture (read first)

- **Workbench draft created: "Triage agent".** Picking a template in the *Create a new automation* modal and then choosing a team does **not** open a local builder. It creates a Workbench chat plus a draft at `/workbench/46b38615-…`, and the sidebar shows **Drafts 1**. The draft is still there. Nothing was published.
- **Label "Ex" created and then deleted.** New-label rows **save when the name field loses focus**. Clicking the color dot blurred the field, which saved "Ex". I deleted only "Ex" through its row menu. The toast read *The label "Ex" has been deleted* (`46`). "AI Quality" and "Type" were not touched.
- Nothing was merged, run, enabled, or logged out. I did not click Dry run or Run now.

---

## 0. App frame (applies to every screen)

- **Rail (48px, far left):** workspace avatar `QU` (with a ▾ on hover), Home, Inbox, Workbench, Reviews (with an unread dot), Search. At the bottom are Help and an agent/status icon. Shortcut `1-9` jumps to a rail item.
- **Context sidebar (~245px):** its contents change with the rail item. The header holds a title, an icon button (`⋯` or filter), and the **Create new…** pencil button in a 28px circle.
- **Content:** an inset card with a 12px radius on a `#f7f7f7` surface. Breadcrumb bar is ~44px. Toolbars use pill segmented tabs.
- Tooltips show the label plus key caps, e.g. `View guide  Alt 2`.

## 1. Reviews

### 1.1 List (`/reviews`, `/reviews/created`) — `01`, `02`
- Sidebar header: **Reviews**, a display-options icon, and the create pencil.
- Pill tabs: **To review** | **Created `2`**. The count sits inside the pill. A filter icon is on the right.
- An empty *To review* tab shows a centered line illustration (a beaker/funnel) with the caption **"Nothing to review"**.
- *Created* groups items by state. Each group header is the label, a muted count, and a ▾ caret:
  - **Ready to merge 2** contains a **stack** row ("Freeform CV editing…" with `2 ▾`, meaning 2 pull requests). Its children are indented under a vertical tree line. A ⚡ marks auto-merge or a bot.
  - **Open 3/4**, **Draft 3** (draft PR icon), **Merged 480 ▸** and **Closed 29 ▸** (collapsed by default).
- Each row has a PR icon coloured by state (green open, grey draft), an optional `feat(scope)` prefix in muted text, a truncated title, an optional failing-check ✕ badge, and a right-aligned relative age (`23m`, `11d`, `9w`, `3mo`).
- With no item selected, the right pane shows an illustration and **"9 reviews"**.
- Selecting a row opens the detail in the right pane. The list stays visible as a master/detail layout.

### 1.2 Review detail (`/review/<slug>`) — `03`, `04`
- **Breadcrumb bar:** `No issue › ⑂ 2 linked › [PR icon] feat(paper) Title  +35 −4  ☆  ⋯`. On the right: `⑂ opencv#2388`, a copy-link button, and an expand-to-full-window button.
- **Tabs row:** pills **Overview · Guide · Diff** (`Alt 1/2/3`). On the right:
  - Preview chip: `⦿ Opencv-v2 / opencv-pr-…` (opens build logs).
  - **Primary: `Squash & merge`** (indigo, filled, merge icon).
  - Secondary: `Agent`.
- **Overview body (centred, ~680px):**
  - Large title with a muted `feat(paper)` prefix.
  - Author avatar and name, then `head-branch ← base-branch` in mono.
  - Linked-issue strip: "No linked issue" with **✳ Generate** and **+ Link issue** on the right.
  - The PR description rendered as markdown. Inline PR references show as chips with a PR icon. Code is shown as linked mono chips.
  - Reaction and attach icons.
  - **Activity:** "Opened by X with 1 commit · 11d ago". Bot comments appear as cards (for example railway-app with a status table) and each card has a **"Leave a reply…"** input with attach and send (↑) buttons. Event lines such as "force-pushed 2 times · 11d ago" follow.
  - A bottom **"Leave a comment…"** composer (avatar, attach, round ↑ send).
- **Right properties column (~300px):**
  - **Status:** ⑂ Open.
  - **Reviewers:** ○ People, ○ Agents "Not requested".
  - **Changes:** ✓ Checks with a green progress bar, ✓ Branch "Up to date".
  - **Files changed:** Implementation `2 ▸ +35 −4`, Tests `2 ▸ +213`. Files are grouped by role, not by folder.
  - **Stack:** up/down and `⋯` controls, then a vertical list of stacked PRs (current one highlighted, `#2388`, `#2387`) ending at `main`.
- **PR `⋯` menu (`05`):**

  | Item | Shortcut |
  |---|---|
  | Open in GitHub | `O then G` |
  | Open preview build logs | `Ctrl ⇧ O` |
  | Open in ▸ | `W then O` |
  | Link issue ▸ | `Ctrl Alt L` |
  | Owner ▸ | — |
  | Labels ▸ | — |
  | Select reviewers ▸ | `⇧ R` |
  | Convert to draft | — |
  | Squash & merge | — |
  | Copy ▸ | — |
  | Favorite | `Alt F` |
  | Open in workbench | `Ctrl Alt J` |
  | Remind me ▸ | `⇧ H` |
  | Snooze ▸ | `H` |
  | Close pull request | — |

  Separators split the menu into groups: open · link/meta · reviewers · state · copy · personal · destructive.
- **Reviewers picker (`06`):** a searchable popover. With no matches it reads "No matching reviewers".

### 1.3 Guide tab (`…/review`) — `07`
- Compact header: title and author/branch line, then a **horizontal property strip** where each property is a pill: `Status [Open] · Reviewers [+ Add reviewer] (dashed) · Agents [Not requested] · Checks [✓ Passed] · Branch [✓ Up to date] · Stack [Builds on …]`.
- Two columns:
  - **Left (narrative):** AI-written chapter heading "Add Word-style line breaks", a counter `01 / 02`, a ☐ Reviewed checkbox, prose that underlines code references, and the chapter's file list with per-file `+/−`.
  - **Right:** the diff for the selected file.
- This is a guided review: an AI splits the PR into chapters and you tick off each chapter.

### 1.4 Diff tab (`…/changes`) — `08`
- Toolbar: `Files 4` (file tree toggle), `Commits 1` (commit selector), and display options.
- Each file card has a header with a TS icon, the filename in bold, a muted path, `+28 −1`, a ☐ **Reviewed** checkbox and `⋯`. A **left gutter mini-map** shows where the changes are.
- Unified diff with line numbers. Additions get a full-row pale-green fill and a green gutter bar. Collapsed regions show "↕ 312 unchanged lines" with the enclosing-function context ("export const enter: Command = …") and expand ↑/↓ buttons ("Expand 20 lines below", "Expand to beginning of function (36 lines)", "Expand all 312 hidden lines").
- Test files sort by change type, test, suite, or changes.

---

## 2. Automations

### 2.1 List (`/automations/my-automations`) — `10`
- Breadcrumb "Automations"; **+ New automation** sits top right.
- Pills **My automations | All**, a "Find automations…" search, and filter and display buttons.
- An **Explore templates** carousel with 3 cards (they rotate on each load) and an "All templates" link. Each card shows a coloured icon, a bold title, a 2-line description, and a **trigger → action** chip row (for example `◎ Triage → 👤 Assign owner`, `▢ Daily → ▮ Raise priority`, `Issue updated → [slack] Alert channel`).
- The table columns are **Name ↓ · Trigger · Owner · Runs (30d) · Last executed**. Rows are grouped by scope (`Workspace` group header with a `+`). Each row shows an icon, the name, a 1-line description, the trigger ("Issue"), the owner avatar and name, `0`, and "Never".

### 2.2 Create modal (`+ New automation`) — `12`, `13`, `20`
- Modal ~800px wide. Title **"Create a new automation"** with a blue credit pill **"$14.57 free credits remaining"**, a subtitle, and **Start fresh** plus ✕ in the top right.
- A big prompt box **"Ask Linear to build the automation for you"** (attach and ↑ send).
- Category pills: **Featured · Engineering · Triage · Reporting · Security · Support**.
- A 2-column grid of template cards in the same format as 2.1. The Featured set is Autofix bugs, Triage agent, Slack Q&A assistant, Weekly wrap, Feature request report, Update issue priority based on demand, Project hygiene, and Security alerts.
- **Team chooser step:** "Templates ‹ / Choose a team / Where should this automation be created?" with options Workspace, Legan `LEG`, and AirDesign `AIR`.
  - Options that are not allowed are disabled and show a tooltip, e.g. **"Triage automations must belong to a team"** (`11`).
  - The list filters by what the template supports. For Triage agent only AirDesign was offered.
- **What happens next:**
  - *Start fresh* goes to the builder (2.3) at `/automations/new?...&initialTeamId=` and nothing is persisted yet.
  - *A template* opens a **Workbench agent chat** titled after the template (`21`). The agent says "I've opened a draft and written the instructions for you…" and asks a structured question with chip answers ("Route, prioritize, and close duplicates / Route only / Recommend changes only"). A "Something else…" composer sits below.
  - A right-side artifact panel (`]`) reads "No artifacts yet".
  - This creates a Draft right away.

### 2.3 Builder (`/automations/new`) — `14`–`19`, `18`
A single centred column (~670px) of white section cards on grey:
1. **Icon and name:** an orange automation icon tile and a large placeholder "Automation name".
2. **Trigger** card: a `Schedule ▾` selector, then a tree-indented sentence of inline selects: `Starting [12/15/2026] every [1 ▾] [week ▾] at [10AM ▾]` and `On (Mo)(Tu)(We)(Th)(Fr)(Sa)(Su)`. The weekday chips are circles, indigo when on and outlined when off.
   - **Trigger menu (`15`):** Schedule | Issue ▸ · Project ▸ · Document ▸ · Initiative ▸ · Team ▸ | Slack ▸ · Pull request ▸ | Webhook.
   - **Issue ▸ submenu (`19`):** Created, Property updated, Status, Status type, Priority, Assignee, Agent, Project, Team, Labels, New comment, New customer request.
3. **Instructions** card: a large free-text editor with placeholder "For example, summarize this week's progress, highlight blocked issues, and post a team update…". The header has a **"Compose with Agent"** pill.
4. **Connectors** card: "No connectors added" and **+ Add connector**.
   - The picker (`16`) is a searchable list: *Featured* GitHub, Notion, Sentry; *Integrations* Slack; *Workspace* "Add custom MCP…"; then an *Available* list (Amplitude … Zoom).
5. **Capabilities & access**: a settings list where each row has a title, a muted description and a right-aligned control.
   - Team access: `▣ All public teams ▾`.
   - Reasoning level: `Auto ▾`. The menu (`17`) has Auto "Let Linear select the reasoning level", Low "Fast, lowest cost, for simple tasks", Medium "Balance speed and depth, for everyday tasks", and High "More thorough and expensive, for complex tasks".
   - Web access (toggle) shows a warning that workspace content may be sent to external services.
   - Access code: `Read & write ▾`, with a "configured repositories →" link.
   - Allow changes to externally synced issues and comments (toggle).
   - Workspace administration (toggle): "limits editing to the automation owner and admins".
6. **Footer, right-aligned:** `Cancel` · `👁 Dry run` · **`Save & enable`** (indigo, primary).

### 2.4 Automation detail (`/automation/<slug>/overview`) — `23`–`26`
- Breadcrumb `Automations › [icon] Product Director Plan ☆ ⋯`. On the right: copy link and a 🔔 inbox-notifications button.
- Pills **Overview | Run history**. On the right: `👁 Dry run`, `▶ Run now`, and `Agent`.
- Overview uses the same column as the builder, filled in:
  - Big title, description, an **Enabled** toggle, and "Owned by [avatar] Minh Quân Vũ · Last update 4mo ago". The "Last update" text is a button that opens published versions.
  - Trigger: "An issue is updated in [Select teams…]", with a filter-chip row `Project | is | Deleted project` and "+ add filter".
  - Instructions: rendered rich text with an **Expand** fade button and a "Configure with Agent" pill.
  - Connectors: a GitHub card ("44 tools · https://api.githubcopilot.com/mcp") with `⋯`, plus a note: "Adding an MCP connector with personal credentials allows this automation to access your personal data".
  - Capabilities include extra rows: "Allow changes outside triggering issue" and "Post results on the triggering issue".
- **`⋯` menu (`24`):** Run automation on… | Move ▸, Editing permissions ▸ | Copy ▸, Duplicate, Create template from automation… | Favorite `Alt F` | Show run history, Show published versions | Delete.
- **Published versions modal (`25`):** a wide 2-pane modal. On the left is a read-only render of the selected version. On the right is a timeline grouped by "4 months ago", with each entry showing a date, time, avatar and username; the newest is tagged `Latest`. Footer: `Close` and **`Restore version`**.
- **Run history (`26`):** with no runs it shows an illustration (looping arrow and check) and "This automation has not run yet". Up and down arrows in the header page between automations.

---

## 3. Global navigation and sidebar menus (`/issues/assigned`) — `30`–`36`

- **Workspace menu (click `QU`) (`31`):** a ~230px popover anchored at the top left.

  | Item | Shortcut |
  |---|---|
  | Preferences… | `G then S` |
  | Workspace settings | `G then K` |
  | Invite and manage members | — |
  | Switch workspace ▸ | `O then W` |
  | Log out | `Alt ⇧ Q` |

  Separators come after Preferences and after Invite.
- **Home `⋯` (Sidebar options) (`32`):** Add folder · Customize sidebar…
- **Workspace › `⋯ More` (`33`):** an inline popover listing the hidden items Members, Releases, Teams, then a separator and Customize sidebar….
- **Create new… pencil (`34`):** opens a **composer modal**, not a menu. Tabs: `Issue | Chat (default) | Code | ⋯`. It has an "Ask Linear…" textarea, a `▣ Project ▾` context chip, and `+`, mic and ↑ send buttons, plus expand and ✕.
- **Help (`35`):** a searchable menu: Docs, Contact us…, Keyboard shortcuts `Ctrl /`, Linear status, Slack community, then changelog entries (Linear Documents, Bring your own key (BYOK), Mobile Diffs) and Full changelog.
- **Customize sidebar dialog (`36`):** "Default badge style [1 Count ▾]", then sections Personal (Issues, Drafts, Documents) and Workspace (Home, Initiatives, Projects, Views, Members, Releases, Automations, Teams). Each item has a visibility select: **Always show / Show when badged / Don't show**. "Don't show" items go under *More*.
- **Keyboard shortcuts (`54`, `Ctrl /`):** a right-side **sheet** (~360px) with "Search shortcuts", grouped General / Navigation / Issues…, with key caps on the right. Highlights: `Ctrl K` command menu, `/` search, `?` help, `[`/`]` toggle sidebars, `G then I/J/M/T/D/A/B/E/C/L/P/R/S/K/N` go-to shortcuts, `O then I/F/P/C/U/T/V/D/N/Q` open shortcuts, `Alt 1-9` view tab, `⇧ V` display options, `C` new issue.
- The sidebar body has a Personal section (Issues, Drafts `1`, Documents), **Workspace ▾** (Home, Initiatives, Projects, Views, Automations, ⋯ More), and **Your teams ▾**. Each team row has an expandable list (Home, Issues, Projects, Views) and a `⋯` team menu.

## 4. Settings

### 4.1 Settings shell (`/settings/...`) — `40`
- Full-page settings with its own left nav: **‹ Back to app**, Search…, then sections *(Overview)*, **Issues** (Labels, Templates, SLAs), **Projects** (Labels, Templates, Statuses, Updates), **Features** (AI & agents, Linear Code, Automations, Reviews, Initiatives, Documents, Customer requests, Releases, Pulse, Asks, Emojis), **Integrations** (All integrations, GitHub, Intercom, Sentry), **Administration** (General, Teams, Members, Permissions, Security, MCP connectors, API, Applications, Billing, Usage & limits, Import & export), and **Your teams** (Legan, AirDesign, Create a team).

### 4.2 Issue labels and New label — `40`–`47`
- Page title **Issue labels** (28px), with `New group` (outline) and **`New label`** (indigo, filled) at the top right. Below: a "Filter by name…" search, filter and display icons, and a table with columns **Name ↓ · Description · Used in · Issues · Last applied · Created**. Label groups have a ▸ disclosure and a 4-dot icon (e.g. "Type").
- **New label is an inline row, not a modal (`41`):** a new highlighted row appears at the top of the table with a random colour dot, a bordered **"Label name"** input (autofocused), and an "Add label description…" ghost field.
  - **Commit on blur or Enter.** An empty name on blur turns the input red and shows the toast **"Unable to save label — Label name cannot be empty."** (seen live; that frame was later overwritten by `42`). Esc cancels.
  - After saving, the row shows hover actions: a select checkbox on the left and `⋯` on the right.
- **Colour picker (`42`):** clicking the dot opens a **horizontal swatch popover** anchored below the dot: 9 preset circles — grey `#9ca3af`-ish, slate, indigo, cyan, green, yellow, orange, rose-brown and red. The selected swatch has a white ✓. A divider then a **rainbow conic swatch** opens the custom picker.
- **Row `⋯` menu (`45`):** Edit label name… `E` · Move to group ▸ · Convert to label group | Archive · Delete. **Delete runs immediately with no confirmation**; a success toast "Label deleted — The label "Ex" has been deleted" appears bottom right with ✕.

### 4.3 Preferences (`/settings/account/preferences`) — `50`–`53`
- **Opens as a modal over the current page.** The URL redirects back to the underlying route. The modal is ~1020×630 with a 12px radius.
- The left nav has Search…, then **Preferences** (General, Appearance, Notifications, Workbench `Beta`), **Code** (Reviews & Git, Local agents), **Linear Agent** (Personalization, Skills, MCP connectors), and **Account** (Profile, Connected accounts, Security & access). ✕ is top right.
- Each pane has a large title (24px), then grouped **cards**. Each card is a stack of rows with a title, a muted description, and a right control (select pill `Value ▾` or a 34×20 indigo toggle).
- **General:** Default home view `Last visited (default)`, Display names `Full name`, First day of the week `Monday`, Convert text emoticons into emojis (on), Send comments on… `Enter`, Send agent messages on… `Enter`. *Desktop application:* Open in desktop app (off). *Workflows:* Auto-assign to self, On move to started status assign to yourself, Auto-archive idle Workbench items `24 hours`.
- **Appearance (`51`, `53`):**
  - *Interface and theme:* App sidebar `Customize` (opens the Customize sidebar dialog from section 3), Font size `Default`, Use pointer cursors, Underline links, Disable animated images & emoji.
  - Interface theme `[Aa] Light ▾`. Each theme option has an `Aa` preview tile (light or dark) with a coloured dot: **System preference, Light ✓, Pure Light, Dark, Magic Blue, Classic Dark, Custom**.
  - Code theme `Linear Light`, Font `12px, Regular, Default`, a **live TypeScript code preview**, and Diagram style (Mermaid) `Default`.
- **Notifications (`52`):**
  - *Inbox:* Priority inbox (toggle). Priority notifications "11 types ›" is disabled while Priority inbox is off.
  - *Push notifications:* nav rows with an icon tile, a status dot and a summary — Desktop "● Disabled", Mobile "● Enabled for assignments, status changes, 13 others", Email "Enabled for all notifications", Slack "Disabled" ›.
  - *Reviews:* Comments & reviews (`Exclude Bots`), Review requests, GitHub team review requests (`Teams with 10 or fewer members`), Checks, Merge queue.
  - *Updates from Linear:* Changelog in sidebar, Changelog newsletter, Marketing and onboarding. *Other updates:* Invite accepted, Privacy and legal updates, DPA.
- There is no separate "Keyboard" pane. Keyboard behaviour lives in General (Send comments on… / Send agent messages on…) and in the `Ctrl /` shortcuts sheet.

---

## What Legan should copy (priority order)

1. **Master/detail Reviews** with grouped, collapsible state sections (Ready to merge / Open / Draft / Merged / Closed). Stacks show as tree rows. The detail page has a right properties column (Status, Reviewers, Changes, Files changed by role, Stack) and a primary `Squash & merge` in the tab bar.
2. **Three review modes as pill tabs with `Alt 1/2/3`:** Overview (description and activity), Guide (AI chapters `01/02` with a per-chapter Reviewed checkbox plus a diff), and Diff (file cards with Reviewed checkboxes, collapsed "N unchanged lines" bars with function context).
3. **Sentence-style automation builder:** a Trigger card made of inline selects and weekday chips, an Instructions editor with "Compose with Agent", Connectors, and a "Capabilities & access" settings list. Footer: Cancel / Dry run / Save & enable.
4. **Template card anatomy:** icon, title, 2-line description, and a `trigger → action` chip row. Reuse it in the list carousel and the create modal. The create modal is prompt-first with category pills.
5. **Team-scope step** with disabled options and a reason tooltip.
6. **Automation detail** with Overview / Run history, Dry run and Run now, an Enabled toggle, and **published versions with Restore**.
7. **Keyboard-first menus:** every menu item shows its chord (`G then S`) as key caps; separators group items; destructive items go last. Include a `Ctrl /` shortcuts sheet with search.
8. **Customize sidebar:** per-item visibility (Always show / Show when badged / Don't show), with an overflow **More** popover.
9. **Inline-row creation** for list settings (labels): autofocus, commit on blur, validation as a red outline plus a toast, a 9-swatch plus custom colour popover, and toasts for destructive results.
10. **Preferences as a modal** over the app: a grouped left nav and card-of-rows panes with select pills and toggles. The theme menu has `Aa` preview tiles.

**Legan should avoid copying:** templates that create a draft the moment you pick a team, and label Delete with no confirmation and no undo. Legan should keep things local until Save, and offer Undo in the toast.
