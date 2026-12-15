# Linear client domain schema and enums (December 2026)

Captured on 2026-12-15 from a signed-in, read-only headless Chromium session on `linear.app`. The browser
inspection read IndexedDB metadata only: database, store and index names plus row counts, never row contents. The
static read covered all 1,085 client chunks. For shortcuts and the action registry see
[LINEAR-KEYBOARD-AND-ACTIONS.md](LINEAR-KEYBOARD-AND-ACTIONS.md). For the sync engine, transport and boot sequence see
[LINEAR-ARCHITECTURE-BLUEPRINT.md](LINEAR-ARCHITECTURE-BLUEPRINT.md) §3–§5.

## At a glance

| Measure | Count |
|---|---|
| Client models (`@ClientModel` decorator `W('Name')`) | **171** |
| Decorated properties across those models | **4,184** (1,496 scalar, 668 references, 427 collections, 78 lazy sub-models, ~950 computed) |
| IndexedDB databases on `linear.app` | **4** |
| Object stores in the workspace database | **295** = 171 model stores + 122 `_partial` twins + `_meta` (172 rows) + `_transactions` |
| Secondary indexes in that database | **600** (up to 25 per store) |
| Hashed stores matched to a model by index fingerprint | 109 of 171 with high confidence |
| Distinct TypeScript enums compiled into the bundles | **376** (357 outside vendor code) |
| Filter comparators (wire format) | **28** |
| UI filter keys with compare options | **69** |

Main conclusions:

- **The schema lives in the client.** Each model class is decorated and registered in `ModelRegistry`. The IndexedDB
  store name is `md5(modelName + propertyHash)`, so any schema change creates a new store and the client re-syncs.
- **Workflow state *type* is fixed. State names are not.** Teams rename states freely, but every state maps to one of
  `triage · backlog · unstarted · started · completed · canceled` (plus an internal `duplicate`). Filters, grouping and
  analytics all key off the type.
- **Linear's agent graph has four layers.** A `AgentWorkbenchItem` (row) points to an `AiConversation` (chat), which has
  `AiConversationTurn` children (turns) and may spawn `AgentSession`s (runs) made of `AgentActivity` (steps). In Legan
  this whole graph is **Work**.
- **Automations are agent Loops.** `WorkflowDefinition` holds a typed trigger and an optional set of deterministic
  `updateIssue` activities. Each firing produces a `LoopExecution` with its own `AiConversation`.

---

## 1. Entity graph

Legend: `→` many-to-one reference (inverse name in parentheses) · `⇇` one-to-many back-reference · `⇄` many-to-many ·
`⇢` lazy-loaded sub-model.

```
Organization (Workspace)
├─ Team ─┬─ WorkflowState (type) ──────────────┐
│        ├─ Cycle                              │
│        ├─ IssueLabel (parent → group)        │
│        ├─ Template / TeamKey / TeamMembership│
│        └─ WorkflowDefinition (Automation)    │
│                                              ▼
├─ Initiative ⇄ Project (via InitiativeToProject)      Issue ── state → WorkflowState
│   └─ InitiativeUpdate · InitiativeRelation          ├─ team → Team · project → Project · projectMilestone → ProjectMilestone
├─ Project ─ status → ProjectStatus (type)            ├─ cycle → Cycle · parent → Issue (children)
│   ├─ ProjectMilestone · ProjectUpdate              ├─ assignee/creator/delegate → User · subscribers ⇄ User
│   └─ ProjectRelation · ProjectLabel ⇄               ├─ labels ⇄ IssueLabel
├─ Document (project | initiative | team | issue | cycle | release, parentDocument → Document)
├─ Customer ─ CustomerNeed → Issue | Project          ├─ relations ⇇ IssueRelation (blocks|duplicate|related|similar)
├─ ReleasePipeline ─ ReleaseStage ─ Release ⇄ Issue   ├─ comments ⇇ Comment (threads via parent)
├─ CustomView ─ ViewPreferences                      ├─ attachments ⇇ Attachment · history ⇇ IssueHistory
├─ Notification (user → User; one optional pointer per entity type)
├─ PullRequest (Review) ─ PullRequestComment / Revision / File / CheckRun / PendingReview / UserState
│     └─ linkedIssues ⇄ Issue · stackedOn → PullRequest · deployments ⇇ Deployment
└─ User ─ AgentWorkbenchItem (Work item; folders via parent)
           ├─ aiConversation → AiConversation (Chat) ─ turns ⇇ AiConversationTurn (Turn)
           │                     ├─ subAgents ⇇ AiConversation · runEntityReferences (source|output)
           │                     └─ issue | project | document | pullRequest | diff | comment (scope)
           └─ agentSession → AgentSession (Run) ─ agentActivities ⇇ AgentActivity (Run step)
                                 ├─ codingEnvironment → CodingEnvironment · CodingAgentSandbox · Diff
                                 └─ agentSessionToPullRequests ⇇ … → PullRequest
WorkflowDefinition (Automation) ─ LoopExecution (Run) ─ aiConversation ⇢ AiConversation
```

### 1.1 Key models: fields that matter

