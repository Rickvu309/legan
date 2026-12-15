# Linear keyboard shortcuts and action registry (December 2026)

Captured on 2026-12-15 from a signed-in, read-only headless Chromium session on `linear.app` (Linux, so the modal
prints `Ctrl` where macOS prints `⌘`), plus a static read of all 1,085 client chunks that the build references. The
companion reference for models and enums is [LINEAR-DOMAIN-SCHEMA.md](LINEAR-DOMAIN-SCHEMA.md). The architecture
overview lives in [LINEAR-ARCHITECTURE-BLUEPRINT.md](LINEAR-ARCHITECTURE-BLUEPRINT.md), §7 and §10.5.

## At a glance

| Measure | Count |
|---|---|
| Rows in the Keyboard Shortcuts modal (`Ctrl /`) | **229** in **15** categories |
| Action literals found in the bundles (deduplicated) | **1,090** (966 in `startup-root`) |
| Actions with a shortcut | **328** |
| Shortcuts that exist only in the registry (not in the modal) | **135** (about 15 are developer-only) |
| Actions with an `alternativeKeyboardShortcut` | 3 |
| Retired shortcuts still honoured | 1 (`P then C` → `N then P`, deprecated 2025-11-30) |
| Action execution kinds | 868 `execute`, 95 `link`, 96 submenu-only (`subActions`) |

Main conclusions:

- **One registry drives every surface.** The ⌘K menu, context menus, tooltips, the shortcut modal and key dispatch all
  read the same action objects. Shortcuts are data on the action, not separate listeners.
- **Chords are plain arrays.** `{key:['g','i']}` means "G, then I". The buffer keeps up to 10 keys and resets after
  **1,200 ms** of silence or when focus moves to a different element.
- **Prefixes carry meaning.** `G` goes somewhere, `O` opens a picker, `N` creates, `M` marks a relation, `P` edits a
  project property, `R` acts on a review, and `W` changes "open with" or wrap settings.
- **Legan's `useHotkey` already matches the timing** (1,200 ms). The gaps are listed in [Legan mapping](#legan-mapping).
  The biggest is that Legan binds `G W` to Work, which collides with Linear's *Go to upcoming cycle*.

---

## 1. Chord and key grammar

### 1.1 The shortcut object

```ts
type KeyboardShortcut = {
  key: string | string[]   // one key, or a sequence: ['g','i'] = "G then I"; ['g','d','f'] with alt = ⌥G D F
  mod?: boolean            // ⌘ on macOS/iPadOS, Ctrl elsewhere
  ctrl?: boolean           // the real Control key on macOS; folded into Ctrl elsewhere
  alt?: boolean            // ⌥ / Alt
  shift?: boolean
  runWithInputFocus?: boolean   // fire even while a text field has focus (tabs, ⌘J, ⌘⇧O …)
  deprecationDate?: Date        // only on deprecatedKeyboardShortcut
  gracePeriodDays?: number      // defaults to 60, after which the old key stops working
}
```

Observed shapes and how often they occur in the registry:

| Shape | Count | Example |
|---|---|---|
| `{key:[a,b]}` (two-key chord) | 60 | `G then I`, `N then P`, `M then B` |
| `{key:a}` (bare key) | 38 | `C`, `S`, `?`, `[` |
| `{key, shift}` | 15 | `Shift E` estimate |
| `{key, alt}` | 13 | `Alt F` favorite |
| `{key, mod}` | 11 | `Mod .` copy ID |
| `{key, mod, shift, runWithInputFocus}` | 10 | `Mod Shift O` sub-issue |
| `{key:[a,b,c], alt}` | 3 | `Alt G then D then F` (developer) |
| Platform-conditional | 7 | `{key:'r', ctrl:true, alt:!isMac}` add customer request |

### 1.2 Grammar (EBNF)

```
shortcut   = chord | sequence ;
sequence   = step , { " then " , step } ;            (* at most 10 keys, gap ≤ 1200 ms *)
chord      = { modifier , "+" } , key ;
modifier   = "Mod" | "Ctrl" | "Alt" | "Shift" ;       (* Mod = ⌘ on Apple, Ctrl elsewhere *)
step       = key ;                                     (* modifiers apply to the whole sequence *)
key        = letter | digit | punct | named ;
named      = "Enter" | "Escape" | "Backspace" | "Delete" | "Tab" | "Space"
           | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "F10" ;
```

### 1.3 Dispatch rules (from `startup-root`)

1. **Key buffer** (`ben(10, 1200, handler)`): each non-modifier keydown is lower-cased and pushed. The buffer is
   cleared when the gap exceeds 1,200 ms or the event target changes. Auto-repeat only fires actions that set
   `runOnRepeatKeyPress`.
2. **Letters come from the physical key** (`keyCode` 65–90) rather than `event.key`, so ⌥-letters (`ƒ`) and non-Latin
   layouts still match. With Alt held, punctuation uses a keyCode table (`187→=`, `188→,`, `189→-`, `190→.`, `191→/`, …).
   Digits use the physical digit key, so `Shift 1` still matches on AZERTY.
3. **Modifier-less punctuation**: `! " # % & / ( ) = + ? _ < >` ignore the Shift state (they need Shift on many layouts),
   but they never match while Meta, Alt or Ctrl is held.
4. **Platform folding**: on macOS and iPadOS `mod` must equal ⌘ and `ctrl` must equal Control. Elsewhere `mod` and `ctrl`
   both mean Ctrl. On non-Apple platforms, Shift plus `.`/`,`/`'` also matches the unshifted name via `event.code`
   (`Period`, `Comma`, `Quote`).
