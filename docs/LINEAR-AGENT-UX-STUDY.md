# Linear Agent ("Workbench") UX study, for Legan "Work"

Captured on 2026-12-15 from the owner's live signed-in workspace. Tools: headless Chromium 1255 with the persisted profile, driven over CDP with Playwright 1.66 `connectOverCDP`. The viewport was 1440×900 at DPR 1. All numbers below are computed styles or `getBoundingClientRect` values read from the live DOM. Colors are Linear's own `lch()` values, with approximate hex in brackets.

Everything sits in this folder: screenshots (`NN-*.png`), raw probes (`*.json`), and one DOM dump (`07-session-main.html`).

**Side effects of the study** (all safe, nothing deleted):
- Two read-only chat turns created one new session, **"Workspace capabilities overview"** (`/workbench/a64a5159-…`).
- The issue page's Agent drawer was opened and left open. It's a per-user UI toggle.
- No Build was started, nothing was assigned, and no setting was changed. Chromium was closed with CDP `Browser.close`.

---

## 0. Key screenshots

| What | File |
|---|---|
| New-chat hero (Code mode) | `01-agent-newchat.png` |
| New-chat hero (Chat mode) | `04-mode-chat.png` |
| `…` More destinations menu (Cloud/Local agents) | `04-menu-more-destinations.png` |
| Environment / Model / Project / `+` menus | `05-menu-env.png`, `05-menu-model.png`, `05-menu-project.png`, `05-menu-add.png` |
| Model submenu + reasoning slider | `06-model-submenu-anthropic.png` |
| Sidebar Display options | `05-menu-displayOptions.png` |
| Sidebar Workbench options | `05-menu-workbenchOptions.png` |
| Find chat (inline search) | `05-menu-findSession.png` |
| Existing session + artifact (PR) panel | `07-session-top.png`, `07-session-full.png` |
| Hover actions on agent / user message | `08-agent-msg-hover.png`, `08-user-msg-hover.png` |
| Chat options `…` menu | `09-chatOptions.png` |
| Chat details "Sources" popover | `09-chatDetails-sources.png` |
| Artifact panel: Guide / Diff tabs | `09-panel-guide.png`, `09-panel-diff.png` |
| Send: typed state (filled send button) | `10-t0-typed.png` |
| Streaming run 1 (0.3s…40s) | `10-t0.3s.png` … `10-t40.0s.png` |
| Streaming run 2 with tool calls (every ~0.5s) | `11-run2-*.png` (key: `00060ms`, `02515ms`, `05710ms`, `15221ms`, `16256ms`) |
| "Worked for N seconds" expanded | `12-worked-expanded.png` |
| Steps/reasoning popover | `13-tool-steps-expanded.png` |
| Issue card Build menu | `13-card-build-menu.png` |
| Issue detail, drawer closed (inspector Build split) | `20-issue-detail.png`, `21-build-hover.png`, `21-menu-chevron.png`, `21-menu-env.png`, `21-menu-model.png` |
| Issue detail with the Agent drawer open | `22-agent-drawer.png` (+ `-80ms`, `-200ms`, `-400ms`) |
| Header Build options popover (drawer open) | `23-header-build-options.png` |
| "Start with prompt" modal | `23-startprompt-click.png` |
| Project overview + Agent drawer | `30-project-overview.png`, `31-project-agent-drawer.png` |

---

## 1. Global shell and tokens