| Model | Props | Key fields (scalars, then references) |
|---|---|---|
| **Issue** | 167 | `number, title, priority(0–4), estimate, sortOrder, prioritySortOrder, subIssueSortOrder, dueDate, startedAt, startedTriageAt, triagedAt, completedAt, canceledAt, autoClosedAt, autoArchivedAt, snoozedUntilAt, addedToCycleAt, sla{Started,Breaches,HighRisk,MediumRisk}At, slaType, timeInStatus, trashed, labelValues, reactionData, traits(bitset)` · `team, state, project, projectMilestone, cycle, parent, assignee, creator, delegate, snoozedBy, lastAppliedTemplate, sourceComment` · collections: `children, comments, attachments, history, relations, inverseRelations, linkedPullRequests, agentSessions, aiConversations, loopExecutions, needs, subscribers, labels` |
| **WorkflowState** | 18 | `name, description, color, position, type` · `team, inheritedFrom(Root)` (sub-teams inherit states) |
| **Team** | 205 | `key, name, icon, color, cyclesEnabled, cycleStartDay, cycleDuration, cycleCooldownTime, upcomingCycleCount, timezone, triageEnabled, requirePriorityToLeaveTriage, triageAutopilotEnabled, issueEstimationType, inheritWorkflowStatuses, retiredAt` · `defaultIssueState, triageIssueState, autoCloseState, parent` |
| **Project** | 145 | `name, slugId, customIdentifier, icon, color, priority, health, healthUpdatedAt, startDate(+Resolution), targetDate(+Resolution), startedAt, completedAt, canceledAt, currentProgress, progressHistory, scopeHistory, updateReminderFrequency` · `status→ProjectStatus, lead, leadTeam, creator, convertedFromIssue` · `teams ⇄, members ⇄, labels ⇄, projectMilestones, projectUpdates, initiativeToProjects, relations` |
| **ProjectStatus** | 14 | `name, color, position, type, indefinite` (scoped to the workspace or a team) |
| **Initiative** | 88 | `name, slugId, status, health, healthUpdatedAt, priority, targetDate, owner, leadTeam` · `childRelations/parentRelations (sub-initiatives), initiativeToProjects, initiativeUpdates, labels ⇄` |
| **IssueRelation** | 5 | `type, metadata, issue, relatedIssue, createdBy` |
| **Cycle** | 51 | `number, name, startsAt, endsAt, completedAt, currentProgress, issueCountHistory, scopeHistory, uncompletedIssuesUponClose ⇄` |
| **CustomView** | 57 | `name, icon, color, shared, filterData, projectFilterData, initiativeFilterData, feedItemFilterData, filterTimezone` · `owner, team, project, initiative, facet` |
| **ViewPreferences** | 35 | `type(user/organization), viewType, preferences(JSON), insights` · pointer to the team/project/initiative/label/customView/user it belongs to |
| **Notification** | 40 | `type, readAt, snoozedUntilAt, unsnoozedAt, reactionEmoji, subscriptionType, metadata` · one optional pointer per entity type (issue, comment, project, document, pullRequest, agentSession, workflowDefinition…) |
| **PullRequest** | 260 | `number, title, status, mergeStatus, sourceBranch, targetBranch, headSha, diffStats, checksState, requiredChecksState, hasConflicts, isBehind, autoMergeEnabled, openedAt, readyForReviewAt, firstHuman{Reviewed,Approved}At, firstAgent{Reviewed,Approved}At, mergedAt, closedAt, nativeStack*` · `reviewerUsers ⇄, linkedIssues ⇄, stackedOnPullRequest, revertedPullRequest` |
| **AgentWorkbenchItem** | 40 | `name, isFolder, sortOrder, attentionState, needsInputKind, workingAt, idleAt, readAt, activityAt, doneAt, dismissedAt, snoozedUntilAt, pinnedAt, recap, pendingSentMessages` · `user, parent, aiConversation, agentSession` |
| **AiConversation** | 94 | `slugId, status, summary, initialSource, context, promptPresetKey, dryRun, handoff, parts, pendingMessages, userState, unreadMark, traits(bitset)` · `user, participants ⇄, parent(subAgents), issue, project, document, pullRequest, diff, comment, workflowDefinition, sourceAgentSession` |
| **AiConversationTurn** | 9 | `position, role, status, parts, authorDisplayName` · `conversation, responseToTurn, user` |
| **AgentSession** | 83 | `slugId, status, startedAt, endedAt, lastAgentReplyAt, dismissedAt, summary, plan, artifacts, availableSkills, workspaceDiff, modelSelection, localRunnerInfo, externalUrls` · `appUser, creator, issue, comment, parent/children, codingEnvironment, sourceAiConversation` |
| **AgentActivity** | 20 | `content{type…}, signal, signalMetadata, ephemeral, queued, steer, retry, executionSkippedReason, sentAt` · `agentSession, user, sourceComment` |
| **WorkflowDefinition** | 51 | `name, groupName, type, trigger, triggerType, activationMode, conditions, activities, schedule, triggerConfig, intelligence, enabled, applyToSubTeams, postResultsToEntity, editAccess, policies, stats, lastExecutedAt, lastPublishedAt` · `team, owner, creator, subscribers ⇄, drafts` |
| **LoopExecution** | 13 | `outcome, dryRun` · `workflowDefinition, aiConversation, triggeredBy` and a pointer to the entity that fired it (issue, project, initiative, customer, document, team, cycle, release) |

### 1.2 Property decorator vocabulary (how a property is declared)

