# Linear 2026 — Complete Component Catalog & Legan Coverage Matrix

Exhaustive inventory of every UI primitive, overlay, editor node, diff viewer, data visualization, navigation surface, domain component, empty state, and icon system shipped inside `linear.app`, extracted directly from all **1,440 public client bundles (1,439 JS chunks + 1 StyleX/CSS stylesheet, 41.55 MB)** on `static.linear.app/client/assets/` (December 2026).

> **Legan adaptation rule:** Linear 2026 is the source of truth. Legan changes only **(1) Legan logo**, **(2) Workbench → Work**, and **(3) Linear Blue → Legan Green (`#288164`)**.

---

## 1. Bundle Census Summary

| Dimension | Extracted Count | Notes |
| --- | --- | --- |
| Public client JS chunks | **1,439** | 3 startup tiers (`startup-boot`, `startup-entry`, `startup-root`) + lazy feature/grammar chunks |
| Compiled CSS bundles | **1** (`style-*.css`) | StyleX atomic layers (`@layer priority1..5`) + CSS custom properties + 188 `@keyframes` |
| Named feature / page / component chunks | **762** | Non-grammar, non-hash, non-shared modules |
| Named exported React components | **366+** | Plus core primitives inlined in `startup-root`, `startup-entry`, and `shared-*` |
| React Contexts | **29** | ActionRegistry, ActionMenu, Board (5 contexts), Dashboard, DetailsPane, Dnd, Formik, Keyboard, Tour, etc. |
| Empty state illustrations | **34** | Isometric monochrome SVG scenes across every workspace surface |
| Decorative icons (`decorativeIconKeywords`) | **317** | Used in project, view, team, and initiative icon pickers |
| File-type icons (`fileIconManifest`) | **3,874** | Language & extension icons for diffs, code viewers, and attachments |
| Component CSS variable namespaces | **30+** | `--editor-*` (59), `--diff-*` (46), `--dp-*` (15), `--mention-*` (14), `--table-*` (13), `--code-*` (11), `--agent-*` (10), `--btn-*` (8), `--comment-*` (8), `--fuzzy-*` (7), `--timeline-*` (7), `--logic-*` (6), `--speed-*` (5), `--row-*` (5), `--callout-*` (4), `--media-*` (4) |
| Underlying UI engines | **Zero Radix / Zero MUI** | Custom `@linear/ui` primitives + **Floating UI** (158 files) + **Motion / Framer Motion** (`layoutId` ×31) + **Sonner** (toasts) + **dnd-kit** (`distance: 4` / touch `delay: 200`) + **ProseMirror** + **Yjs** + **react-window** + **Tree-Sitter / Lowlight / Difftastic** + **GhosttyTerminal WASM** |

---

## 2. Complete Component Inventory by Domain (15 Layers)

### Layer 1 — Core Design System Primitives & Controls

Every interactive surface in Linear composes from a compact, strict primitive set defined in `startup-root` and `shared-*`:

| Component | Key Variants / Sub-parts / CSS Namespaces | Legan Status |
| --- | --- | --- |
| **Button** | Primary, Secondary, Ghost, Danger; sizes `sm` (24px), `md` (28px), `lg` (32–40px); `--btn-overlay-shadow`, `--btn-highlight-bg` | **Shipped** (`Button`) |
| **IconButton** | Circular / 8px-radius icon-only trigger; keeps hover state while `[aria-expanded=true]` | **Shipped** (`IconButton`) |
| **SplitButton** | Primary action + trailing chevron dropdown (`Build ▾`, `Create issue ▾`, `Squash & merge ▾`) | **Shipped** (`SplitButton`) |
| **ButtonGroup** | Joined controls with `--btn-group-divider-color` & `--btn-group-inner-highlight-bg` | **Shipped** (`ButtonGroup`) |
| **Input / TextField / TextArea** | Single-line, auto-growing textarea, inline borderless filter field | **Shipped** (`Input.css`, `Composer`) |
| **PrefixInput** | Fixed-prefix text input (`linear.app/` → `legan.app/`, search icon + clear button) | **Shipped** (`PrefixInput`) |
| **Select / Combobox** | Trigger button + searchable `Menu` popover, numbered 0–6 shortcuts, checkmarks | **Shipped** (`Select`, `Menu`) |
| **Checkbox** | 14px rounded square, SVG stroke-dashoffset draw-in check | **Shipped** (`Checkbox`) |
| **Toggle / Switch** | 28×16px & 22×14px pill switch with glide thumb, instant under keyboard | **Shipped** (`Toggle`) |
| **Slider / Effort Stepper** | 5-step discrete slider (Agent reasoning effort: Auto / Low / Medium / High / Max) & continuous media scrubber (`--media-player-thumb-start`) | **Gap** (P2) |
| **Tabs** | Pill tab bar (`Assigned · Created · Subscribed · Activity`, `Overview · Guide · Diff`) | **Shipped** (`Tabs`) |
| **SegmentedControl** | Two/three-way pill switch with sliding active thumb (`List \| Board`, `Day \| Month \| Quarter \| Half-year \| Year`, `Assignees \| Labels`) | **Shipped** (`SegmentedControl` + sliding thumb) |
| **Avatar / AvatarStack / WorkspaceAvatar** | Circular user avatar (16–24px), stacked overlap ring, rounded-square workspace tile | **Shipped** (`Avatar`, `AvatarStack`, `WorkspaceAvatar`) |
| **Badge / AppStatusBadge** | Neutral, accent, review, pending, error pills + notification dots + count chips | **Shipped** (`Badge`) |
| **Chip / LabelChip** | Colored-dot label pills, filter pills, removable token chips | **Shipped** (`Chip`, `LabelChip`) |
| **MentionChip** | Inline person/issue/project/doc mention with `--mention-wrap-overhang: 4px` and edge fade (`--mention-fade`, `--mention-chip-radius: .35em`) | **Shipped** (`MentionChip`) |
| **RelationChip** | `Sub-issue of`, `Blocks`, `Blocked by`, `Related`, `Duplicate` with `ProgressRing` pill | **Shipped** (`RelationChip`) |
| **ResourceLink** | Linked doc/PR/URL pill chip with icon and remove button | **Shipped** (`ResourceLink`) |
| **StatusIcon / PriorityIcon** | Workflow state glyphs (Backlog/Todo/In Progress/In Review/Done/Canceled) + Priority bars (0–4) | **Shipped** (`StatusIcon`, `PriorityIcon`) |
| **HealthBadge** | `On track`, `At risk`, `Off track`, `No updates` (dashed ring) | **Shipped** (`HealthBadge`) |
| **ProgressRing** | Pie/ring completion glyph + `0/3` fraction pill | **Shipped** (`ProgressRing`) |
| **Sparkline** | Mini project trajectory line in table status column | **Shipped** (`Sparkline`) |
| **AnimatedNumber** | `data-animated-number` rolling/interpolated numeric counter for counts & totals | **Gap** (P3) |
| **Kbd / ShortcutChord** | 20px min-width 3px-radius keycaps + `G then I` chord renderer | **Shipped** (`Kbd`, `CommandShortcut`, `EmptyChord`) |
| **Collapse / Disclosure** | CSS Grid `0fr → 1fr` height animation with delayed `overflow: visible` unclip | **Shipped** (`Collapse`) |
| **Skeleton / Shimmer** | Text/row/card loading placeholders + 2.4s `"Thinking…"` shimmer sweep + `useDelayedPending` (100ms delay / 500ms min hold) | **Shipped** (`Skeleton`, `SkeletonRow`, `SkeletonCard`, `useDelayedPending`) |
| **Banner / IncidentBanner / InlineIncidentBanner** | Full-width or compact footer notice bar (`N issues hidden by display options · Show options`) | **Shipped** (`Banner`) |
| **Callout** | Tinted 6px notice card (`--callout-tinted: 2%`, `--callout-border: 20%`) | **Shipped** (`Callout`) |
| **EmptyState** | Feature & compact empty scenes + **34** monochrome isometric SVG illustrations | **Shipped** (`EmptyState` + 8 core illustrations; 26 specialized illustrations cataloged below) |
| **ErrorBoundary / ErrorWithSwitcher / Error404** | Route-level recovery cards with workspace switcher | **Partial** (`NotFound`) |

### Layer 2 — Overlays, Floating Layers & Menus (26 dedicated chunks + Floating UI in 158 files)