5. **Matching** (`keyboardShortcutApplicable`): the sequence length must equal the buffer length, the joined keys must
   match, and modifiers must match exactly unless the key is modifier-less. The action must also be `applicable(ctx)`
   and either allowed with input focus or invoked while no text input has focus.
6. **Priority**: `keyboardShortcut` is checked first, then `alternativeKeyboardShortcut`, then `deprecatedKeyboardShortcut`.
   A hit on the deprecated key runs the action and shows a toast: "*X* has a new shortcut: … The previous keyboard
   shortcut will be removed soon." After `deprecationDate + gracePeriodDays` (60 by default) the old key is ignored.
7. **Prefix wait**: when no action matches yet but `hasShortcutStartingWith(keys)` is true, the key is held for the
   rest of the sequence. If the page has a *type-to-focus* handler (for example a filter box), the typed text is passed
   to it after 1,200 ms.
8. **Blockers**: shortcuts don't fire while the action menu is open, while `preventListeningToKeyboardShortcuts` is
   set, or while focus is in a text field. The exceptions are shortcuts with Alt, Ctrl or Meta, and the arrow and
   Escape pass-throughs.
9. **`disabledReason(ctx)`**: when it returns text, the shortcut shows that text as a toast instead of running.
10. **YubiKey guard**: a `c` keypress buffered within 35 ms of another key is treated as a hardware OTP burst.
    Shortcuts pause for 1 s and a toast says "Keyboard shortcuts were temporarily disabled to prevent accidental
    actions".
11. **User remapping**: `user.settings.customShortcuts = [{actionId, shortcut | null}]`. `withCustomShortcuts()`
    replaces the default, and `null` unbinds the action. Only actions with a stable string `id` can be remapped.

---

## 2. Action Manager architecture

### 2.1 Action object (fields by frequency across 966 `startup-root` actions)

| Field | Uses | Purpose |
|---|---|---|
| `id` | 966 | Stable string such as `GOTO_INBOX` (remappable) or a generated `q()` id |
| `name` | 966 | A string or a `ctx => ReactNode`, with "…" when a picker follows |
| `group` | 964 | A group object `{name, priority, defaultImage, promoteToTitle}` (see 2.3) |
| `applicable(ctx)` | 863 | Visibility predicate based on route, targeted models, permissions and feature flags |
| `execute(ctx)` / `link(ctx)` | 709 / 63 | Run something, or navigate to a URL |
| `image` | 695 | Icon in menus |
| `keywords` | 398 | Extra fuzzy-search terms (`"open"`, `"add new"`, `"ai ask linear"`) |
| `keyboardShortcut` | 235 | See §1 |
| `subActions(ctx)` / `subActionsHoisting` | 190 / 191 | Nested picker pages, and whether children appear in the root search |
| `disabledReason(ctx)` | 168 | Shown in menus and toasts instead of running |
| `actionVerb` | 116 | "Go", "Open", "Create", used in breadcrumbs and analytics |
| `subActionPlaceholder` | 99 | Placeholder for the nested search field |
| `recalculateOnInput` | 92 | Rebuild sub-actions on every keystroke (async search) |
| `undoName` | 89 | Label for the undo toast |
| `multiSelectSubActions`, `selected(ctx)` | 45 / 42 | Checkbox pickers (labels, subscribers) |
| `availabilityDuringBootstrap` | 45 | Allowed before sync finishes |
| `hideInCommandMenu`, `onlyVisibleThroughSearch` | 39 / 21 | Shortcut-only or search-only actions |
| `subActionsHaveKeyboardShortcuts` | 19 | Children carry their own keys (priority `0`–`4`, status `1`–`9`) |
| `searchOperators`, `searchShortcut` | 18 / 14 | Operator-aware search, such as `is:` and `@` |
| `immediatelyExecuteSingularSubAction` | 12 | Skip the picker when only one option exists |
| `alternativeKeyboardShortcut`, `deprecatedKeyboardShortcut` | 3 / 3 | Second binding, and a retired binding with a grace period |
| `runsShortcutsWithInputFocus(ctx)`, `changesFocus`, `divider`, `scoreOverride`, `askLinearOnNoResults` | ≤5 each | Edge cases |

### 2.2 Registry class (`ActionRegistry`, in `startup-root`)

```ts
class ActionRegistry {
  preregisteredActions: Action[]                              // global, module-level
  registeredActions: Map<number, {action, shortcutHandler}>  // registered by mounted components (useActionRegistry)
  modifierLessKeys = new Set('!"#%&/()=+?_<>')
  registerAction(action, handler) → id   /  unregisterAction(id)
  actionsForContext(ctx)                   // scope 'workspace' → only preregistered
  applicableActions(actions, ctx, opts)    // filter + fuzzy search + withCustomShortcuts
  applicableActionsAsync(...)              // chunked (rde, minChunkSize 1) with an AbortSignal; never blocks a frame
  actionForKeyboardEvent(keyState, ctx)    // dispatch (see §1.3)
  hasShortcutStartingWith(keys, shift, ctx)
  keyboardShortcutsMatchKeys / keyboardShortcutApplicable / shortcutEndsWithKey
  withCustomShortcuts(actions, user)
}
```

Static helpers on the action utilities class: `getActionName`, `getActionBreadcrumb`, `getParentActionLabels`,
`getKeyboardShortcut` (applies the user override), `shortcutRunsWithFocus`, `hasKeyboardShortcuts`, `scoreAction`,
`isExactSearchMatch`, `getFuzzyActionScore`, `applyScoreCorrections`, `isApplicableAction`,
`isUnavailableDueToBootstrap`, `getActionGroupName`, `joinActionGroupsWithDividers`, `resolveActionFactories`,
`createGroupingActions`.