| Decorator (minified) | Meaning | Uses |
|---|---|---|
| `V(opts)` | Scalar property. Options: `serializer`, `default`, `indexed`, `persistence: none \| createOnly \| updateOnly` | 1,496 |
| `U(()=>M,'inverse',opts)` / `Lw(...)` | Many-to-one reference with an inverse collection, `onDelete`/`onArchive` (`SET NULL`, `CASCADE`, `NO ACTION`) | 211 / 157 |
| `zw` / `Rw` | Reference without an inverse | 133 / 129 |
| `H(()=>M,{index:'fooId',order})` | One-to-many back-reference collection, with `skipHydrationTraitBit` | 320 |
| `Uw` / `Hw` | Many-to-many reference array (`labelIds[]`, `subscriberIds[]`) | 18 / 18 |
| `Iw` | Ephemeral or local collection (drafts, local notifications) | 71 |
| `Vw` | Lazily hydrated sub-model (`documentContent`, `featureFlag`) | 78 |
| `B` / `z` / `$` | MobX computed / action / observable | 948 / 157 / 366 |

`traits` is a bitset that lets the client skip hydrating empty collections. Issue has 22 bits (`hasChildren`,
`hasAttachments`, `hasRelations`, `hasPullRequests`, `hasAgentSessions`, `hasBuilds`, `hasFeatureFlag` …). Project has
10, AiConversation 8 and PullRequest 8.

Property kinds (enum): `property, ephemeralProperty, reference, referencedModel, referenceCollection, backReference,
referenceArray, streamableProperty`.
Load strategies (enum): `instant 1, placeholder 2, lazy 3, partial 4, explicitlyRequested 5, local 6`.

---

## 2. IndexedDB inventory (`https://linear.app`)

| Database | Version | Stores | Purpose |
|---|---|---|---|
| `linear_databases` | 2 | `databases` (key `name`), `userVersion` (key `userId`) | Directory of per-workspace databases |
| `linear_<hash>` | 1 | 295 (see below) | The local-first object graph |
| `linear-review-cache` | 2 | `access` (index `by-lastAccess`), `blob`, `computedDiff`, `gitDiff`, `meta` | Content-addressed diff cache for Reviews, with LRU eviction |
| `sentry-offline` | 1 | `queue` | Offline error reports |

**Workspace database layout**

- One store per model, named `md5(modelName + propertyHash)`, where `propertyHash = md5("<model>_43_<schemaVersion>" +
  ["_partial"] + per-property index flags)`. Key path `id`. 171 stores.
- A `<store>_partial` twin for every model with partial (scoped) indexes, holding which index values are already
  synced locally. 122 stores.
- `_meta` (no key path, 172 rows): per-model metadata such as the schema hash (`modelSchemaHash`) and `version`, plus a
  database-level row.
- `_transactions` (key `id`): the offline mutation queue. It was empty in this capture.

**Sample of store indexes (from the live database)**

| Model | Indexes (`[]` = multiEntry) |
|---|---|
| Issue (+partial) | `assigneeId, creatorId, cycleId, delegateId, externalUserCreatorId, issueImportId, labelIds[], lastAppliedTemplateId, number, parentId, previousIdentifiers[], projectId, projectMilestoneId, recurringIssueTemplateId, referenceCommentId, sourceCommentId, sourcePullRequestCommentId, stateId, subscriberIds[], teamId` |
| WorkflowState | `inheritedFromId, inheritedFromRootId, teamId` |
| Team | `autoCloseStateId, defaultIssueStateId, defaultProjectTemplateId, defaultTemplateForMembersId, defaultTemplateForNonMembersId, parentId, restrictedById, triageIssueStateId` |
| Document (+partial) | `cycleId, editUserIds[], initiativeId, issueId, lastAppliedTemplateId, ownerId, parentDocumentId, parentOrganizationId, personalUserId, projectId, releaseId, resourceFolderId, slugId, subscriberIds[], teamId, viewAndCommentUserIds[], viewOnlyUserIds[]` |
| Comment (+partial) | `attachmentId, customerSignalId, documentContentId, externalUserId, initiativeId, initiativeUpdateId, issueId, pageId, parentId, postId, projectId, projectUpdateId, resolvingCommentId` |
| Notification | 25 indexes, one per entity pointer, plus `subscriptionIds[]` |
| ViewPreferences | `customViewId, initiativeId, initiativeLabelId, labelId, organizationId, projectId, projectLabelId, releasePipelineId, teamId, userId` |
| PullRequest (+partial) | `assigneeUserIds[], codeRepositoryId, creatorId, externalLabelIds[], linkedIssueIds[], mergedByUserId, nativeStackId, organizationId, reviewerUserIds[], reviewerGithubTeamIds[], slugId, stackedOnPullRequestId` … (17) |
| AiConversation (+partial) | `commentId, diffId, documentId, initiativeId, issueId, parentId, participantIds[], projectId, pullRequestCommentId, pullRequestId, setupWorkflowDefinitionId, slugId, userId, workflowDefinitionId` |
| AiConversationTurn (+partial) | `conversationId, responseToTurnId, userId` |
| AgentWorkbenchItem | `agentSessionId, aiConversationId, parentId` |
| AgentSession (+partial) | `commentId, issueId, organizationId, parentId, slugId, sourceCommentId` |
| AgentActivity (+partial) | `agentSessionId, sourceCommentId, userId` |
| WorkflowDefinition (+partial) | `lastUpdatedById, organizationId, ownerId, slugId, subscriberIds[], teamId` |

The most-indexed foreign keys across all stores are `organizationId` (54), `teamId` (40), `projectId` (34), `issueId` (25),
`initiativeId` (22), `pullRequestId` (21), `slugId` (20) and `userId` (17).