| Component | Linear Chunks & Behavior | Legan Status |
| --- | --- | --- |
| **Popover** | Floating UI anchored layer (`4px` gap, edge-aligned, origin-aware scale, click-outside & Esc dismiss, detached exit ghost) | **Shipped** (`Popover`) |
| **PopoverPeek / HoverCard** | `PopoverPeek`, `WorkbenchHoverCardShouldBeLazyLoaded` — hover preview card for issues, PRs, users, and Work sessions | **Gap** (P1) |
| **Menu / ActionMenu** | Unified 12px-radius floating menu: 36px top search box + shortcut hint, 32px rows, hover-open submenus that flip left/right, `ActionMenuContext` | **Shipped** (`Menu`) |
| **ContextMenu** | Right-click cursor-anchored menu with cross-submenu instant search (`ContextualMenuActions`) | **Shipped** (`ContextMenu`) |
| **CommandMenu (`⌘K`)** | 720×450 centered palette, transparent click-catch backdrop (no dark scrim), breadcrumb chips, nested subpages, instant on keyboard | **Shipped** (`CommandMenu`) |
| **Dialog / Modal / ConfirmationDialog** | `ConfirmationDialog`, `PromptDialogs`, `PreferencesModal`, `DiaryModal`, `DocumentShareModal`, `ChangelogDialog`, `CustomerMergeDialog`, `ManageUserTeamsModal`, `DiagramModal` | **Shipped** (`Dialog`, `openDialog`) |
| **Drawer / Floating Panel** | `shared-AjXuYPjz` resizable overlay/docked drawer with `layoutId`, `skipInitialAnimation`, `disableExitAnimation`, `closeOnEscape`, `focusTrapActive` | **Partial** (`AgentPanel`, `Sidebar` peek) |
| **Toast / ToastPresenter (Sonner)** | `Toast`, `ToastPresenter`, `ConvertToIssueToast` — stacked bottom-right Sonner toasts with `swipe-out-*` gestures, Undo/View action button | **Shipped** (`toast`, `OverlayHost`) |
| **Tooltip** | 1s warmup delay, 0ms instant switch across sibling triggers while warm, shortcut keycap row | **Shipped** (`Tooltip`) |
| **ShortcutSheet (`?` / `Ctrl /`)** | Searchable 2-column keyboard shortcut directory (229 shortcuts in 15 groups) | **Shipped** (`ShortcutSheet`) |
| **DisplayPopover** | Layout segmented switch (`List \| Board`), grouping/ordering selects + direction toggle, switches, wrapping property chips, Reset | **Shipped** (`DisplayPopover`) |
| **SelectionBar** | Floating bottom pill bulk-action bar (`N selected`, quick-action buttons with shortcut hints) | **Shipped** (`SelectionBar`) |
| **DatePicker (Fuzzy)** | `DatePickerShouldBeLazyLoaded` — 305px popover, `--dp-*` (15 vars) + `--fuzzy-*` (7 vars), `Day \| Month \| Quarter \| Half-year \| Year` switch, natural-language parser (`next friday`, `Q2`), Monday-start grid with weekend shading | **Shipped** (`DatePicker`) |
| **ColorPicker / IconPicker / EmojiPicker** | Shared icon + emoji + 9-swatch color picker (Projects, Views, Teams, Labels) + `EmojiHelper` + `data-emoji-reaction` | **Gap** (P1 — inline swatches exist in Settings/Labels; standalone shared `IconColorPicker` & `EmojiPicker` not yet extracted as DS primitives) |
| **FeatureFlagPopover** | Internal/dev flag toggle popover | N/A (internal) |

### Layer 3 — ProseMirror Rich Text Editor, Code & Multi-Media Diff Engine (47 chunks)