**Menu surfaces** (enum): `commandMenu = 0`, `smallCommandMenu = 1`, `contextualMenu = 2`. A context menu is the command
menu scoped to the targeted models. Tooltips call `getKeyboardShortcut` and render `<kbd>` pairs. The modal is a
hand-curated list with its own wording, and it misses 135 bound shortcuts (§4).

**Search match types**: `identifier, literal, partialFull, partial, fuzzy, fuzzyFull`, ranked against
`DEFAULT_MIN_APPLICABILITY_SCORE`, a fuzzy band of `0.15`–`0.85`, and a bonus when a bare digit equals the
action's single-key shortcut.

### 2.3 Groups and ordering

Groups order the ⌘K results. Bands (enum `ActionGroupPriority`): `targetedModelActions 0`,
`nonTargetedModelActions 1000`, `viewActions 2000`, `navigationActions 2500`, `miscActions 3000`, `searchActions 5000`,
`developerActions 6000`, `searchResultActions 7000`.

**Model-targeted groups** name themselves from the selection, such as "MKT-12 Fix login", "3 issues" or "Project ·
Launch". Each sets `promoteToTitle` when its model is targeted: Issue, Review, Project, Document, Team, Release, View,
Initiative, Customer, Automation (dynamic noun, currently "Automation"), Feature flag, Customer request, Cycle,
Pipeline, Notification, Milestone, Dashboard, Label.

**Static groups**: Navigation · Tabs · Help · Template · Settings · Miscellaneous · Developer · AI panel · Agent chat ·
Workbench · Display options · Filter · Export · Favorite(s) · Drafts · Notifications · Integrations · MCPs ·
Administration · Account · Workspace · Teams · Views · Quick actions · Releases · Customers · Arcade · Asks Page · Email
intake address · Third-party application approval requests.

Actions per resolved group (top 20): Developer 173 · Miscellaneous 121 · Navigation 112 · Issue 100 · Review 59 · Project
47 · AI panel 24 · Tabs 20 · Help 19 · Integrations 18 · Settings 17 · Team 17 · Document 17 · Template 16 · Display options
16 · Agent chat 16 · Comment 15 · Release 13 · Initiative 13 · Filter 11.

### 2.4 Example: an action exactly as shipped (de-minified)

```js
{
  id: 'GOTO_INBOX', name: 'Go to inbox', actionVerb: 'Go', keywords: 'open',
  keyboardShortcut: { key: ['g', 'i'] },
  group: Navigation,
  applicable: ctx => !ctx.location.pathname.startsWith(inboxPath(ctx.organization)),
  link: ctx => inboxPath(ctx.organization),
}
{
  id: q(), name: 'Create new project…',
  keyboardShortcut: { key: ['n', 'p'] },
  deprecatedKeyboardShortcut: { key: ['p', 'c'], deprecationDate: new Date('2025-11-30') },
  group: Projects, keywords: 'add new', execute: ctx => openNewProjectModal(ctx),
}
```

Note that a *Go to X* action is not applicable while you are already on X, so the chord does nothing there.

---

## 3. Every shortcut in the Keyboard Shortcuts modal (229)

Opened with `Ctrl /` (`?` → *Keyboard shortcuts* also works). `Ctrl` here is `⌘` on macOS whenever the registry says
`mod`. "A then B" is a sequence. "A or B" lists alternative keys.

### General (9)

| Action | Keys |
|---|---|
| Open command menu | `Ctrl` `K` |
| Save or submit | `Ctrl` `Enter` |
| Send comment | `Enter` |
| Back | `Esc` |
| Open search | `/` |
| Open help menu | `?` |
| View keyboard shortcuts | `Ctrl` `/` |
| Switch workspace | `O` then `W` |
| Log out | `Alt` `Shift` `Q` |

### Navigation (40)

| Action | Keys |
|---|---|
| Toggle left sidebar | `[` |
| Toggle right sidebar | `]` |
| Open issue | `O` then `I` |
| Open parent issue | `Ctrl` `Shift` `↑` |
| Go to team | `Ctrl` `Shift` `1-9` |
| Go to rail item | `1-9` |
| Go to view tab | `Alt` `1-9` |
| Go to split view tab | `Alt` `Shift` `1-9` |
| Go to inbox | `G` then `I` |
| Go to Agent | `G` then `J` |
| Go to issues | `G` then `M` |
| Go to triage | `G` then `T` |
| Go to drafts | `G` then `D` |
| Go to active issues | `G` then `A` |
| Go to backlog | `G` then `B` |
| Open team archive | `G` then `X` |
| Go to all issues | `G` then `E` |
| Go to cycles | `G` then `C` |
| Go to Automations | `G` then `L` |
| Go to current cycle | `G` then `V` |
| Go to upcoming cycle | `G` then `W` |
| Go to projects | `G` then `P` |
| Go to reviews | `G` then `R` |
| Go to preferences | `G` then `S` |
| Go to workspace settings | `G` then `K` |
| Open a favorite | `O` then `F` |
| Open a project | `O` then `P` |
| Open a cycle | `O` then `C` |
| Open a user | `O` then `U` |
| Open a team | `O` then `T` |
| Open view | `O` then `V` |
| Open a document | `O` then `D` |
| Go to initiatives | `G` then `N` |
| Go to dashboards | `G` then `-` |
| Open initiative | `O` then `N` |
| Go to customers | `G` then `Q` |
| Open a customer | `O` then `Q` |
| Open link from last toast | `Ctrl` `Alt` `O` |
| Dismiss all toasts | `Ctrl` `Alt` `X` |
| Show display options | `Shift` `V` |

### Issues (39)