Row counts in this small workspace show what the client caches eagerly. PullRequest (1,301), AgentActivity (298),
PullRequestFile (207) and AiConversation (49) are the largest, while Issue has only 16 rows. Review and agent data
dominate local storage.

---

## 3. Domain enums

### 3.1 Issues

| Enum | Values |
|---|---|
| **WorkflowState.type** | `triage, backlog, unstarted, started, completed, canceled` (+ internal `duplicate`) |
| **Priority** (number → label) | `0 No priority · 1 Urgent · 2 High · 3 Medium · 4 Low` (sorting puts 0 last) |
| Estimate scale (`issueEstimationType`) | `notUsed, exponential, fibonacci, linear, tShirt` |
| Due-date status | `none, due, dueSoon, dueToday, overdue` |
| SLA status | `Breached, HighRisk, MediumRisk, LowRisk, Completed, Failed` · SLA day mode `all, onlyBusinessDays` |
| Team issue views | `allIssues, activeIssues, activeCycle, upcomingCycle, backlog, triage, cycles, views, projects, teamDocuments, teamMembers, teamAutomations` |
| Triage actions | `Shift 1` accept · `Shift 2` decline · `Shift 3` duplicate · `H` snooze. Suggestion states `active, stale, accepted, dismissed` · suggestion kinds `team, project, assignee, label, similarIssue, relatedIssue` |
| Issue-suggestion batch ops | `IssueSuggestions, LabelMove, LabelMerge, IssueMoveTeam, IssueCancel` |
| Entity trash state | `archived, trashed, retired, planRestricted, noPermission` |
| Time metrics | `cycleTime, timeToTriage, timeToStart, leadTime, age, timeInState, timeInStateType` |

### 3.2 Relations

| Enum | Values |
|---|---|
| **IssueRelation.type** | `blocks, duplicate, related, similar` |
| Relation list filters | `root, parent, subIssue, blocking, blocked, notBlocked, related, duplicateOf, hasDuplicates` |
| Relation history codes | `ax/rx` blocking added/removed · `ab/rb` blocked-by · `ar/rr` related · `ad/rd` duplicate-of · `am/rm` has-duplicate · `br/xr` resolved · `bo/xo` reopened |
| Project/milestone dependency | `dependency` · anchors `start, end, milestone` · labels `Blocking, Blocked by, Starts with, Ends with` |
| PR ↔ issue link kind | `closes, contributes, links, reopens` |

### 3.3 Projects and initiatives

| Enum | Values |
|---|---|
| **ProjectStatus.type** | `backlog, planned, started, paused, completed, canceled` (board order backlog → planned → started → completed → canceled, paused last) |
| **Initiative.status** | `Proposed, Planned, Active, Completed, Canceled` (closed = Completed or Canceled); tabs `all, active, planned, proposed, completed, canceled` |
| **Health** (project and initiative) | `onTrack, atRisk, offTrack` · derived `outdated, noUpdate` |
| Target-date status | `overdue, dueSoon, later, doneOnTime, doneLate, canceled, noTargetDate` |
| Date resolution | `month, quarter, halfYear, year` (start/target "fuzzy dates") |
| Update cadence | `daily, weekly` · reminder `before, during, after` |
| Project tabs / initiative tabs | `overview, updates, all, documents, dashboards, members, loops, pages` · `overview, projects, updates` |
| Milestone progress | `unstarted, next, overdue, done` |

### 3.4 Notifications (Inbox)

- **Categories (17)**: `assignments, statusChanges, commentsAndReplies, mentions, reactions, subscriptions,
  documentChanges, postsAndUpdates, reminders, reviews, loops, appsAndIntegrations, triage, customers, feed, billing,
  system`.
- **Channels**: `desktop, mobile, email, slack` · delivery `desktopThenPush, desktopAndPush, desktop, push` · digest
  `daily, weekly, never` · inbox tabs `inbox, inboxPriority, inboxOther`.
- **Types (133)**, grouped by prefix:
  - `issue*` (27): `Created, Mention, AddedToTriage, AssignedToYou, AddedToView, UnassignedFromYou, NewComment,
    CommentMention, CommentReaction, ThreadResolved, EmojiReaction, PriorityUrgent, Subscribed, Unsubscribed, Blocking,
    Unblocked, Reminder, StatusChanged(Done), StatusChangedAll, Reopened, Due, SlackThreadSynced, SharedWithYou,
    SlaHighRisk, SlaBreached, Deleted, Restored`, plus `triageResponsibilityIssueAddedToTriage`.
  - `initiative*` (11), `project*` (11), `projectMilestone*` (6), `document*` (19), `projectUpdate*` (7),
    `initiativeUpdate*` (7), `teamUpdate*` (6), `page*` (3).
  - Agent: `agentConversationMention, agentConversationUpdated, agentSessionUpdated, agentAutomationDisabled,
    agentAutomationFailedToRun, agentAutomationRunResponse, agentAutomationUserMessage`.
  - Reviews: `pullRequestReviewRequested, pullRequestReviewRerequested, pullRequestAssigned, pullRequestApproved,
    pullRequestChangesRequested, pullRequestCommented, pullRequestChecksFailed, pullRequestMention,
    pullRequestCommentMention, pullRequestUnmatchedMentions, pullRequestRemovedFromMergeQueue,
    pullRequestLinearReviewNotice, pullRequestReminder`.
  - Other: `customerAddedAsOwner, customerNeedCreated/MarkedAsImportant/Resolved, oauthClientApprovalCreated,
    oauthClientSecretRotationDue, codeReviewAccessRequested, feedSummaryGenerated, system, workspaceWelcome,
    workspaceAnnouncement, productAnnouncement, usageCreditLowBalance, usageCreditExhausted, usageSpendLimitReached`.