| Component | Linear Chunks & Details | Legan Status |
| --- | --- | --- |
| **EditorComponent / ReadonlyEditorComponent / CollaborativeEditor** | ProseMirror + Yjs real-time collaboration with fading remote carets (`editor-collab-cursor-fade-out`); 59 `--editor-*` vars | **Partial** (Legan has custom block `Editor.jsx` in Documents) |
| **Fast* Editors** | `FastIssueCreateEditor`, `FastProjectEditor`, `FastUpdateEditor`, `FastTriageAcceptEditor`, `FastCustomerEditor`, `FastCommentCreateRenderer`, `AiPromptRulesEditor` | **Partial** (`Composer` + New Issue dialog) |
| **FormattingToolbar** | Selection floating toolbar (`--editor-toolbar-reveal-delay: .1s`, `--editor-toolbar-fade-duration: 40ms` / `0s` warm) | **Gap** (P1) |
| **SlashMenu (`useEditorPopover`)** | `/` command menu with markdown block shortcuts (`blockquote`, `callout`, `collapsible_section`, code, table, heading, divider, embed) | **Partial** (exists inside `pages/workspace/documents/Editor.jsx`, not yet a DS primitive) |
| **ProseMirror Marks & Blocks** | Marks: `code`, `link`, `placeholder`, `strike`, `strong`, `underline`; Blocks: `blockquote`, `callout`, `collapsible_section`, tables (`--table-*` 13 vars with scroll-fade mask + 28px overhang gutter), code blocks, mentions, embeds | **Partial** (`CodeBlock`, `InlineCode`, `Callout`, `MentionChip`, `Collapse`) |
| **CodeBlock & Syntax Highlighters** | `CodeBlockLowlight`, `DiffLowlightSyntaxHighlighter`, `DiffTreeSitterSyntaxHighlighter`, `DiffPatchSyntaxHighlighter`, `DiffInjectionResolver`, `GuessLang.worker`, 30+ language grammar packs; `--code-block-line-height: 1.4em`, `padding: 12px 16px` | **Shipped** (`CodeBlock`, `InlineCode` — syntax highlighting is P2) |
| **CodeFileViewer** | `CodeFileViewer`, `CodeFileViewerPanel`, `CodeFileDisplayOptions`, `CodeSearch.worker` | **Gap** (P2) |
| **Diff Engine & Multi-Media Diff Bodies** | `CodeReviewDiff`, `EditableDiffView`, `DiffContent`, `DiffComputer`, `DiffParser.worker`, `Difftastic.worker`, `DiffTreeInspector`, `DiffChatSidebar`, `FileDiffBody`, `ImageDiffBody`, `VideoDiffBody`, `AudioDiffBody`, `PdfDiffBody`, `FontDiffBody`, `CodeReviewMarkdownPreview`, `CodeReviewDependencyPreview`, `CodeReviewTestPreview`; 46 `--diff-*` vars | **Partial** (`DiffView` shipped for code hunks; media diff bodies & side-by-side split diff are P2) |
| **Attachment / Media Uploader** | `ImageUploadProcessor`, `GifResize.worker`, `LinkFromURLDialog`, `--media-player-*` scrubber | **Partial** (`FilePreview` in Issue page) |
| **DiagramModal (Mermaid)** | `DiagramModalShouldBeLazyLoaded` — zoomable diagram lightbox | **Gap** (P3) |

### Layer 4 — Issues, Triage, Boards, Virtual Lists & Cycles (97 chunks)

| Component Group | Linear Chunks & Contexts | Legan Status |
| --- | --- | --- |
| **Issue Lists & Split Views** | `IssueList`, `MyIssuesPage`, `ActiveIssuesPage`, `BacklogIssuesPage`, `AllIssuesPage`, `IssuesSplitViewPage`, `IssueViewSplitView`, `SplitIssueView`, `AdHocIssuesPage`, `CustomIssueViewPage` | **Shipped** (`pages/issues-list/`, `List.css`, `GroupHead`) |
| **Kanban Board** | 5 dedicated contexts (`BoardProviderContext`, `BoardLayoutContext`, `BoardControlsContext`, `BoardMeasurementsContext`, `BoardNavigationContext`), `BoardHiddenRail`, dnd-kit drag (`distance: 4px`) | **Shipped** (`Board`, `BoardColumn`, `BoardCard`, `BoardHiddenRail`) |
| **Issue Detail & Inspector** | `IssuePage`, `IssueDetailsPaneSidebar`, `IssueCommentsAndHistory`, `IssueCustomerRequestSidebar`, `IssueBuildIconButton`, `IssueBuildPromptDialog`, `NewIssue`, `LocalDraftIssueCreate`, `FastIssueDraftCreateState` | **Shipped** (`pages/issue/`, `PropertyList`, `ActivityTimeline`, `RelationChip`, `SplitButton`) |
| **Triage & Autopilot** | `TriagePage`, `TriageEmptyPage`, `TriageRailPreview`, `TriageAutopilotInvestigationDialog`, `TriageSuggestionAutomationRules`, `TriageResponsibilitySettings`, `TeamTriageMemoriesSettingsPage` | **Gap** (P2) |
| **Cycles & Estimates & SLA** | `CyclesPage`, `CyclePage`, `CycleRailPreview`, `CycleEmptyIcon`, `TeamCycleSettingsPage`, `TeamEstimateSettingsPage`, `WorkspaceSLASettingsPage` | **Gap** (P2) |
| **Video-to-Issue** | `VideoIssueSession`, `VideoToIssueShouldBeLazyLoaded` | **Gap** (P3) |