| Token | Linear value | Notes / Legan equivalent |
|---|---|---|
| App background (`html`) | `lch(94.44 0.5 282)` (~#EFEFF0) | Legan `--shell` #EFEFF0 (exact) |
| Main surface (`main` card) | `lch(97.94 0.5 282)` (~#F9F9FA) | Legan `--panel` #F9F9FA (exact) |
| Main card border | `1px solid lch(95.24 0 282)` | ~#F0F0F0. Legan `--separator`/`--rule` |
| Main card radius | `12px` | Legan `--r-panel` 12px |
| Main card margin | `8px 8px 8px 0` (the sidebar supplies the left gap) | — |
| Main card shadow | `lch(0 0 0/.02) 0 3px 6px -2px, lch(0 0 0/.04) 0 1px 1px` | Legan `--shadow-control` (identical) |
| Raised (menus, cards, composer) | `lch(100 0 282)` / `lch(99.997 0.5 282)` | Legan `--raised` #FFF |
| Menu border | `1px solid lch(90.55 0 282)` (~#E2E2E2) | Legan `--rule` |
| Menu shadow | `0 6px 18px lch(0 0 0/.02), 0 3px 9px lch(0 0 0/.04), 0 1px 1px lch(0 0 0/.04)` | softer than Legan `--shadow-menu` |
| Text primary | `lch(9.794 0 282)` (~#0D1016-ish) | Legan `--ink` |
| Text body | `lch(19.588 1.25 282)` / `lch(20 1 282)` (~#2F2F31) | Legan `--body` |
| Text secondary | `lch(39.176 1.25 282)` / `lch(40 1 282)` (~#5C5C5E) | Legan `--muted` |
| Text tertiary (timestamps, step labels) | `lch(64.64–66 1 282)` (~#9C9DA1) | Legan `--status`-ish |
| Primary accent (filled send) | `lch(53 52.26 286.91)` (Linear indigo ~#5E6AD2), icon `lch(100 5 287)` | **→ Legan `--accent` #288164** |
| Focus ring | `#6d78d5` | **→ Legan accent** |
| Toggle "on" (menus) | indigo | **→ Legan accent** |
| Font | `"Inter Variable", "SF Pro Display", -apple-system, …` | same |
| `--sidebar-width` | `292px` (48px icon rail + 244px list) | — |
| `--control-border-radius` | `8px` | Legan `--r-item` |

Linear's page tokens already line up almost exactly with Legan's `tokens.css`. Cloning is mostly a matter of structure, plus swapping indigo for green.

**Every control is a pill.** Header icon buttons, composer pickers, tabs, chips, the Build button and the send button all use `border-radius: 9999px`, a `1px solid transparent` border, and `transition: border .15s, background-color .15s, color .15s, opacity .15s`. The Dictate button uses `cubic-bezier(.23,1,.32,1)` on the same properties.

---

## 2. Work page: sidebar (session list)

Layout:
- Icon rail: x 0–48. Rail items are 32×32 with radius 8.
- List column: x 48–292, padding `0 2px 0 12px`.
- The Workbench rail icon is the active item at y 135.

### 2.1 Header row (y 16, height 28)

| Element | Spec |
|---|---|
| Title "Workbench" | `h2`, 13px/500, `lch(18.888 1.25 282)`, at x 68. **→ "Work"** |
| `…` Workbench options | 28×28 pill, padding `0 2px`, icon colour `lch(18.9)` |
| Gap | the title group and its `…` use gap 4px; the right cluster uses gap 4px |
| Display options (sliders icon) | 28×28 at x 188 |
| Find session (magnifier) | 28×28 at x 220. Tooltip "Find chat **Ctrl F**". Clicking turns it into an inline pill input "Find chat…" (~156×28, focus ring) that replaces the title |
| New chat (compose icon) | 28×28 at x 252. White circle with a hairline border (raised button style) |

### 2.2 Menus from the header

- **Workbench options `…`** (dialog 249w, 12px radius): Agent personalization · Local agent settings · Mark all merged work as done · Open archive.
- **Display options** (popover ~300w):
  - Grouping `[Project ⌄]` · Ordering `[Activity ⌄]`
  - Collapse running work (toggle off) · Show suggestions (toggle on, accent)
  - Auto-archive after `[24 hours ⌄]`
  - **List properties** chips: Local, Summary (on), Timestamp, SLA
  - divider
  - **Chat properties** chips: Agent steps (on), Model, Environment, Context usage
  - Chips are 24px pills: "on" is filled grey, "off" is outlined.

### 2.3 Session row

- Row link: 220×55, radius 8, margin `1px 0`.
- Inner: 217×54, padding `9px 4px 9px 8px`, a two-line stack.
- **Title:** 13px/500, `lch(18.888)`, one line with ellipsis.
- **Subtitle (live summary):** 12px/450, `lch(37.776)`. Example: "Offered help with PR #3545".
- **Active row:** bg `lch(89.44 0.5 282)` (~#E1E1E2, Legan `--current`).
- **Hover:** a lighter grey fill (`02-sidebar-item-hover.png`).
- **Working state** (`10-t0.3s.png`, `11-run2-05710ms.png`):
  - Before a title exists, the title slot shows a **dot-matrix glyph placeholder**. It's 114 tiny spans, each running opacity keyframes `0.15 → 0.7 (12%) → 0.15 (30%) → 0.15`, linear, infinite, with random durations of 1.38–2.77s. The result is a sparkle/"decoding" shimmer.
  - Once a title arrives, a small **dot-grid spinner icon** sits left of the title while the agent works.
  - Subtitle text: "Working…" first, then live step summaries ("Checking AirDesign issues", then "Finding in-progress AirDesign iss…"), and finally a past-tense summary ("Found one in-progress issue", "Explaining workspace capabilities").
  - The row reports "Agent is working" through a visually hidden label for screen readers.
  - The status crossfade uses 1000ms opacity keyframes (`fadeIn`/`fadeOut`, ease).
- New sessions are added at the top (ordering = Activity).

---

## 3. Work page: new chat (hero state)

URL `/agent`. The document title is "New chat". See `01-agent-newchat.png` and `04-mode-chat.png`.

### 3.1 Layout

| Part | Rect / spec |
|---|---|
| Hero illustration | 336×336 SVG centred at x 694, y 173. A very faint grey Linear mark that fades into the bg. **→ Legan logo, same faintness (~4% contrast)** |
| Mode tabs row | y 391, x 516. Sits 10px above the composer, left-aligned with it |
| Composer `form` | 712×160 at x 506, y 381, radius 21 (outer focus area) |
| Composer card | **700×110**, x 512, y 425. bg `lch(97.94)` (same as the surface), `1px solid lch(95.24)`, **radius 15px**, control shadow |
| Card inner padding | `12px`, column gap `6px` |
| Editor row | min-height 48, padding `2px 18px 2px 12px`. ProseMirror is 15px/24px, weight 450, colour `lch(19.588)` |
| Toolbar row | 28px tall, at y 494 |
| Vertical position | the composer is centred slightly below the vertical middle (the card top is at 425 of an 884 surface) |

### 3.2 Chat ⇄ Code segmented control

- It's a Base UI `tablist`, aria-label "Choose what to compose and where it goes".
- Each tab is a 24px pill with padding `0 8px`, 12px/500 text, line-height 18px, and an icon + label.
  - Chat: speech bubble, 63px wide.
  - Code: terminal `▷_`, 69px wide.
- **Selected:** text `lch(19.588)`. A sliding indicator sits behind it: bg `lch(99.997)`, ring `0 0 0 1px lch(90.55)` plus the control shadow, radius 9999. It's positioned through CSS vars `--active-tab-left/width`, which give a sliding-pill transition.
- **Unselected:** text `lch(39.176)`, no bg.
- **`…` More destinations** (24×24 pill) opens a 190w dialog:
  - **Cloud:** `▷_ Linear Code` (toggle on), `GitHub Copilot` (toggle off)
  - divider
  - **Local:** `+ Set up local agents…`
  - **→ Legan:** "Legan Code"

| | **Code** (default) | **Chat** |
|---|---|---|
| Placeholder | "What would you like to build?" | "Ask Linear…" **→ "Ask Legan…"** |
| Toolbar left | `No environment ⌄` · `Sol 6.2 Default ⌄` · `Project ⌄` | `Project ⌄` only |
| Send aria-label | "Start coding" | "Start chat" |
| Right cluster | `+` (Add to chat), mic (Dictate), send ↑ | same |

### 3.3 Composer toolbar controls

All are 24px pills with padding `0 6px`, 12px/500 text, colour `lch(39.176)`, and a 12–14px leading icon + chevron.

- **Environment** `◌ No environment ⌄` (142w). The dialog is 189w:
  - `No environment` ✓ (selected rows use padding `0 14px` and colour `lch(10)`)
  - `Rickvu309/AirDesign`
  - `New environment…`
- **Model** `⊛ Sol 6.2 Default ⌄` (135w). The model name is darker (`lch(19.588)`). aria-label "Model: GPT-6.2 Sol · Default · Workspace default". The dialog is 230w:
  - search field "Search models…"
  - `Default — GPT-6.2 Sol ✓` (the selected row has a grey pill bg)
  - divider
  - `Anthropic ▸` · `OpenAI ▸` · `Google ▸`. Submenus open to the right on hover. Anthropic lists Claude Fable 5.2 / Opus 5.5 / Sonnet 5.5 / Haiku 5.5.
  - divider
  - footer "GPT-6.2 Sol … Default" with a **5-stop reasoning-effort slider** (`input[type=range] min 0 max 4`, aria-label "Reasoning effort", value text "Default"), drawn as 5 dots on a track.
- **Project** `⬡ Project ⌄` (90w, margin-left 6). The dialog is 175w:
  - `No project` ✓
  - "Recent" header
  - `AirDesign`
- **`+` Add to chat** (28×28). The dialog is 187w and opens **upward**: File · Context ▸ · MCP connectors ▸.
- **Dictate** (28×28, mic).
- **Send** (28×28 circle):
  - Empty: bg `lch(99.997)`, icon `lch(19.6)`, a white circle with a hairline.
  - **With text:** bg **`lch(53 52.26 286.91)`**, white icon. **→ Legan green `#288164`**.

**Shared menu spec:**
- Popover: 12px radius, 1px `lch(90.55)` border, triple soft shadow, no padding on the container.
- Header label rows: 12–13px, `lch(40)`.
- Items: **32px tall**, padding `0 18px 0 14px`, 13px/400, colour `lch(20)`.
- Hover/selected: a grey pill inset by 6px (radius ~8).
- Check ✓ on the right for the selected item. Submenu caret ▸ on the right.
- Each popover has an a11y-only "Showing all items" line.
- Opening adds a transparent `data-animated-popover-backdrop`. Click outside to dismiss; Escape doesn't always close nested popovers.

---

## 4. Work page: conversation (thread) state

### 4.1 Single-pane thread (no artifact)

`10-t6.0s.png`, `12-worked-expanded.png`.

- **Header bar:** 43px tall, padding `0 15px 0 8px`, gap 4.
  - Left: the agent glyph (16px Linear AI mark, **→ Legan logo**), then the title 13px/500 `lch(9.794)`, then `…` Chat options (28×28).
  - Right: "Expand artifact sidebar" (28×28 panel icon).
  - A visually hidden label reads "Linear with Claude Opus 5.5", i.e. agent + model. **→ "Legan with …"**
- **Content column:** ~**800px** wide, centred (x 462–1263 inside the 1140 surface).
- **Composer:** pinned to the bottom, ~820px wide (x 453–1272), bottom ~17px from the card edge.
- **Timestamp separator:** "Today 9:38 AM", centred, 12px/500, `lch(66)`, row padding `8px 0`.
- **User message:**
  - Right-aligned bubble: bg **`lch(93.143 0 282)`** (~#E8E8E9), **radius 12px**, padding **`8px 12px`**, text 15px/24 weight 450 `lch(20)`.
  - Max width is about 70% of the column.
  - **Actions below, right-aligned:** Copy message, Edit message. Icons are 24×24 with a 26px pitch, `lch(20)` at reduced opacity.
- **Agent message:**
  - Full-width prose, no bubble, no avatar. 15px/24, weight 450, **letter-spacing −0.1px**, colour `lch(20)`.
  - Markdown: bold lead-ins, bullet lists with ~30px row rhythm, paragraphs separated by ~16px.
  - **Actions below, left:** Copy message · Branch chat from here · Reply (24×24 each).
  - There are no thumbs/feedback buttons in this build.
- **Suggestion chip** (after the answer): white pill, 30px tall, padding `6px 10px`, `1px solid lch(0 0 0/.103)`, control shadow, 13px/450. Example: "Fix merge conflicts".
- **Entity mention chip** (inline):
  - bg `lch(94.5 0 282)`, `1px solid lch(97.3)`, radius 4px, padding `1.5px 4.5px 1.5px 3px`.
  - 16px entity icon + name in body text size. Example: `⬡ AirDesign`.
  - Same as Legan `MentionChip`.
- **Reply composer (thread state):**
  - **White pill**, radius **22px**, **44px tall**, padding `8px 8px 8px 10px`.
  - Control shadow, no border. Focus wrapper radius 8 with a −4px margin for the focus ring.
  - Placeholder "Reply…". Icons: `+`, mic, send/stop (28px).
  - No mode tabs or env/model pickers. Those live only in the hero composer.

### 4.2 Split pane with an artifact (existing session)

`07-session-top.png`.

When a session has an artifact (here PR #3545), `main` becomes two cards:

- **Chat card:** 570×884 at x 292. Header 43px; content column 530–550px; reply pill 538×44.
- **Artifact card** (`aside` → card): 563×884 at x 869, margin-left 7px (gap), same surface colour/border/radius 12.
  - **Tab strip** (y 18): a browser-like artifact tab (200×26, radius 8, bg `lch(93.04)`) with ↗ "Open review" and × close, `+` "Open artifact", then "Expand" and "Collapse artifact sidebar" on the right.
  - **Sub-tabs** (y 61): `Overview` (selected: filled pill bg `lch(93.48)`) · `Guide` · `Diff +639 −163` (green/red counts; hovering shows a breakdown: Implementation / Tests / Total, "Alt 3"). Right side: a `Resolve conflicts` button (white pill, 28px).
  - **Overview:** PR title h1 32px/500/40px. Meta line: avatar · author · `AirDesign#3545` (mono) · `main ← manga/w11-anatomy`. Property grid of 24px pills: Status `Draft`, Reviewers `+ Add reviewer` (dashed), Agents `Not requested`, Checks `✓ Passed`, Branch `✗ Conflicts`. Then a "No linked issue" bar (1px border, radius 12, padding `6px 12px`) with `✳ Generate` and `+ Link issue`. Then the PR body (15px), before/after images, and Activity.
  - **Diff:** a file toolbar (`Files 15`, `Select commit`, display options) and per-file headers (collapse, filename, `Reviewed` checkbox button, `…`). Red/green full-line backgrounds, gutter line numbers, `Expand 20 lines` controls. Legan already has `layout/DiffView`.
- **Chat options `…` menu** (233w): Pin · Snooze ▸ · Mark as done · Mark as unread │ Rename… `⇧R` · Project ▸ │ Copy ▸ │ Model `Claude Opus 5.5` ▸ · Usage `$0.28` ▸ │ Archive.
- **Chat details** (header-right icon in split mode) opens a "Sources" popover that lists the context entities (the PR).

---

## 5. Send → stream → complete: state machine and timings

### Run 1: plain answer

Chat mode, prompt "What can you help me with in this workspace?". Total ~5s.

| t | What's on screen |
|---|---|
| typed | The send button turns **accent-filled** (indigo → Legan green). |
| **< 300ms** | **The route changes at once** from `/agent` to `/workbench/<uuid>`. The hero (illustration + tabs + pickers) is gone. The user message is right-aligned at the top under "Today 9:38 AM". **The composer is already a bottom-pinned "Reply…" pill.** The send button has become **Stop responding** (white circle with a dark ■), which pops in with `scale(.8) + blur(2px) + opacity 0 → 1`, 200ms `cubic-bezier(.23,1,.32,1)`. The header shows the agent glyph and a **dot-matrix shimmer placeholder title**. The sidebar inserts a new active row (placeholder title + "Working…"). The document title is "New chat". The user message gets a Copy action right away (Edit appears only after completion). |
| 0.3–2.9s | Under the user message, **"Thinking…"** is shown in tertiary grey. It fades in with a delay (keyframes `0–50%: opacity 0 → 100%: 1` over 300ms, so it appears after ~150ms). A **shimmer sweep** runs over it: an `::after` layer animates `translate(0) → translate(100%)` over the first 75% of **2.4s**, holds, and repeats; timing `steps(54)`, infinite. That's a highlight band crossing the text. Each new block enters with **`translateY(6px)` + fade, 250ms `cubic-bezier(.165,.84,.44,1)`**. |
| **~3.0s** | **Title auto-generated:** "Workspace capabilities overview" replaces the placeholder in the header, the sidebar row and the document title. A **dot-grid spinner icon** appears beside the sidebar title. The response **streams in token by token** (`10-t3.0s.png` shows a half-written bullet "What needs…"). The `…` Chat options button appears in the header. |
| ~5–6s | Done. Stop flips back to **Send** (white, ↑). The agent actions (Copy / Branch / Reply) and the user Edit action appear. The sidebar subtitle becomes "Explaining workspace capabilities" and the spinner icon is removed. |

### Run 2: tool calls

Prompt "Which issues in the AirDesign project are in progress right now? Just list them, don't change anything." Total 16s.

| t | State |
|---|---|
| 0.06s | The user bubble enters and the **view auto-scrolls so the new user turn sits near the top** (y≈213), leaving empty space below for the answer. "Thinking…" shimmer. Stop button. |
| 2.5s | A **preamble sentence** streams: "I'll look for a project named AirDesign and check which of its issues are in progress." Then "Thinking…" again. Sidebar subtitle: "Checking AirDesign issues". |
| 5.7s | The live **step label replaces "Thinking…"**: "Finding in-progress issues" (same shimmer + delayed fade). Sidebar subtitle: "Finding in-progress AirDesign iss…". |
| 15.2s | Steps collapse into a summary line, **"Searched projects, looked at issues"** (15px, `lch(66)`, clickable role=button "…, show steps"). The final text starts streaming. |
| 16.3s | Done. The whole run collapses under a disclosure, **"Worked for 16 seconds ▸"** (15px/450, `lch(40)`, padding `0 8px`, margin `0 −8px`, radius 4, caret 8px). Collapsed, it **hides the preamble and steps** and shows only the final answer. The answer includes an **issue widget card** (§5.1). Stop becomes Send. Sidebar subtitle: "Found one in-progress issue". |

**Expanded "Worked for…"** (`12-worked-expanded.png`, caret ▾) shows, in order: the preamble paragraph, the step-summary line, then the answer.

**Clicking a step-summary line** opens a **popover above it** (`13-tool-steps-expanded.png`):
- 402×242 card, white, `1px solid lch(90.55)`, **radius 10**, control shadow.
- Inner padding 12px, **max-height 240px** with a scrollbar.
- **Reasoning title** in bold 13px/600 `lch(10)`. Example: "Determining task execution".
- Reasoning body 12px/18px `lch(20)`.
- A hairline divider.
- **Tool-call rows:** label 13px/450 `lch(40)` + argument `lch(20)`. Examples: `Searched projects  "AirDesign"`, `Looked at issues  AirDesign`.

### 5.1 Issue widget card (rich tool result)

`data-widget-card`:
- 448×105, white `lch(99.997)`, `1px solid lch(90.55)`, **radius 12**, control shadow. Padding ~12px.
- **Header:** `AIR-82` 12px/500 `lch(40)`.
- **Title:** 12px/600 `lch(20)`, `-webkit-line-clamp: 2`.
- Hairline divider.
- **Footer row:** status icon + "In Progress" · `···` "No priority" · 16px avatar + the assignee's name, all 12px. A right-aligned **`▷ Build` pill** (24px, padding `0 8px 0 6px`, white, `aria-haspopup=menu`).
- **Build menu:** "Build here" / "Build in new chat…" (175w).
- The whole card is a link ("Open AIR-82"). On hover the bg goes from `--agent-session-background` to `lch(97.497)`.

### 5.2 Motion inventory (exact keyframes from the stylesheet)

| Name (Linear hash) | Keyframes | Duration / easing | Used for | Legan token |
|---|---|---|---|---|
| `sx-6eqvi2` | `opacity 0, translateY(6px) → 1, 0` | 250ms, `cubic-bezier(.165,.84,.44,1)` | message / block enter | `--duration-slow` + `--ease-quart-out` |
| `sx-aevw0m` | `opacity 0, blur(2px), scale(.8) → 1, blur(0), scale(1)` | 200ms, `cubic-bezier(.23,1,.32,1)` | Stop/Send icon swap pop | `--duration-medium` + `--ease-out` |
| `sx-m4ceh2` | `0–50% opacity 0 → 100% 1` | 300ms | delayed reveal of "Thinking…"/step label (no flash on fast replies) | — |
| `sx-45fvhf` (`::after`) | `0%,100% translate(0) · 75–99.999% translate(100%)` | 2400ms, `steps(54)`, infinite | shimmer sweep over the live status text | — |
| `sx-1e9qkxo` | `opacity .15 → .7 (12%) → .15 (30%) → .15` | 1.38–2.77s random, linear, infinite | dot-matrix "decoding" title placeholder (header + sidebar) | — |
| `sx-18re5ia` / `sx-1jn504y` | opacity 0→1 / 1→0 | 1000ms ease | sidebar status crossfade, hover reveals | — |
| header fade | opacity 0→1 | 250ms linear | thread header appears | — |
| Control hover | bg/border/color | 150ms | all pills | `--duration-base` |
| Rail item | width/height/radius | 250ms `cubic-bezier(.25,.46,.45,.94)` | — | `--ease-quad-out` |
| Title span | `opacity .4s ease-out .1s` | — | title swap fade | — |

A `prefers-reduced-motion` block exists. It sets durations to 0/0.1s and some animations to `none`.

**What I did not see:** no slide/translate of the composer from the centre to the bottom (it re-renders in place within one frame); no skeleton blocks; no typing-dots bubble; no feedback (thumbs) buttons; no tool-call accordions inline in the thread (tool calls live in the step-summary popover). Auto-scroll happens on send (anchoring the new user turn), and the stream then grows below it.

---

## 6. In-context Agent drawer: Issue detail (`/issue/AIR-86/test-demo`)

### 6.1 Drawer closed

`20-issue-detail.png`.

- **Header toolbar** (y 61, right-aligned, 28px icon pills): Copy issue URL · Copy issue ID · Copy branch name · **`▷ Agent`**.
  - Agent is 76×28, padding `0 10px 0 8px`, aria-label "Open Linear Agent".
- **Right inspector** (x ~1017–1420): a **Build split button** at the top:
  - `▷_ Build` (69×28, white, hairline, pill-left)
  - a divider
  - `⌄` (28×28, "Choose build agent") opens a 190w menu: **Cloud** `▷_ Linear Code ✓` │ **Local** `+ Set up local agents…`
  - plus a hidden "Start with prompt" icon button
- Under Build sit two picker rows (28px, icon + 13px/500 label, no chevron):
  - `☁ Automatic` (Build environment): Automatic ✓ · Rickvu309/AirDesign · Set up a coding environment
  - `⟨⟩ Auto` (Build model): Default `Auto` ✓ · Anthropic ▸ · OpenAI ▸ · Google ▸
- Below that is the standard Properties / Labels / Project inspector.

### 6.2 Drawer open

`22-agent-drawer.png`.

- It appears **instantly**: the 80ms frame already shows the final layout. There's no slide; the layout reflows.
- **Agent button active:** bg `lch(94.854 0.157 282)` (~#ECECED, Legan `--pressed`), a filled icon, aria-label "Hide Linear Agent".
- **Issue layout reflows:**
  - The right inspector column disappears. **Properties collapse into a chip row** under the title (24px outlined pills: Team, Status, Priority, Assignee, Project, Labels).
  - The content column shifts left (title x 361 → 317).
  - The **Build split moves into the header toolbar**: `[Start with prompt] [▷_ Build | ⌄ Build options]` at x 1105–1237.
- **Drawer card:**
  - **388×787** at x 1035, y 96, so it starts **below** the 52px toolbar row. Margin `0 8px 8px 0` inside `main`.
  - bg white `lch(100)`, `1px solid lch(97.3)`, **radius 10**, control shadow.
  - It's an `aside` that is 400px wide including the gap.
- **Drawer header:** 44px, padding `0 10px 0 16px`, border-bottom `1px solid lch(97.3)`. Agent glyph + "New chat" (13px/500 `lch(10)`), and a right-side `Open in workbench →` button (28px, 12px/500 `lch(40)`).
- **Drawer body:** empty white for a new chat. No hero or suggestions.
- **Drawer composer:** a white pill, **356×44**, radius 22, padding `8 8 8 10`, control shadow. Placeholder **"Ask Linear"** (no ellipsis). Buttons `+`, mic, send. The issue is the implicit context.
- **Header "Build options" chevron** (drawer open) opens a 228w popover:
  - a segmented **`☁ Cloud | 💻 Local`** pill switch
  - three full-width select rows: `▷_ Linear Code ⌄`, `☁ Automatic ⌄`, `⟨⟩ Auto ⌄`
- **"Start with prompt"** opens a **modal composer** over a dimmed backdrop (`23-startprompt-click.png`):
  - ~750w card at y 118, radius ~16.
  - Header: a `▷_ Code` tab + `…` destinations, and × close.
  - Inner white editor card: "Add additional instructions…", then `No environment ⌄`, `Sol 6.2 Default ⌄`, `+`, mic, and an **accent-filled send** (active even when empty, because the issue itself is the prompt).

## 7. Project detail (`/project/airdesign-…/overview`)

- Header row 2 (y 61): tabs `Overview · Activity · Issues · (views)`. On the right: Open project insights · Close project details · **`▷ Agent`** at the same spot (1345, 61, 76×28).
- Opening it gives the same drawer as §6.2: 388w card, "New chat" + "Open in workbench →", "Ask Linear" pill. "Close project details" flips to "Open project details", so the details pane is replaced.

---

## 8. Clone map: Linear → Legan "Work"

**Renames:**
- Workbench → **Work**. Sidebar title "Work"; URLs `/work` (new) and `/work/<id>` (session).
- Linear AI glyph and hero mark → **`LeganLogo`** (16px in headers and drawers; 336px at ~4% contrast for the hero).
- "Ask Linear…" → **"Ask Legan…"**. "Linear Code" → **"Legan Code"**. "Linear with <model>" → **"Legan with <model>"**.
- Linear indigo (`lch(53 52 287)`, focus ring `#6d78d5`, toggles, selected checks) → **`--accent` #288164**, hover `--accent-hover` #207056, tint `--accent-tint` #ECF2EF.

**Existing Legan pieces to reuse** (from `app/src/design-system` and `pages/assist`; I checked the files exist, not their APIs):

| Linear piece | Legan candidate |
|---|---|
| Page shell: rail + session sidebar + surface card | `layout/Sidebar`, `layout/Panel`; page in `pages/assist/Workbench.jsx` → rename to Work |
| Session row (title + live subtitle + working icon) | `layout/List` row variant. New: `SessionRow` with `working` state (dot-grid icon + shimmer placeholder) |
| Sidebar header icon pills, Find-chat inline input | `actions/IconButton`, `forms/Input` (pill) |
| Display options popover (selects, toggles, property chips) | `overlays/DisplayPopover`, `forms/Toggle`, `forms/Select`, `data-display/Chip` |
| Chat/Code segmented control with sliding indicator | `navigation/SegmentedControl` (24px pill, sliding raised indicator) |
| Hero composer (card r15, editor + toolbar pickers) and thread composer (white pill r22) | `forms/Composer`, with `variant="hero"` and `variant="reply"` |
| Env / Model / Project pickers, `+` attach menu | `overlays/Menu` + `overlays/Popover` (32px items, 12px radius, submenus, search field); model footer uses a 5-step range |
| Send / Stop button swap | `actions/IconButton` + the `--ease-out` 200ms scale/blur pop |
| User bubble, agent prose, message actions | `pages/assist/chat.jsx`, `layout/WorkSession` |
| "Thinking…" / step label shimmer | New `StatusShimmer` (text + `::after` sweep 2.4s steps(54)); delayed fade 300ms |
| "Worked for N s" disclosure | `disclosure/Collapse` |
| Steps/reasoning popover (r10, max-h 240) | `overlays/Popover` |
| Inline entity chip | `data-display/MentionChip` |
| Issue widget card (+ Build pill menu) | `layout/DocumentCard` or a new `WorkItemCard`, with `data-display/Status`, `Priority`, `Avatar` |
| Suggestion chip | `data-display/Chip` (white, hairline, control shadow, 30px) |
| Artifact split pane (tab strip, Overview/Guide/Diff, PR properties) | `layout/Panel`, `navigation/Tabs`, `layout/DiffView`, `layout/PropertyList` |
| Build split button + Cloud/Local options popover | `actions/SplitButton`, `navigation/SegmentedControl`, `forms/Select` |
| In-context Agent drawer on Issue/Project | `pages/assist/AgentPanel.jsx` (388w card, r10, 44px header, "Open in Work →") |
| Start-with-prompt modal | `overlays/Dialog` + `forms/Composer` |
| Dot-matrix title placeholder | `feedback/Skeleton` variant `glyphs` (per-cell random 1.4–2.8s opacity flicker) |

**Exact numbers to hard-code in a clone:**
- sidebar 292 (rail 48)
- surface margin 8, radius 12
- thread column 800 (single pane) / 530 (split)
- chat card 570 + artifact card 563 with a 7px gap
- header 43
- hero composer 700×110, r15, padding 12
- reply pill h44, r22
- drawer 388w, r10, header 44, top offset 96 (below the 52px toolbar)
- pill controls 24 (toolbar) / 28 (icons)
- menu items 32
- type: body 15/24 w450 ls −0.1; UI 13/500; meta 12/500
- user bubble `#E8E8E9`, r12, padding 8/12
- card r12 with a `#E2E2E2` border

**Behaviours to replicate:**
1. Navigate to the session URL immediately on send; the hero is replaced by the thread layout (no tween).
2. Create the sidebar row at the top with placeholder glyphs and "Working…". Update its subtitle with the live step text. Generate the title within ~3s and swap it into header, row and `document.title`.
3. Anchor the new user turn near the top of the scroller and let the answer grow below it.
4. Show "Thinking…" or the current step label with a shimmer, revealed after 150ms. Stream text token by token. A preamble may appear before tools.
5. Stop replaces Send while running (with the pop animation). On finish, collapse the run under "Worked for Ns ▸"; step summaries open a reasoning/tool popover.
6. Reveal message actions only after completion. User message: Copy, Edit. Agent message: Copy, Branch, Reply.
7. Rich tool results render as widget cards with inline actions (Build ▸ Build here / Build in new chat…).
8. In the in-context drawer, toggling Agent reflows the host page: the inspector becomes a chip row and Build moves into the header toolbar. The drawer has no hero, just "New chat" + "Open in Work →" + an "Ask Legan" pill.