- **Subscription reasons**: `initiativeOwner, initiativeProjectMember, subInitiativeProjectMember,
  initiativeSubscription, teamMember, teamSubscription, projectMember, projectInitiativeOwner,
  subProjectInitiativeOrTeamSubscription, projectSubscription, userMention, userAuthor`.
- **Slack/channel notification events (19)**: `issueStatusDone, issueStatusAll, issueAddedToTriage, issueAddedToView,
  issueSlaHighRisk, issueSlaBreached, issueComment, projectUpdateCreated, projectCommentCreated, …,
  customerNeedResolved`.

### 3.5 Automations (Loops / `WorkflowDefinition`)

| Part | Values |
|---|---|
| Trigger entity `type` | `issue, project, document, customer, initiative, team, release, cycle, schedule, webhook, chat, pullRequest, aiConversation, agentSession` |
| Trigger `event` | `entityCreated, entityUpdated, entityCreatedOrUpdated, entityRemoved, entityUnarchived, entityInTriage, cycleStarted, cycleEnded, commentAdded, commentResolved, reviewSubmitted, addedToMergeQueue, removedFromMergeQueue, updatePosted, updateDue, chatMessagePosted (messagePosted), chatReactionAdded (reactionAdded), customerRequestAdded, customerSignalAdded, releaseNotesGenerated, webhookReceived` |
| `activationMode` | `conditionsStartedMatching, anyUpdate, watchedPropertyChanged, collectionChanged` |
| Watchable issue properties | `state, stateType, priority, assignee, delegate, cycle, project, team, estimate` (+ `labels` via `collectionChanged`) |
| Schedule trigger | `{type:'schedule', cadence: hourly\|daily\|weekly, interval?, hour?, dayOfWeek?}` |
| Deterministic activities | `{updateIssue:{property, value}}`, property ∈ `labels, assignee, delegate, state, team, priority, project` (team changes run first) |
| Agent outcome kinds (template catalogue) | Start coding session · Assign owner · Raise priority · Reply in Slack thread · Alert channel · Share report/highlights · Notify project leads · Post SLA alerts · Create issue · Draft customer reply · Draft/apply docs · Send update · Post QA plan · Suggest label cleanup |
| Template categories | `featured, engineering, triage, reporting, support, security` |
| Edit access | `everyone, workspaceAdmins, …` · scope `workspace, teamHierarchy, team, none` |

Routes: `/:org/settings/automation/:id`, `/:org/settings/teams/:team/automation/:id`, `/:org/loop/:loopId`
(`/:org/automation/:loopId` redirects).

### 3.6 Work (Linear: Agent / Workbench)

| Enum | Values |
|---|---|
| **Work item attention** (`AgentWorkbenchItem.attentionState`) | `working, needsInput, failed, ready, idle` |
| Needs-input kind | `question, blocker` |
| **Run status** (`AgentSession.status`) | `pending, active, stopping, complete, awaitingInput, error, stale` (UI adds `waiting`) |
| Chat (AiConversation) status | `pending, active, completed, interrupted, error, canceled` |
| Turn role / message mode | `user, assistant, event` · pending message mode `history, queue` (plus steer) |
| **Turn part types** | `prompt, toolCall, reasoning, text, event, agentMessage, error, widget, widgetPlaceholder, elicitation, elicitationResponse, ack, compaction` · streamed deltas `text, textDelta, reasoning, reasoningDelta, toolCall, widget, widgetPlaceholder, elicitation` |
| **Run step (AgentActivity) content** | `thought, action, response, elicitation, error, prompt` · channel `commentary, answer` |
| Elicitation kinds | `multipleChoice, mcpServerConnection, integrationConnection, confirmation, entitySelection` |
| Signals (user → agent) | `stop, continue, auth, select` |
| Agent step markers | `done (☑), skipped, ignored, waiting (⏳)` |
| Agent blocked reasons | `billing, usageLimit, untrustedSources, providerPolicy, automationDenied, unknown` |
| **Artifact types** | `PullRequest, Diff, Document, CodeWidget, AiConversation` (+ entity refs with role `source \| output`) |
| Event-started chats | `projectUpdate, initiativeUpdate, projectCreate, loopCreate, releaseNotes, meetingImport, codingEnvironmentSetup, issueBuild, projectAutopilot, codingSessionResume` |
| Agent kind | `linearAgent, codingAgent, agentAutomation, triageAutopilot, linearReview` |
| Context sources | `productIntelligence, internalResearch, projectUpdates, initiativeUpdates, agentGuidance, codeIntelligence, aiConversation, projectAgent, triageAutopilot, slack/intercom/gong/zendesk/microsoftTeams IssueIntake` |
| Reasoning effort | `auto, low, medium, high` (+ `fastMode`, `model`, `selectedModel` per chat) |
| Coding environment credit | `available, creditExhausted, hardCapped` · local worker presence `online, away, offline` |
| Conversation traits | `hasChildren, webhookRun, hasWorkbenchItems, codingSubagent, childChat, autoTitled, codingChat, primaryChat` |
| Routes | `/:org/workbench/:conversationId`, `/:org/workbench/session/:agentSessionId`, `/:org/agent/:conversationId`, `/:org/agent-session/:id` |