### Layer 5 — Projects, Initiatives, Roadmaps & Timeline (78 chunks)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Projects & Initiatives Lists** | `AllProjectsPage`, `ProjectList`, `ProjectsPageContent`, `InitiativesPage`, `InitiativeProjectsContent`, `DrilledProjects`, `ProjectArchivePage` | **Shipped** (`pages/workspace/Projects.jsx`, `Initiatives.jsx`, `DataTable`) |
| **Project & Initiative Detail** | `ProjectPage`, `ProjectOverviewPage`, `ProjectDetails`, `InitiativePageChrome`, `InitiativeOverviewPage`, `InitiativeDetailsPane`, `LastUpdateOnOverview`, `ProjectMeetingsPage`, `ProjectCustomerNeedsPage` | **Shipped** (`pages/workspace/Detail.jsx`, `PropertyList`, BurnUp chart, Milestones) |
| **Project & Initiative Updates** | `ProjectUpdatePage`, `ProjectUpdateDraftPage`, `InitiativeUpdatePage`, `InitiativeUpdateCard`, `UpdatePage`, `UpdateLayout`, `UpdatesList`, `UpdatesFloatingPanel`, `SplitUpdateView`, `SummaryUpdatePage`, `UpdateCommentsList` | **Shipped** (`pages/workspace/Updates.jsx`) |
| **Timeline / Roadmap / Gantt** | `TimelinePage`, `--timeline-*` (7 vars: row height, bar height, bar tooltip offset, chronology cycle bar tint) | **Shipped** (`Timeline`, `TimelineRow`, `TimelineBar`, `MilestoneMarker` DS primitives; full page route P2) |
| **Project Autopilot & Insights** | `ProjectAutopilotPage`, `ProjectAutopilotCapabilityPage`, `ProjectInsightsPanel`, `InitiativeInsightsPanel` | **Partial** (Insights popover exists; full chart panel P2) |

### Layer 6 — Agent, Work (Workbench) & AI Components (61 chunks)

| Component Group | Linear Chunks (Workbench → **Work** in Legan) | Legan Status |
| --- | --- | --- |
| **Work Workspace & Focus** | `WorkbenchPage`, `WorkbenchFocusPage`, `WorkbenchArchivePage`, `AgentsSplitPage`, `AgentPage`, `AgentSessionPage`, `WorkbenchRailPreview`, `WorkbenchHoverCard` | **Shipped** (`pages/assist/Workbench.jsx`, `WorkSessionItem`, `Composer`) |
| **Agent Drawer & Toolbar** | `AgentSessionPanel`, `AgentSessionPanelInput`, `AgentToolbarShouldBeLazyLoaded`, `CreateModalAgentPanel`, `EntityAgentSidebar`, `EntityAgentPaneContent` | **Shipped** (`pages/assist/AgentPanel.jsx`) |
| **Streaming Chat, Steps & Artifacts** | `AiConversation`, `AgentConversationItems`, `AgentSessionChat`, `AgentSessionActivities`, `AiPromptProgressStepsVisualization`, `LinearAgentMessages`, `LinearAgentPlaceholderComment`, `AiConversationDebugDialog` | **Shipped** (`pages/assist/chat.jsx`, `RunStep`, `ApprovalCard`, `DiffView`, shimmer) |
| **Coding Sandbox & Terminal** | `AgentsSandboxTerminal`, `AgentsChannelTerminal`, `SandboxTerminal`, `SandboxTerminalSession`, `GhosttyTerminal.worker` (WASM terminal!), `CodingEnvironmentSettingsPage`, `LocalCodingWorkerSettingsPage`, `LocalCodingWorkerDetailPage` | **Gap** (P2 — Terminal viewer component) |
| **Agent Skills, Memories & Personalization** | `CreateSkillSettingsPage`, `EditSkillSettingsPage`, `TeamAgentSkillsSettingsPage`, `TeamAgentConnectorsSettingsPage`, `ScratchpadMemoriesPage`, `AccountAgentsSettingsPage`, `WorkspaceAutoBuildSettingsPage` | **Partial** (`pages/assist/Agent.jsx`, `pages/settings/agents.jsx`) |