| Action | Keys |
|---|---|
| New issue | `C` |
| New issue from template | `Alt` `C` |
| New issue in full screen view | `V` |
| Assign issue to user | `A` |
| Assign to me | `I` |
| Apply template to issue | `Ctrl` `Alt` `Shift` `T` |
| Change labels | `L` |
| Change issue status | `S` |
| Change priority | `P` |
| Change estimate | `Shift` `E` |
| Set due date | `Shift` `D` |
| Remove due date | `Ctrl` `Shift` `D` |
| Rename | `Shift` `R` |
| Focus issue description input | `Ctrl` `Shift` `I` |
| Mark as favorite | `Alt` `F` |
| Remind about issue | `Shift` `H` |
| Move to another team | `Ctrl` `Shift` `M` |
| Delete issue | `Ctrl` `Delete` |
| Restore issue | `#` |
| Subscribe to issue | `Shift` `S` |
| Manage issue subscribers | `Ctrl` `Shift` `S` |
| Mark as blocked | `M` then `B` |
| Mark as blocking | `M` then `X` |
| Reference related issue | `M` then `R` |
| Mark as duplicate of another issue | `M` then `M` |
| Link any URL to issue… | `Ctrl` `Alt` `L` |
| Copy issue id | `Ctrl` `.` |
| Copy git branch name | `Ctrl` `Shift` `.` |
| Copy issue URL | `Ctrl` `Shift` `,` |
| Copy issue title | `Ctrl` `Shift` `'` |
| Copy everything as Markdown | `Ctrl` `Alt` `C` |
| Copy as prompt | `Ctrl` `Alt` `P` |
| Create sub-issue | `Ctrl` `Shift` `O` |
| Add to cycle | `Shift` `C` |
| Add to project | `Shift` `P` |
| Add to project milestone | `Shift` `M` |
| Set parent issue | `Ctrl` `Shift` `P` |
| Open sub-issue | `Ctrl` `Shift` `↓` |
| Toggle links section | `Ctrl` `Shift` `L` |

### Projects (16)

| Action | Keys |
|---|---|
| New project | `N` then `P` |
| Change project status | `P` then `S` |
| Change project initiatives | `P` then `N` |
| Change project lead | `P` then `A` |
| Change project members | `P` then `M` |
| Change project teams | `P` then `T` |
| Change project labels | `P` then `L` |
| Set start date | `Ctrl` `Alt` `S` |
| Set target date | `Ctrl` `Alt` `D` |
| Mark as favorite | `Alt` `F` |
| Remind about project | `Shift` `H` |
| Open project updates & activity | `Ctrl` `U` |
| Write new project update | `Ctrl` `Shift` `U` |
| Copy project ID | `Ctrl` `.` |
| Copy project URL | `Ctrl` `Shift` `,` |
| Copy project title | `Ctrl` `Shift` `'` |

### Initiatives (9)

| Action | Keys |
|---|---|
| Change initiative owner | `N` then `O` |
| Set target date | `Ctrl` `Alt` `D` |
| Mark as favorite | `Alt` `F` |
| Remind about initiative | `Shift` `H` |
| Open initiative updates & activity | `Ctrl` `U` |
| Write new initiative update | `Ctrl` `Shift` `U` |
| Copy initiative ID | `Ctrl` `.` |
| Copy initiative URL | `Ctrl` `Shift` `,` |
| Copy initiative title | `Ctrl` `Shift` `'` |

### Documents (1)

| Action | Keys |
|---|---|
| New document | `N` then `D` |

### List / Board (21)

| Action | Keys |
|---|---|
| Peek into item | `Space` |
| Open focused item | `Enter` |
| Select item | `X` |
| Select all items in a group | `Ctrl` `Alt` `A` |
| Select all items | `Ctrl` `A` |
| Clear selection | `Esc` |
| Toggle layout view | `Ctrl` `B` |
| Copy page URL | `Ctrl` `Shift` `C` |
| Move up | `↑` or `K` |
| Move down | `↓` or `J` |
| Move right | `→` |
| Move left | `←` |
| Select multiple items in a list | `Shift` `Click` |
| Move to top of the group | `Alt` `Shift` `↑` |
| Move one position up | `Alt` `↑` |
| Move one position down | `Alt` `↓` |
| Move to bottom of the group | `Alt` `Shift` `↓` |
| Move to the left column | `Ctrl` `←` |
| Move to the right column | `Ctrl` `→` |
| Collapse/expand row | `T` |
| Collapse/expand all rows | `Alt` `T` |

### Timeline (15)

| Action | Keys |
|---|---|
| Toggle timeline project list | `Shift` `{` |
| Select project / milestone | `X` |
| Select project or next milestone | `→` |
| Select previous milestone or project | `←` |
| Deselect project or milestone | `Esc` |
| Keep dependencies & milestones in place | `Ctrl` `Drag project` |
| Shift dependencies | `Shift` `Drag project` |
| Shift subsequent milestones | `Shift` `Drag milestone` |
| Zoom in/out | `Ctrl` `Scroll` |
| Zoom out | `-` |
| Zoom in | `=` |
| Zoom to year | `Y` |
| Zoom to quarter | `Q` |
| Zoom to month | `M` |
| Zoom to week | `W` |

### Comments (2)

| Action | Keys |
|---|---|
| Comment on issue | `Ctrl` `M` |
| Reply to comment | `R` |

### Reviews (21)

| Action | Keys |
|---|---|
| Switch between split and unified view | `Ctrl` `B` |
| Show display options | `Shift` `V` |
| Toggle line wrapping | `W` then `L` |
| Toggle structural highlighting | `S` then `H` |
| Toggle edit mode | `Q` then `E` |
| Focus file filter | `T` |
| Search in files | `Ctrl` `F` |
| Collapse/expand hovered file | `Alt` `T` |
| Collapse/expand all files | `Alt` `Shift` `T` |
| Expand/collapse unchanged code in hovered file | `Alt` `E` |
| Mark hovered file as reviewed | `A` |
| Mark all files as reviewed | `Alt` `A` |
| Review diff in full window | `.` |
| Go to diff above in stack | `Alt` `K` |
| Go to diff below in stack | `Alt` `J` |
| Select reviewers | `Shift` `R` |
| Quick approve | `R` then `A` |
| Submit review | `R` then `S` |
| Submit review approving | `Ctrl` `Enter` |
| Submit review as a comment | `Ctrl` `Shift` `Enter` |
| Submit review requesting changes | `Ctrl` `Alt` `Enter` |