### 3.7 Reviews (pull requests)

| Enum | Values |
|---|---|
| **PR status** | `draft, open, inReview, approved, merged, closed` (VCS layer adds `reopened`) |
| **Review decision** | `pending, commented, approved, changesRequested, dismissed` (GitHub wire: `changes_requested`) |
| Approval actions (keys) | `R A` quick approve · `R S` submit · `Mod Enter` approve · `Mod Shift Enter` comment · `Mod Alt Enter` request changes |
| Merge readiness | `blocked, behind, ready, merging, merged` · blockers `memberUnavailable, closed, draft, conflicts, behind, requiredChecksFailed, requiredChecksCanceled, requiredChecksPending, queued, notReady` |
| Merge method | `MERGE, REBASE, SQUASH` · stack sync `upToDate, merged, conflict, baseUnavailable` |
| Checks | `pending, failed, success, canceled, neutral, skipped` |
| PR lifecycle steps | `draft, start, review, mergeable, merge, close` |
| Queue sections | `pullRequestsReadyToMerge, pullRequestToReview, pullRequestToReviewViaTeam, pullRequestInReview, yourPullRequests, delegatedPullRequests, completedPullRequests` |
| Review tabs | `me, created, all, attention, monitoring` |
| Linear Review agent settings | depth `standard, deep` · trigger `off, manual, eachPullRequest, eachCommit` · drafts `off, skipDrafts, includeDrafts` · re-review `none, anyTouch, reviewActivity, approval` |
| Hidden-diff reasons | `too_large, lock_file, generated, tests` |

### 3.8 Views, filters and display axes

**Filter comparators (wire format, 28)**: `and, or, null, eq, neq, in, nin, gt, gte, lt, lte, eqIgnoreCase,
neqIgnoreCase, contains, containsIgnoreCase, containsIgnoreCaseAndAccent, notContains, notContainsIgnoreCase,
startsWith, startsWithIgnoreCase, endsWith, notStartsWith, notEndsWith, some, every, none, length, today, yesterday,
timezone`. Dates accept ISO 8601 durations relative to now (`-P2W`).

**UI compare options → operators**:

| Kind | Options shown to the user |
|---|---|
| `equalValue` | `is`, `not` (multi-value: *is any of* `any` / *is none of* `neither`) |
| `containsValue` | `contains`, `notContains` |
| `collection` | `all`, `any`, `neither`, `notAll` |
| `date` / `dateRange` | `before`, `after`, `on` / `within` |
| `number` | `gt, gte, lt, lte, eq, neq` |

**Issue filter keys (69)**, with default compare option: `team(any) · creator · assignee · delegate · statusType · state ·
priority(via display) · estimate · cycle · addedToCyclePeriod · project · projectMilestone(contains) · title(contains) ·
description(contains) · searchableContent · labels · parent · children · subscribers(contains) · slaStatus ·
attachments(any) · agentSession · linkedPullRequestStates · hasBlockingRelations · hasBlockedByRelations ·
hasDuplicateRelations · hasRelatedRelations · hasSuggestedRelatedIssues · hasSuggestedSimilarIssues · suggestions ·
sourceMetadata · needs(gte) · sharedWith · releases(any) · lastAppliedTemplate · suggestedUser/Project/Team/Label`.
Project and initiative filters add `leadTeam, owner, lead, status, projectStatus, projectStatusType, members,
accessibleTeams, initiatives, nextProjectMilestone, completedProjectMilestones, projectMember, hasViolatedRelations`.
Review filters add `author, repository, reviewerUsers, approvedByUsers, changesRequestedByUsers, reviewerGithubTeamIds,
externalLabelIds`.

**Display axes**

| Surface | Layouts | Grouping (and sub-grouping) | Ordering |
|---|---|---|---|
| Issues | `list, board, split` | `sla, focus, assignee, delegate, workflowState, workflowStateType, priority, project, projectMilestone, cycle, team, rootIssue, label, labelGroup, customer, release, releaseDay, activityDate, none` | `manual, title, priority, dateCreated, dateUpdated, dateMyActivity, dueDate, linkCount, estimate, workflowState, assignee, delegate, customerCount, customerImportantCount, customerRevenue, accumulatedStateUpdatedAt` · `asc/desc` |
| Triage | — | — | `startedTriage, priority, dueDate, dateCreated, reverseDateCreated` |
| Projects | `list, timeline, board` · zoom `year, quarter, month, week` | `statusType, activity, leadTeam, lead, member, health, none, status, priority, label, labelGroup, customer, roadmap, initiative, subInitiative, team, startDate, targetDate, rolloutStage` | `sortOrder, name, createdAt, updatedAt, healthUpdatedAt, startDate, targetDate, status, priority, customerCount, customerImportantCount, customerRevenue, activity` |
| Initiatives | list | `none, team, leadTeam, owner, health, status, priority, activity, label, labelGroup` | `name, targetDate, status, priority` |
| Reviews | `list, board` | `none, status, team, project, initiative, priority, sla, size, repository, creator` (+ `responsibility`) | `closestToMerge, linkedIssuePriority, title, status, openedAt, updatedAt, diffSize, creator, manual` |
| Releases | — | — | `stage, releaseDate, version` |
| Documents / Customers / Search | — | — | `manual, name, lastEdited, createdDate` / `lastUpdated, lastMention, createdAt, title, status, work, mentions, customers, revenue` / `relevance, createdAt, updatedAt` |