### Layer 7 — Reviews, Code Diffs & Pull Requests (38 chunks)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Reviews Queue & Detail** | `ReviewsPage`, `PullRequestPage`, `PullRequestHeader`, `PullRequestDisplayOptions`, `PullRequestNotFound`, `PullRequestRedirectErrorBoundary`, `ReviewsRailPreview`, `LoopReviewOverview` | **Shipped** (`pages/reviews/Queue.jsx`, `screens.jsx`) |
| **AI Review Guide & Chapters** | `PullRequestGuideWidget`, `PullRequestStackGuidePage`, `PullRequestProductReviewFindings`, `PullRequestSuggestionView`, `data-guide-widget` | **Partial** (Guide tab in Work code split view; full PR Guide widget is P1) |
| **Checks, Merge & Risk Rules** | `PullRequestCheckActions`, `PullRequestCheckLogsDialog`, `PullRequestCheckMarkdown`, `PullRequestComment`, `CodeReviewAccessActions`, `ReviewAutoApprovalSettingsPage`, `ReviewAutoMergeSettingsPage`, `ReviewRiskAssessmentSettingsPage`, `ReviewCategoryInsightsPage` | **Gap** (P2) |

### Layer 8 — Inbox, Notifications, Feed & Pulse (32 chunks)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Inbox & Split Detail** | `Inbox`, `InboxList`, `InboxRailPreview`, `IssueInboxView`, `ProjectOverviewInboxView`, `ProjectUpdatesInboxView`, `InitiativeOverviewInboxView`, `DocumentInboxView`, `DiffInboxView`, `PullRequestInboxView`, `AutomationInboxView`, `CustomerInboxView`, `PostInboxView`, `WelcomeMessageInboxView`, `WorkspaceAnnouncementInboxView`, `UsageAlertInboxView`, `OAuthClientApprovalInboxView`, `CodeReviewAccessRequestInboxView` | **Shipped** (`pages/assist/Inbox.jsx`) |
| **Comments & Inline Threads** | `Comment`, `CommentBody`, `ThreadedComments`, `InlineCommentThread`, `ActiveInlineCommentsPanel`, `ResolvedCommentsPaneContent`, `ResolvedCommentsDetailsPaneContainer`, `ActivityHistoryItemComponent`, `ActivitySidebarSection` | **Shipped** (`ActivityTimeline`, `ActivityItem`, reply threads in `IssuePage`) |
| **Feed & Pulse** | `FeedPage`, `FeedViewPage`, `FeedFacetPage`, `FeedItemTeamUpdate`, `ActivityPage` | **Gap** (P2) |

### Layer 9 — Views, Universal Custom Filters, Search & Display (41 chunks)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Universal Custom Filter Panel** | `UniversalCustomFilterPanelShouldBeLazyLoaded` + 15 typed filter block bundles (`Issue`, `Project`, `Initiative`, `Document`, `PullRequest`, `Customer`, `Notification`, `SearchResult`, `FeedItem`, `FeatureFlag`, `Member`, `Team`, `WorkflowDefinition`, `GroupedIssue`, `GroupedPullRequest`) + `--logic-*` (6 vars) | **Shipped** (`FilterBar` with flip pills & `is`/`is not` operators) |
| **Custom Views** | `CustomViewsPage`, `CustomViewsTeamPage`, `CustomViewPage`, `NewCustomViewPage`, `CustomViewEditPage`, `QuickView` | **Shipped** (`pages/org/Views.jsx`) |
| **Search** | `SearchPage`, `SearchScore.worker`, `CodeSearch.worker` | **Shipped** (`pages/assist/Search.jsx`) |

### Layer 10 — Automations (Loops), Workflows & Templates (22 chunks)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Automations & Loops** | `AutomationsPage`, `AutomationsList`, `AutomationPage`, `AutomationRunsPage`, `AutomationNewDialog`, `AutomationHistoryDialog`, `AutomationTriggerBindings`, `LoopsManagementPage`, `LoopTemplateLibrary`, `LoopTemplates`, `LoopDraftAgentSidebar`, `ComposeLoopWithAgentButton`, `LoopNameSuggestion`, `LoopCompilationDebugPanel`, `LoopLimitsPage` | **Shipped** (`pages/org/Automations.jsx`) |
| **MCP Connectors & Webhooks** | `McpConnectorDirectoryDialog`, `WorkspaceMcpSettingsPage`, `WebhookPage`, `WebhookEditPage` | **Gap** (P2) |
| **Templates** | `EditTemplatePage` (Document / Issue / Project / Recurring Issue templates), `TeamTemplateSettingsPage`, `WorkspaceIssueTemplateSettingsPage`, `WorkspaceProjectTemplateSettingsPage`, `WorkspaceDocumentTemplateSettingsPage` | **Shipped** (`pages/settings/templates.jsx`) |