### Inbox (5)

| Action | Keys |
|---|---|
| Delete notification | `E` or `⌫` |
| Delete all read notifications | `Shift` `⌫` |
| Mark as read/unread | `U` |
| Mark all as read | `Alt` `U` |
| Snooze notification | `H` |

### Filters (3)

| Action | Keys |
|---|---|
| Add filter | `F` |
| Clear all filters | `Alt` `Shift` `F` |
| Clear last issue filter | `Shift` `F` |

### Triage (4)

| Action | Keys |
|---|---|
| Snooze issue | `H` |
| Accept issue | `Shift` `1` |
| Decline issue | `Shift` `2` |
| Mark issue as duplicate | `Shift` `3` |

### Editor (28)

| Action | Keys |
|---|---|
| Bold | `Ctrl` `B` |
| Italic | `Ctrl` `I` |
| Underline | `Ctrl` `U` |
| Strikethrough | `Ctrl` `Shift` `X` |
| Attach image/file | `Ctrl` `Shift` `U` |
| Inline code | `Ctrl` `E` |
| Turn text into link | `Ctrl` `K` |
| Blockquote | `Alt` `Shift` `.` |
| Regular text | `Ctrl` `Alt` `0` |
| Heading 1 | `Ctrl` `Alt` `1` |
| Heading 2 | `Ctrl` `Alt` `2` |
| Heading 3 | `Ctrl` `Alt` `3` |
| Heading 4 | `Ctrl` `Alt` `4` |
| Collapsible section | `Ctrl` `Shift` `6` |
| Checklist | `Ctrl` `Shift` `7` |
| Toggle checklist | `Ctrl` `↵` |
| Toggle nested checklist | `Ctrl` `Shift` `↵` |
| Bulleted list | `Ctrl` `Shift` `8` |
| Numbered list | `Ctrl` `Shift` `9` |
| Code block | `Ctrl` `Shift` `\` |
| New line in document | `Enter` |
| New line in comment | `Shift` `Enter` |
| Move selection up | `Alt` `↑` |
| Move selection down | `Alt` `↓` |
| Focus block controls | `Alt` `F10` |
| Open block menu | `Shift` `F10` |
| Undo | `Ctrl` `Z` |
| Redo | `Ctrl` `Shift` `Z` |

### Markdown formatting (16)

| Action | Keys |
|---|---|
| Heading 1 | `#` then `Space` |
| Heading 2 | `##` then `Space` |
| Heading 3 | `###` then `Space` |
| Heading 4 | `####` then `Space` |
| Bulleted list | `-` then `Space` |
| Numbered list | `1.` then `Space` |
| Checklist | `[]` |
| Blockquote | `>` then `Space` |
| Code block | ```` ``` ```` |
| Table | `\|--` |
| Italic | `_Text_` |
| Bold | `**Text**` |
| Strikethrough | `~Text~` |
| Inline code | `` `Code` `` |
| Horizontal divider | `***` then `Space` |
| Collapsible section | `>>>` then `Space` |

---

## 4. Shortcuts that exist only in the registry (135)

These are bound in code but missing from the modal. Contextual ones (Reviews, Tabs, Timeline, Dashboards) apply only on
their surface. `✎` = fires while typing (`runWithInputFocus`). `¹` = platform-conditional modifier: Alt is required
on Windows and Linux but not on macOS, where Control alone is used.

Highlights worth copying:

- **Tabs** (desktop and web tabs): `Mod T` new, `Mod Shift [`/`]` previous/next, `Ctrl Tab` cycle, `Mod 1–9` jump,
  `Mod Alt W` close the others, `Mod Shift A` tab picker.
- **Command shortcuts not in the modal**: `O then S` open settings, `O then R` open reviews, `O then B` open a chat,
  `N then I` new initiative, `N then U` write update, `N then R` new release, `N then C` new comment, `W then O` open
  issue/PR in…, `Mod Y` recently viewed, `Mod Escape` back to app, `.` open in full view.
- **Agent**: `Mod J` *Ask Linear…* (in inputs too). `B` *Start agent chat…*. `Mod Alt J` *Open in workbench*.
  `Mod Shift J` toggle the agent chat. `Mod Backspace` archive chat. `Mod Shift U` attach a file to the chat.
- **Review diff**: `Mod P` go to file, `Mod Shift E` go to symbol, `Mod Alt G` go to Guide section, `Mod Alt Shift ↑/↓`
  previous/next Guide section, `Mod B` code layout.
- **Developer** (staff only): `Alt D` toolbar, `Alt G then D then F/S/D` flags/stats/misc, `Mod Alt Shift R` refresh the
  local database, `Alt Shift S` sync event panel, and the Konami code opens Arcade.

| Group | Action | Keys |
|---|---|---|
| AI panel | Archive chat | `Mod` `Backspace(mac)/Delete` |
| AI panel | File | `Mod` `Shift` `U` |
| AI panel | Start agent chat… | `B` |
| Comment | Reply to update… | `R` |
| Customer | Add customer request… | `Ctrl` `Alt`¹ `R` ✎ |
| Customers | Add customer request… | `Ctrl` `Alt`¹ `R` ✎ |
| Dashboard | Close panel | `Escape` |
| Developer | Check sync using Postgres… | `Mod` `Alt` `Shift` `S` |
| Developer | Dev: Feature flags | `Mod` `Shift` `F` ✎ |
| Developer | Dev: Toggle "…" flag | `Mod` `Alt` `Shift` `F` ✎ |
| Developer | Developer | `Mod` `Shift` `D` |
| Developer | Export diff debug data | `Mod` `Alt` `Shift` `D` then `E` |
| Developer | Open diff in debugger | `Mod` `Alt` `Shift` `G` |
| Developer | Open feature flags | `Alt` `G` then `D` then `F` |
| Developer | Open misc debug | `Alt` `G` then `D` then `D` |
| Developer | Open stats debug | `Alt` `G` then `D` then `S` |
| Developer | Orbit Demo | `Ctrl` `Alt` `O` |
| Developer | Purge team issues from memory | `Mod` `Alt` `Shift` `P` |
| Developer | Refresh local database | `Mod` `Alt` `Shift` `R` |
| Developer | Show developer toolbar | `Alt` `D` |
| Developer | Toggle sync events panel | `Alt` `Shift` `S` |
| Developer | Toggle tweaks panel | `Mod` `Shift` `K` |
| Display options | Toggle code layout | `Mod` `B` |
| Display options | Toggle wrap lines | `W` then `L` |
| Document | Change document subscribers… | `Mod` `Shift` `S` |
| Document | Move to… | `Shift` `P` |
| Documents | Go to next change | `Alt` `ArrowDown` ✎ |
| Documents | Go to previous change | `Alt` `ArrowUp` ✎ |
| Drafts | Save draft | `Mod` `Shift` `S` |
| Filter | Add dashboard filter… | `F` |
| Filter | Clear last filter | `Shift` `F` |
| Help | Help | `?` |
| Help | Open Keyboard Shortcuts Cheat Sheet | `Mod` `/` |
| Initiative | Create sub-initiative… | `N` then `I` |
| Initiatives | Create new initiative… | `N` then `I` |
| Initiatives | Write initiative update… | `N` then `U` |
| Issue | Add comment | `R` |
| Issue | Add link… | `Ctrl` `Alt`¹ `L` ✎ |
| Issue | Add sub-issue… | `Mod` `Shift` `O` ✎ |
| Issue | Apply template… | `Mod` `Alt` `T` ✎ |
| Issue | Change subscribers… | `Mod` `Shift` `S` |
| Issue | Create issue & build | `Mod` `Shift` `B` ✎ |
| Issue | Focus issue description | `Ctrl` `Shift` `I` ✎ |
| Issue | Move to a different team… | `Mod` `Shift` `M` ✎ |
| Issue | Open issue in… | `W` then `O` |
| Issue | Set team… | `Mod` `Shift` `M` ✎ |
| Issues | Create issue in fullscreen… | `V` |
| List | Select all | `Mod` `A` |
| Miscellaneous | Add comment | `R` |
| Miscellaneous | Add comment | `Alt` `R` |
| Miscellaneous | Close Command Menu | `Mod` `K` ✎ |
| Miscellaneous | Close fullscreen | `Escape` |
| Miscellaneous | Expand or collapse unchanged code | `Alt` `E` |
| Miscellaneous | Expand to fullscreen | `Ctrl` `Shift` `F` |
| Miscellaneous | Move to bottom | `Alt` `Shift` `ArrowDown` |
| Miscellaneous | Move to top | `Alt` `Shift` `ArrowUp` |
| Miscellaneous | Navigate down | `J` |
| Miscellaneous | Navigate up | `K` |
| Miscellaneous | New comment… | `N` then `C` |
| Miscellaneous | Next | `ArrowRight` |
| Miscellaneous | Open full screen | `Mod` `O` ✎ |
| Miscellaneous | Open in full view | `.` |
| Miscellaneous | Previous | `ArrowLeft` |
| Miscellaneous | Reply | `R` |
| Miscellaneous | Search preferences | `/` |
| Miscellaneous | Search settings | `/` |
| Miscellaneous | Select all | `Mod` `A` |
| Miscellaneous | Select none | `Escape` |
| Miscellaneous | Select project | `X` |
| Miscellaneous | Toggle all | `Alt` `T` |
| Miscellaneous | Toggle all groups | `Alt` `T` |
| Miscellaneous | Toggle group | `T` |
| Navigation | Back to app | `Mod` `Escape` ✎ |
| Navigation | Back to Focus | `Escape` |
| Navigation | Close edit mode | `Escape` |
| Navigation | Download email | `Mod` `D` |
| Navigation | Go back | `Escape` |
| Navigation | Go to … | `G` then `L` |
| Navigation | Go to advanced search | `/` |
| Navigation | Go to home | `G` then `H` |
| Navigation | Go to next cycle | `Alt` `K` |
| Navigation | Go to previous cycle | `Alt` `J` |
| Navigation | Go to pulse | `G` then `F` |
| Navigation | Go to team updates | `G` then `U` |
| Navigation | Go to triage issues | `G` then `T` |
| Navigation | Go to views | `G` then `U` |
| Navigation | Open chat… | `O` then `B` |
| Navigation | Open customer… | `O` then `Q` |
| Navigation | Open cycle… | `O` then `C` |
| Navigation | Open diary | `D` |
| Navigation | Open document… | `O` then `D` |
| Navigation | Open favorite… | `O` then `F` |
| Navigation | Open in desktop app | `Mod` `Ctrl` `,` |
| Navigation | Open in new window | `Ctrl` `,` |
| Navigation | Open project… | `O` then `P` |
| Navigation | Open recently viewed | `Mod` `Y` |
| Navigation | Open reviews… | `O` then `R` |
| Navigation | Open settings… | `O` then `S` |
| Navigation | Open team… | `O` then `T` |
| Navigation | Open user… | `O` then `U` |
| Navigation | Preferences… | `G` then `S` |
| Navigation | Switch to next compose mode | `Mod` `J` ✎ |
| Pipeline | Create new release… | `N` then `R` |
| Project | Add milestone | `Mod` `Shift` `M` ✎ |
| Project | Edit… | `Enter` |
| Project | Select project to write project update… | `Mod` `Shift` `U` |
| Project | Target date… | `T` |
| Project | Write project update | `N` then `U` |
| Project | Write project update | `Mod` `Shift` `U` |
| Projects | Create new project… | `N` then `P` |
| Release | Add issues to release… | `Alt` `R` |
| Releases | Create new release… | `N` then `R` |
| Review | Copy branch name | `Mod` `Shift` `.` ✎ |
| Review | Go to file… | `Mod` `P` ✎ |
| Review | Go to Guide section… | `Mod` `Alt` `G` ✎ |
| Review | Go to symbol… | `Mod` `Shift` `E` ✎ |
| Review | Next Guide section | `Mod` `Alt` `Shift` `ArrowDown` |
| Review | Open pull request in… | `W` then `O` |
| Review | Previous Guide section | `Mod` `Alt` `Shift` `ArrowUp` |
| Search | Go to … | `Enter` |
| Tabs | Close new tab overlay | `Mod` `T` ✎ |
| Tabs | Close other tabs | `Mod` `Alt` `W` ✎ |
| Tabs | Cycle tab backward | `Ctrl` `Shift` `Tab` ✎ |
| Tabs | Cycle tab forward | `Ctrl` `Tab` ✎ |
| Tabs | Jump to last | `Mod` `9` ✎ |
| Tabs | Jump to tab | `Mod` `<e>` ✎ |
| Tabs | New tab | `Mod` `T` ✎ |
| Tabs | Next tab | `Mod` `Shift` `]` ✎ |
| Tabs | Open tab… | `Mod` `Shift` `A` ✎ |
| Tabs | Previous tab | `Mod` `Shift` `[` ✎ |
| Template | Apply project template… | `Ctrl` `Alt` `T` ✎ |
| View | Copy share link | `Mod` `Shift` `C` |
| View | Save to this view | `Alt` `S` |
| Work (yE dynamic noun) | Send inbox notifications | `Mod` `Shift` `S` |
| Workbench | Open in workbench | `Mod` `Alt` `J` ✎ |

---

## 5. Prefix families (the chord vocabulary)

| Prefix | Meaning | Members |
|---|---|---|
| `G` | **Go** to a place | `I` inbox · `J` Agent · `M` my issues · `H` home · `T` triage · `D` drafts · `A` active · `B` backlog · `X` archive · `E` all issues · `C` cycles · `V` current cycle · `W` upcoming cycle · `L` Automations · `P` projects · `R` reviews · `S` preferences · `K` workspace settings · `N` initiatives · `-` dashboards · `Q` customers · `F` pulse · `U` team updates/views |
| `O` | **Open** a picker | `I` issue · `W` workspace · `F` favorite · `P` project · `C` cycle · `U` user · `T` team · `V` view · `D` document · `N` initiative · `Q` customer · `S` settings · `R` reviews · `B` chat |
| `N` | **New** | `P` project · `D` document · `I` initiative · `U` update · `R` release · `C` comment · `O` initiative owner (initiative page) |
| `M` | **Mark** relation | `B` blocked by · `X` blocking · `R` related · `M` duplicate of |
| `P` | **Project property** (project page) | `S` status · `N` initiatives · `A` lead · `M` members · `T` teams · `L` labels |
| `R` | **Review** | `A` quick approve · `S` submit review |
| `W` | **Open with / wrap** | `O` open in… · `L` toggle line wrap |
| `Q`, `S` | Review view toggles | `Q E` edit mode · `S H` structural highlighting |
| `Alt G D` | Developer | `F` flags · `S` stats · `D` misc |

Single letters act on the focused or selected item: `C` create · `V` create fullscreen · `A` assign · `I` assign to me ·
`L` labels · `S` status · `P` priority · `E` delete notification (inbox) · `H` snooze or remind · `U` read/unread ·
`R` reply · `X` select · `T` collapse · `F` filter · `J`/`K` move · `Space` peek · `.` full view · `#` restore · `[`/`]`
sidebars · `1`–`9` rail item. Shift letters edit secondary properties: `Shift E` estimate · `Shift D` due date ·
`Shift R` rename · `Shift C` cycle · `Shift P` project · `Shift M` milestone · `Shift S` subscribe · `Shift H` remind ·
`Shift V` display options · `Shift F` clear last filter · `Shift 1/2/3` triage accept/decline/duplicate.

---

## Legan mapping

Legan's `useHotkey` (`app/src/design-system/hooks/useHotkey.js`) already uses the same 1,200 ms sequence window and
reads letters from `event.code`. Product rule: **Linear's Workbench is Legan's Work.** Use "Work" in every label,
tooltip and modal row, as enforced by `brand/no-workbench-copy` in
[LEGAN-HARNESS-RULES.md](LEGAN-HARNESS-RULES.md). The route `/workbench` and the icon `railWorkbench` stay as they are.

### Current Legan bindings compared with Linear

| Legan binding (file) | Legan does | Linear | Verdict |
|---|---|---|---|
| `g h` (shell/Shell.jsx) | → `/issues` | `G H` Go to home | ✅ Keep (Legan's home is Issues) |
| `g i` | → Inbox | `G I` Go to inbox | ✅ |
| `g w` | → Work | `G W` **Go to upcoming cycle** | ⚠️ **Conflict.** Use `G J` (Linear's *Go to Agent*, the surface Work replaces). Keep `g w` as an alias only while Legan has no cycles |
| `g r` | → Reviews | `G R` Go to reviews | ✅ |
| `g s` (assist/index.jsx) | → Settings | `G S` preferences · `G K` workspace settings | ✅ Add `g k` for workspace settings |
| `/` | → Search | `/` Open search | ✅ |
| `mod+k` | Command menu | `Mod K` | ✅ |
| `c` | New issue | `C` | ✅ |
| `n p` / `n d` / `n i` | New project / document / initiative | `N P` / `N D` / `N I` | ✅ |
| `j` on an issue (assist/index.jsx) | Opens the agent panel | `J` = navigate down · `Mod J` = Ask Linear | ⚠️ Move to **`mod+j`** with `allowInInput`. Leave `j`/`k` for next/previous issue |
| `d` on a list or issue | Due-date menu | `Shift D` set due date (`Mod Shift D` removes it) | ⚠️ Rebind to **`shift+d`** |
| `s` `a` `l` `p` `shift+p` `x` `j/k` `enter` `escape` `mod+a` `f` `alt+f` | Status, assignee, labels, priority, project, select, move, open, clear, select all, filter, favorite | Same | ✅ |
| Inbox `e` `u` `h` `j/k` `f` | Archive, read, snooze, move, filter | `E`/`⌫` delete · `U` · `H` · `J/K` · `F` | ✅ Add `alt+u` (mark all read) and `shift+backspace` (delete read) |
| Work `c` (assist/Workbench.jsx) | New Work item | `B` *Start agent chat…* | ✅ Keep `c` inside Work (create = C). Also bind `b` globally |
| Work `shift+r`, `mod+f` | Rename, find | `Shift R` rename | ✅ |
| `[` (Sidebar.jsx) | Toggle sidebar | `[` | ✅ Add `]` for the right sidebar |
| Views `alt+v` (org/Views.jsx) | New view | No default binding (*Create view…* is unbound) | 🟡 Legan-only. Fine, but don't use `V` (Linear: fullscreen create) |

### Recommended Legan action IDs (Work, not Workbench)

| Legan action id | Name (copy) | Keys | Linear source |
|---|---|---|---|
| `nav.work` | Go to Work | `G J` (alias `G W` until cycles exist) | `G J` Go to Agent |
| `nav.inbox` / `nav.reviews` / `nav.issues` / `nav.projects` / `nav.initiatives` / `nav.docs` | Go to … | `G I` / `G R` / `G M` / `G P` / `G N` / `G D`* | Same (*Linear `G D` = drafts) |
| `work.ask` | Ask Legan… | `Mod J` ✎ | Ask Linear… |
| `work.new` | New Work item | `C` inside Work · `B` global | Start agent chat… |
| `work.openIn` | Open in Work | `Mod Alt J` ✎ | Open in workbench |
| `work.toggleChat` | Show/hide chat | `Mod Shift J` ✎ | Agent chat toggle |
| `work.archive` | Archive | `Mod Backspace` | Archive chat |
| `work.snooze` | Snooze until attention is needed | `H` | Snooze Workbench item… |
| `issue.*` | Status/Assignee/Labels/Priority/Estimate/Due/Rename | `S` `A` `L` `P` `Shift E` `Shift D` `Shift R` | §3 Issues |
| `issue.relation.*` | Blocked by / Blocking / Related / Duplicate | `M B` `M X` `M R` `M M` | §3 Issues |
| `review.approve` / `review.submit` | Quick approve / Submit review | `R A` / `R S` · `Mod Enter` | §3 Reviews |
| `help.shortcuts` | Keyboard shortcuts | `Mod /` | View keyboard shortcuts |

### Implementation notes for Legan

1. **Move to data-driven actions.** Replace scattered `useHotkey` calls with
   `defineAction({id, name, group, keywords, shortcut, applicable, execute|link|subActions})` and one dispatcher. Then
   generate the `?` modal from the registry, which also prevents Linear's 135-shortcut drift between modal and code.
2. **Distinguish `mod` from `ctrl` on macOS.** Legan treats Meta *or* Ctrl as `mod` everywhere. Linear's `ctrl+alt`
   bindings (`Ctrl Alt L` link URL, `Ctrl Alt T` apply template) use the real Control key on Mac.
3. **Make "go" actions not applicable on their own page.** That way `G I` on Inbox is a no-op, as in Linear.
4. **Reset the buffer on a target change** and **skip auto-repeat**. Both are cheap and avoid ghost chords.
5. **Treat Shift-requiring punctuation as modifier-less** (`?`, `#`, `/` …) so the shortcuts work on non-US layouts.
6. **Keep a `deprecatedShortcut` field with a 60-day toast** when Legan renames a key, such as `G W` → `G J`.
7. **Never put "Workbench" in a modal row, tooltip or toast.** The registry `name` is user copy.

---

## Appendix: method and safety

- The modal was read from `[role=dialog] main`, scrolling `dl > div` rows (`dt` = label, `dd span[data-variant]`
  = spoken label, `kbd` = keys). No clicks changed data, and the browser was closed with `Browser.close`.
- Bundles were the 247 chunks loaded on `/issues/assigned` plus 838 more referenced chunks fetched from
  `static.linear.app/client/assets/` (48 returned errors). Actions were found as `{id:…,name:…}` literals that contain
  `group|keyboardShortcut|execute|link|applicable`, using a brace matcher that understands template literals. Group
  variables were resolved through rolldown `import{x as y}` and `export{…}` maps.
- No tokens, cookies or user data were printed or saved. Counts can be off by a few because some shortcuts are
  computed at runtime (for example `Mod <n>`, status digits and `generalChatShortcut`).