Completed-issue windows: `currentCycle, day, week, month, all, none`. Completed-project windows: `week, month, 3months,
6months, all, none`.

**Issue display properties** (default on ✓): `Id✓, Priority, Sla, Status✓, Labels✓, Project✓, Milestone, Cycle,
Release, DateCreated, DateMyActivity, DateUpdated, DateArchived, Assignee✓, Creator, Estimate, PullRequests,
PreviewLinks, SentryIssues, DueDate, LinkCount, CustomerCount, CustomerRevenue, TimeInCurrentStatus, UserPresence,
AgentStatus`. **Project display properties** (24): `Id, Status, Priority, Lead, Health, Members, StartDate, TargetDate,
Teams, Roadmaps, Initiatives, Milestone, Description, Predictions, Relations, RolloutStage, Activity, CustomerCount,
CustomerRevenue, Labels, DateCreated, DateUpdated, DateCompleted, Issues`.

**ViewPreferences keys (51)**: `issueGrouping, issueSubGrouping, showSubIssues, issueNesting, showSupervisedIssues,
showCompletedIssues, showTriageIssues, closedIssuesOrderedByRecency, showSubTeamIssues, projectGrouping,
projectSubGrouping, projectLayout, projectZoomLevel, timelineZoomScale, projectGroupingDateResolution,
showCompletedProjects, showSubTeamProjects, showOnlyLeadTeamProjects, showNestedInitiatives, showParentInitiatives,
showTeamInitiatives, layout, viewOrdering, viewOrderingDirection, projectViewOrdering, showEmptyGroups{Board,List,Split},
showEmptySubGroups{Board,List,Split}, issueGroupingLabelGroupId, issueSubGroupingLabelGroupId, project*ShowEmpty*,
projectGroupingLabelGroupId, projectSubGroupingLabelGroupId, reviewGrouping, reviewOuterGrouping, reviewSubGrouping,
reviewBoardGrouping, reviewBoardSubGrouping, reviewViewOrdering, projectGroupOrdering, groupOrderingMode`. Layout
traits: `list` = nests sub-issues and is server-backed; `board` = groups as columns; `split` = narrow rows and
server-backed. URL state keys: `filter, layout, grouping, subGrouping, ordering, orderingDirection, includeArchived,
zoom, zoomScale, showCompletedIssues, showCompletedProjects, showSubIssues, insights, insightsFilter, drill, display`.

**Insights measures**: issues `id, issueCount, scope, customerCount, progress, leadTime, cycleTime, age,
timeSinceUpdate, timeInState` · PRs `linesChanged, filesChanged, timeToMerge, timeToFirstHumanReview,
timeToFirstAgentReview, timeToHumanApproval, timeToAgentApproval, approvalToMerge, mergeWait, timeInDraft` ·
aggregations `count, avg, max, min, sum, median, p25, p75, p90, p95, p99`.

**View types (88)**, a selection: `inbox, myIssues(+CreatedByMe/SubscribedTo/Activity/SharedWithMe), board, cycle,
activeIssues, backlog, triage, allIssues, subIssues, customView(s), initiative(s)(+All/Planned/Proposed/Completed/Canceled),
projects(+All/Backlog/Closed), reviews(+my/created/attention/monitoring), agents, focus, feedAll/Created/Following/Popular,
myDocuments, sharedDocuments, recentDocuments, releasePipelines, featureFlags, automations, automationRunHistory,
roadmap(s)`.

### 3.9 Workspace, people and navigation

| Enum | Values |
|---|---|
| Member role | `owner, admin, user, guest, app` · team role `owner, member` |
| Visibility | `public, restricted, private` · document access `public, private, internal` |
| Sidebar items | `inbox, reviews, documents, myIssues, pulse, agent, workbench, drafts, initiatives, projects, workspaceHome, workspaceDocuments, views, teams, customers, signals, members, releasePipelines, automations, featureFlags` |
| Badge style | `BadgeCount, PriorityCount, Badge, PriorityBadge, None` · visibility `Always, WithNotifications, MoreMenu` |
| Themes | `system, light, pureLight, dark, magicBlue, classicDark, ash, dawn, midnight, pale, custom, harlequin` |
| Font size | `smaller, small, default, large, larger` · send key `cmd-enter, enter` |
| Toast kind | `info, success, warning, error, tip, process` |
| Sync status | `hidden, bootstrapping, syncing, userOffline, deemedOffline, downtimeReadonly, downtimeOffline, saving` |
| Search scopes / result kinds | `All, Issue, Project, Document, PullRequest, Initiative` · `Notification, Issue, Cycle, Project, Document, CustomView, Dashboard, User, Initiative, Team, Customer, Review, Release, WorkflowDefinition` |
| Favorite targets (22) | `project, cycle, label, projectLabel, initiativeLabel, issue, customView, predefinedView, document, initiative, folder, user, facet, customer, dashboard, pullRequest, aiConversation, release, releaseNote, releasePipeline, team, workflowDefinition` |
| Workspace settings pages (38) / team settings pages (28) | `Overview, Permissions, General, Initiatives, Feed, … Agents, Documents, Releases` / `General, Security, Members, Hierarchy, Estimates, Workflow, Statuses, ProjectStatuses, Triage, Labels, …, RetireTeam` |
| Deep-link routes (51) | e.g. `issue /:org/issue/:id/:slug?`, `project /:org/project/:id/:viewType?`, `review /:org/review/:id`, `customView /:org/view/:id`, `team /:org/team/:key/:viewType`, `workbenchConversation /:org/workbench/:conversationId` |