### Layer 11 — Customer Requests, Asks, Insights, Analytics & Releases (34 chunks)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Insights & Charts** | `InsightsPanel`, `InsightsFullscreen`, `MetricTimeSeriesGraph`, `ProgressChart`, `ProgressMiniChart`, `VelocityChart`, `UsageAnalyticsPage`, `UsageAnalyticsDistributionChart`, `PersonalUsageDailyChart`, `WorkbenchPullRequestChart`, `LinearReviewPerformanceChart`, `ScatterPlot.worker`, `DashboardsPage`, `DashboardPage`, `DashboardWidgetPage`, `InsightEmbedEditor` | **Partial** (`Sparkline`, `ProgressRing`, BurnUp SVG in Project Detail; full `MetricTimeSeriesGraph` & `Dashboard` are P2) |
| **Customer Requests & Signals** | `CustomersPage`, `CustomerPage`, `CustomerRequestSidebar`, `CustomerMergeDialog`, `SignalsPage`, `SignalPage`, `CustomerSignalSourcesSection` | **Gap** (P3) |
| **Asks (Intake Forms)** | `AsksSettingsPage`, `AsksWebSettingsPage`, `AsksWebSettingsWizardPage`, `AsksSlackSettingsPage`, `AsksEmailIntakeSettingsPage` | **Gap** (P3) |
| **Releases & Pipelines** | `ReleasePipelinesPage`, `ReleasePipelineSettingsPage`, `PipelineReleasesPage`, `PipelineReleaseNotesPage`, `ReleasePage`, `RolloutStageUpdateModal`, `ArchivedReleasesPage`, `DeletedReleasesPage` | **Gap** (P3) |

### Layer 12 — Documents & Knowledge (62 chunks)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Documents Hub & Detail** | `DocumentsPage`, `DocumentPage`, `DocumentView`, `DocumentContentHistory`, `DocumentShareModal`, `DocumentShareContent`, `DocumentPrintRenderer`, `DocumentPrintDataSource`, `DraftsPage`, `ArchivePage`, `DiaryPage` | **Shipped** (`pages/workspace/documents/`, `DocumentCard`, `DocumentCardGrid`) |

### Layer 13 — Navigation, Shell, Rail Previews & Desktop Extras (12 chunks + Rail Previews)

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **App Frame** | `MainAppLayout`, `NavigationRailLayout`, `AuthGuardLayout`, `LoadApplicationLayout`, `DesktopNavigator`, `Footer` | **Shipped** (`Shell.tsx`, `Rail`, `Sidebar`, `Panel`, `Crumbs`) |
| **Rail Hover Previews** | `SidebarRailPreview`, `InboxRailPreview`, `FavoritesRailPreview`, `CycleRailPreview`, `MyIssuesRailPreview`, `ReviewsRailPreview`, `TeamIssuesRailPreview`, `TriageRailPreview`, `WorkbenchRailPreview` | **Gap** (P1 — floating hover peek when hovering icons on the 48px rail!) |
| **Workspace & Team Homes** | `WorkspaceHomePage`, `TeamHomePage`, `TeamHomeBanner`, `TeamPagesLayout` | **Shipped** (`pages/workspace/Home.jsx`, `pages/org/Teams.jsx`) |
| **Internal / Easter-egg Panels** | `DeveloperToolbar`, `SimulatorPanel`, `SoundscapePanel`, `SoundscapeEngine`, `Arcade`, `HelpCenter`, `MemoryMonitor` | Informational only |

### Layer 14 — Settings, Admin, Security, Billing & Auth

| Component Group | Linear Chunks | Legan Status |
| --- | --- | --- |
| **Settings Shell & Pages** | `MainSettingsLayout`, `TeamSettingsLayout`, `IntegrationsSettingsLayout`, `AccountProfileSettingsPage`, `AccountPreferencesSettingsPage`, `AccountSecuritySettingsPage`, `AccountConnectionsSettingsPage`, `AccountShortcutsSettingsPage`, `GeneralWorkspaceSettingsPage`, `WorkspaceMembersPage`, `WorkspaceTeamsSettingsPages`, `WorkspacePermissionsSettingsPage`, `WorkspaceSecuritySettingsPage`, `WorkspaceAuthenticationSettingsPage`, `AuditLogSettingsPage`, `BillingPage`, `BillingInvoicesPage`, `SpendLimitsPage`, `Plans`, `ImportExportSettingsPage`, `IssueLabelsPage`, `ProjectLabelsPage`, `InitiativeLabelsPage`, `EmojiSettingsPage`, `PublicLinksSettingsPage`, `WelcomeMessageSettingsPage`, `WorkspaceAnnouncementSettingsPage` | **Shipped** (`pages/settings/`, `SettingsSection`, `SettingsCard`, `SettingsRow`) |
| **Auth & Onboarding** | `LoginView`, `AddAccountView`, `InviteAccept`, `InviteLinkAccept`, `JoinOrganization`, `Logout`, `Onboarding`, `MigrationAssistantPage`, OAuth callbacks (Google, GitHub, GitLab, Slack, Sentry, Figma, Intercom, Zendesk, Front, Jira, Discord, Gong, Salesforce, LaunchDarkly, PagerDuty, X, Anthropic) | **Shipped** (`src/auth/Auth.tsx`) |

### Layer 15 — All 34 Empty State Illustrations & Icon Libraries

Linear ships **34 distinct empty-state illustration chunks**:
`AutomationsEmptyStateIcon`, `ChartEmptyStateIllustration`, `CustomerPageEmptyIcon`, `CustomersPageEmptyIcon`, `CycleEmptyIcon`, `DashboardEmptyStateIcon`, `DraftsEmptyStateIcon`, `EmptyAllIssues`, `EmptyCustomViewsImage`, `EmptyInboxIcon`, `EmptyMilestoneImage`, `Error404MessageContentHeader`, `FeedEmptyStateIcon`, `FilteredEmptyIcon`, `GithubConnectionEmptyState`, `InitiativesEmptyStateIcon`, `InlineCommentsEmptyIcon`, `IssuesEmptyStateIcon`, `MyIssuesEmptyPage`, `NewReleaseDetectedEmptyStateImage`, `NoReleaseEmptyStateImage`, `PipelineChangelogNoReleasesImage`, `PipelineEmptyStateImage`, `ProjectIssuesEmptyPage`, `ProjectsPageEmptyIcon`, `TriageEmptyPage`, `UpdatesEmptyIcon`.

Legan currently ships **8 isometric illustrations** in `EmptyIllustrations.jsx` (`issues`, `initiatives`, `views`, `reviews`, `inbox`, `work`, `projects`, `documents`).

---

## 3. Legan Coverage Summary & Prioritized Expansion Roadmap

- **Core Design System Primitives (Layer 1):** **27 / 30 shipped (90%)** — Legan already covers nearly every daily primitive Linear ships.
- **Overlays & Menus (Layer 2):** **12 / 14 shipped (86%)** — Missing only `HoverCard / PopoverPeek` and a standalone shared `IconColorPicker / EmojiPicker`.
- **High-impact next primitives to add (P1 → P2):**
  1. **P1 — `HoverCard` / `RailPreview`:** Hover preview popover for rail icons, issue mentions, user avatars, and Work sessions (`300ms` open delay, `100ms` close bridge).
  2. **P1 — `IconColorPicker` & `EmojiPicker`:** Shared popover for Projects, Views, Teams, Labels, and comment reactions (`Icons | Emojis` tabs + 9 color swatches + search).
  3. **P1 — `FormattingToolbar` & `SlashMenu` (DS extraction):** Promote the floating selection toolbar (`--editor-toolbar-reveal-delay: 100ms`, `40ms` fade) and `/` command menu from `pages/workspace/documents/` into `src/design-system/`.
  4. **P1 — `ReviewGuide`:** Linear's `PullRequestGuideWidget` chapter navigator (`01 / 02`, per-chapter Reviewed checkbox, paired with `DiffView`).
  5. **P2 — `EffortSlider` / `MediaScrubber`:** 5-step discrete reasoning-effort slider for Work's Model menu.
  6. **P2 — `MetricChart` / `VelocityChart`:** Full time-series SVG chart primitive for Insights & Dashboards.
  7. **P2 — `TerminalView`:** Read-only/streaming ANSI log & sandbox output panel for Work Code sessions.
  8. **P2 — `AnimatedNumber`:** Smooth tabular-nums counter transition for filter counts and group headers.