---

## 4. How Legan adopts this

Legan's current data is a single `useSyncExternalStore` state seeded from `src/data/seed.js` plus `pages/*/data.js`.
The names below follow [the work-management glossary](../app/src/pages/GLOSSARY.md): **Work**, not Workbench.

### 4.1 Name map

| Linear model / enum | Legan term | Notes |
|---|---|---|
| Organization | **Workspace** | Already in the glossary |
| Team · Initiative · Project · Issue · Document | Same | Sub-issue = `Issue.parent` |
| WorkflowState (+ `type`) | **Status** | Keep Legan's six statuses, but give each a Linear `type` (table 4.2) |
| IssueRelation | Relation | `blocks, duplicate, related` (+ `similar` for AI suggestions) |
| AgentWorkbenchItem | **Work item** | `attention ∈ working, needsInput, failed, ready, idle` |
| AiConversation · AiConversationTurn | **Chat** · **Turn** | Turn `parts`: `text, reasoning, toolCall, widget, elicitation` |
| AgentSession · AgentActivity | **Run** · **Run step** | Run status: `pending, active, awaitingInput, complete, error, stale` |
| CodingEnvironment · LocalCodingWorker | **Environment** · **Local worker** | |
| Diff · AgentSession artifacts | **Change** | Artifact types `PullRequest, Diff, Document` |
| WorkflowDefinition · LoopExecution | **Automation** · **Run** | Trigger = `{type, event, activationMode, watchedProperties, filter}` |
| PullRequest + review decision | **Review** | Decision `approved, changesRequested, commented, pending, dismissed` |
| Notification (+ category) | Inbox item | Use the 17 categories for filters and settings |
| CustomView + ViewPreferences | View + Display options | Copy the key names (`grouping, subGrouping, ordering, layout, show*`) |

### 4.2 Status and priority bridge (no visible change)

| Legan `STATUSES.id` | Linear `WorkflowState.type` |
|---|---|
| (add) `triage` | `triage` |
| `backlog` | `backlog` |
| `todo` | `unstarted` |
| `in-progress`, `in-review` | `started` |
| `done` | `completed` |
| `canceled` | `canceled` |

Priority: Legan `none, urgent, high, medium, low` ↔ Linear `0, 1, 2, 3, 4`. Store the number. When sorting by
priority, place `0` (none) last.

### 4.3 Recommendations

1. **Group and filter by status *type***, not by status id. That lets a team rename "In Review" without breaking
   *Active issues* (`started`) or *Completed* (`completed`) views.
2. **Adopt the wire filter grammar now.** Use `{ and:[ { state:{ type:{ in:['started'] } } }, { assignee:{ id:{ eq:'me' } } } ] }`
   and support `eq, neq, in, nin, lt, gt, contains(IgnoreCase), null, some/every/none`. The UI maps onto it through the
   five compare kinds in §3.8. This one change unlocks saved Views, Automation conditions and agent-generated filters.
3. **Name display options with Linear's keys** (`grouping, subGrouping, ordering, orderingDirection, layout,
   showSubIssues, showCompletedIssues, showEmptyGroups`), keyed by `(viewType, scope)`, the way `ViewPreferences` is.
4. **Model Work in four layers** (Work item → Chat → Turn, with Run → Run step), with `attention` on the Work item and
   `status` on the Run. Keep the route `/workbench` and use "Work" in all copy (`brand/no-workbench-copy`).
5. **Represent Automations as typed triggers** (`type, event, activationMode, watchedProperties, filter`) plus either
   deterministic `updateIssue` activities or agent instructions with an outcome. Every firing creates a Run.
6. **Persist later, but plan the store shape now.** Use one IndexedDB store per model keyed by `id`. Index every
   foreign key (`teamId, projectId, parentId, stateId, assigneeId`) and use multiEntry indexes for id arrays
   (`labelIds`, `subscriberIds`). Keep a `_meta` row per model with a schema hash, and a `_transactions` queue. This
   matches stage 2 in the blueprint (§10.3).
7. **Notification types**: start with the subset Legan surfaces (`issueAssignedToYou, issueMention, issueNewComment,
   issueStatusChanged, issueBlocking/Unblocked, pullRequestReviewRequested/Approved/ChangesRequested,
   agentSessionUpdated, agentAutomationRunResponse`). File each under one of the 17 categories.

---

## Appendix: method and safety

- IndexedDB: `indexedDB.databases()`, then for each database `open()` without upgrade, then read
  `objectStoreNames`, `keyPath`, `autoIncrement`, `count()` and index definitions. No values were read.
- Models: the regex `Class=decorate([W('Name')],Class)` across all chunks, then the preceding
  `decorate([...],Class.prototype,'prop')` calls, classified by decorator and options.
- Enums: compiled TypeScript enums of the form `function(e){return e.x='x',…,e}({})`, deduplicated by member list.
  Most enum identifiers are minified, so the names in this doc come from member sets and their surrounding usage.
- Hashed stores were matched to models by comparing their index sets with each model's `indexed: true` properties
  (Jaccard similarity). 109 of 171 matched with high confidence. The rest have identical or empty index sets.
- No tokens, cookies, JWTs or row data were printed or saved. The browser was closed with CDP `Browser.close`.
