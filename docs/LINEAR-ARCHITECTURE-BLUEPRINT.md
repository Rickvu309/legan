# Linear architecture blueprint (December 2026)

A teardown of the Linear web client (release `linear@1.100104.0`) and what Legan should copy from it.

**How this was gathered.** Read-only inspection of a signed-in Linear session in headless Chromium on 2026-12-15:
network and WebSocket capture over CDP, IndexedDB and storage schema walks (names, key paths, indexes and field names only,
no record values), cookie metadata (names and flags only), and static reading of the 920 public JS/CSS chunks served from
`static.linear.app`. Nothing was clicked or changed. No cookie values, tokens or record contents are reproduced here; IDs
are replaced with placeholders.

**How sure each claim is.** Unless a section says otherwise, claims quote identifiers found in the shipped bundles or in
captured traffic. Where a sentence says "likely" or "suggests", it is an inference.

---

## 1. One-page summary

| Layer | What Linear ships | Evidence |
|---|---|---|
| UI runtime | React **19.3.1**, React Router **v8** (`__reactRouterVersion="8"`) | `startup-root-vendor` asserts `19.3.1` |
| State | **MobX** observables on a class-per-model ORM (`__mobxGlobals`, `makeObservable`) | `startup-entry-vendor` |
| Local database | **IndexedDB**, one object store per model (295 stores), plus `_meta`, `_transactions`, `*_partial` | `indexedDB.databases()` |
| Sync | Custom **sync engine**: REST bootstrap + delta catch-up + one multiplexed **binary WebSocket** (`wss://sync.linear.app`, msgpack + zstd with a shared dictionary) | captured frames |
| Writes | **Transaction queue** (create/update/archive/unarchive/delete), persisted to IndexedDB, batched into one aliased GraphQL mutation | `TransactionQueue` source |
| Editor | **ProseMirror** with Linear's own extension framework (~105 extensions), **Yjs** for collaborative docs over the sync socket | `get name(){return…}` classes, `__ $YJS$ __` |
| Agent streaming | `streamData` subscriptions over the same socket; assistant text arrives as **ProseMirror Steps** (`textDelta`) | `AiConversationTurn.parts` reducer |
| Commands | One **ActionRegistry**: ~885 action definitions drive the command menu, context menus, toolbars and shortcut handling | `registerAction`, `applicableActions`, `actionForKeyboardEvent` |
| Styling | **StyleX** atomic CSS (`sx-*` classes, `--sx-*` vars, `@layer priority1..5`) + CSS Modules for legacy, LCH colour themes generated at runtime | stylesheet rules |
| Build | **Vite on Rolldown** (`rolldown-runtime.js`, `__vite__mapDeps`), three startup tiers (`startup-boot`, `startup-entry`, `startup-root`) + ~900 lazy chunks | asset list |
| Offline shell | Service worker `linear-sw-v16` caches only the HTML shell and two fonts; uses the **Static Routing API** (`race-network-and-fetch-handler`) for navigations | `/client/sw.js` |
| Auth | HttpOnly cookies `session:<userAccountId>`, `sessionBound:<userAccountId>`, `uploadsSig:<userAccountId>`; multi-account `ApplicationStore` v2 in localStorage | cookie metadata |
| Telemetry | Metrics, spans, analytics, flag evaluations and logs ride the **same sync WebSocket** (`mtr`, `spn`, `track`, `flagEvaluated`, `log`); Sentry React 10.70 through a first-party tunnel | decoded frames |

The core lesson: **Linear is a local-first app with a thin network edge.** Every screen reads synchronous MobX objects
hydrated from IndexedDB. The network only bootstraps, catches up and confirms. That one decision explains why
everything feels instant.

---

## 2. Frontend stack and build

### 2.1 Libraries confirmed in the bundles

| Library | Signal |
|---|---|
| React 19.3.1 + react-dom | `version:"19.3.1"`, `reconcilerVersion:"19.3.1"` |
| React Router 8 | `window.__reactRouterVersion = "8"` |
| MobX (+ mobx-react) | `__mobxInstanceCount`, `[MobX]` errors, `mobx administration` |
| Yjs | `__ $YJS$ __` global, "Yjs was already imported" guard |
| ProseMirror | `ProseMirror-*` classes, `Step.fromJSON`, `nodeFromJSON` |
| highlight.js / lowlight | `CodeBlockLowlightShouldBeLazyLoaded` chunk, `hljs` |
| KaTeX, Mermaid | `KaTeX_*` font faces, `DiagramModalShouldBeLazyLoaded` |
| three.js, Rive | `three.*.js` chunk (marketing/visual effects) |
| react-window | `overscanCount`, `onItemsRendered`, `useIsScrolling` props |
| Zod | `__zod_globalConfig`, `__zod_globalRegistry` |
| Motion (framer-motion successor) | `MotionIsMounted` global |
| Sentry React 10.70.0 | envelope through `s.linear.app/tunnel` |

Not found: Radix (`data-radix`), styled-components at runtime, Redux/Zustand/Jotai, Apollo/urql clients. GraphQL is
sent through Linear's own small client (`graphql` tag `sn\`…\``).

### 2.2 Build output (Vite + Rolldown)

- `rolldown-runtime.*.js` and `__vite__mapDeps([…])` dynamic-import maps show **Vite with the Rolldown bundler**.
- Startup is split into three tiers, each with its own vendor chunk, all `modulepreload`ed from the HTML:
  `startup-boot` (87 KB, environment and boot), `startup-entry` (3.5 MB, the sync engine, models and stores),
  `startup-root` (8.9 MB, app shell, actions, editor core).
- Around 900 more chunks are route- and feature-level. A naming convention marks deliberate lazy loading:
  `*ShouldBeLazyLoaded` (`InsightsPanelShouldBeLazyLoaded`, `DatePickerShouldBeLazyLoaded`,
  `AgentToolbarShouldBeLazyLoaded`), so a reviewer can catch an accidental static import.
- An inline script (~14 KB) lists the chunk files for the current route so they can be preloaded before the router runs.
- Assets are content-hashed, served from Cloudflare with `cache-control: public, max-age=16070400` (186 days). On a warm
  load all 926 asset requests came from the disk cache.
- `VITE_*` build env is inlined (`VITE_SOCKET_SERVER_URL`, `VITE_START_SERVICE_WORKER`, …).

### 2.3 Boot sequence (from the startup span trace sent over the socket)

```
Startup / Local bootstrap
├─ prelogin
├─ ApplicationStore.constructor
│  └─ SyncedStore.login
│     └─ Weblock.request("initial-bootstrap")      ← navigator.locks: one tab bootstraps at a time
│        └─ SyncedStore.startBootstrap
├─ route.lazy AuthGuardLayout
└─ Database.open
   └─ Database.readDatabaseInfo
      └─ DatabaseManager.openRegistry               ← linear_databases registry DB
```

Measured on a warm start: TTFB ~200 ms, DOMContentLoaded ~300 ms, `startup.load.duration` metric 1,915 ms with 8 tabs
open. The only data request on warm start was one `GET /sync/delta`, because the workspace was already in IndexedDB.

Before any JS runs, inline scripts:

1. `performance.mark("appStart")` and a stylesheet failure flag.
2. Read `splashScreenConfig` from localStorage (theme colours, sidebar width, rail state, list widths) and paint the
   splash with the **exact** layout of the last session, so nothing moves when React mounts.
3. If `ApplicationStore.version === 2` and an account is signed in, mark `body[data-1p-ignore]` (stops password-manager
   overlays inside the app).
4. A loading watchdog: `loadingSlowShown`, `startupRecoveryMaxReloads`, jittered retry delays, `renderLoadingError`.
   A stuck boot reloads itself a bounded number of times before showing an error page.

---

## 3. Local-first sync engine

### 3.1 Storage layout in IndexedDB

| Database | Purpose |
|---|---|
| `linear_databases` (v2) | Registry. Store `databases` keyed by `name` with `{createdAt, userId, schemaHash, schemaVersion, version, userVersion}` |
| `linear_<md5>` (v1) | The workspace replica. 295 object stores |
| `linear-review-cache` (v2) | LRU cache for code review: `blob`, `gitDiff`, `computedDiff`, `access` (index `by-lastAccess`), `meta` |
| `sentry-offline` | Queued crash reports |

Inside the workspace database:

- **One store per model**, `keyPath: "id"`, with one IndexedDB index per indexed foreign key (for example the
  Notification store indexes `issueId`, `projectId`, `commentId` … and a multi-entry `subscriptionIds*`).
- **Store names are hashes**:
  `md5("${modelName}_43_${modelVersion}[_partial]_${prop}_${0|1}…")`. When a model's schema version or property set
  changes, its hash changes and the store is rebuilt. Migrations become "drop the old store, re-fetch that model".
- `*_partial` companion stores record which slices of a partially loaded model are present (`{id, epoch}` rows).
- `_meta` (no key path) holds per-model `persisted` markers and the last sync position.
- `_transactions` (`keyPath: id`, auto-increment) is the **offline write queue**.

A model-version map ships in the bundle (`{models:{DocumentContent:2, Favorite:2, InitiativeRelation:3, WorkflowState:2,
…}, indexVersion:45, partialObjectStoreSchemaVersion:1}`) plus a global `schemaHash` sent as `&schemaHash=` on
bootstrap. A `client-database-min-version` flag (value 64) lets the server force old replicas to rebuild.

### 3.2 Model registry and load strategies

Every model is a class decorated with `@ClientModel("Issue")` (minified `W("Issue")`). Properties are declared with
decorators that register metadata in a central `ModelRegistry`:

```ts
@ClientModel("Issue")
class Issue extends BaseModel {
  @Property({ default: "" }) title
  @Property({ persistence: "none", indexed: true }) number
  @ManyToOne(() => Team, "issues", { indexed: true, trait: "useForPartialIndex" }) team
  @Reference(() => WorkflowState, "issues", { onDelete: "NO ACTION" }) state
  @Reference(() => Project, "issues", { nullable: true, onDelete: "SET NULL" }) project
  @OneToMany(() => Comment, { index: "issueId" }) comments
  @ManyToMany(() => IssueLabel, "issues", { indexed: true }) labels
  @Property({ serializer: DateSerializer, persistence: "updateOnly" }) snoozedUntilAt
  @Action markNotificationAsRead() { … }
  @Computed get blockingRelations() { … }   // ~60 computed getters on Issue
}
```

Property options seen: `persistence: none | createOnly | updateOnly` (which mutations may send the field), `indexed`,
`nullable`, `optional`, `onDelete` / `onArchive` (`SET NULL`, `NO ACTION`, cascade), `serializer`,
`skipHydrationTraitBit`, `excludeFromModelHydration`, `shallowObservation`, `isVirtual`, `trait: "useForPartialIndex"`.

`LoadStrategy` enum, which decides when a model reaches the client:

| Value | Meaning |
|---|---|
| `instant` (1) | Loaded during bootstrap, always in memory (Team, User, WorkflowState, IssueLabel…) |
| `placeholder` (2) | A stub exists; full data later |
| `lazy` (3) | Loaded from IndexedDB or the network when first needed |
| `partial` (4) | Loaded per index slice (for example "issues of team X") through `/sync/batch` |
| `explicitlyRequested` (5) | Only when a screen asks (large or rare models) |
| `local` (6) | Lives only on this device, never sent to the server |

Relations hydrate lazily with options such as `canSkipHydration`, `canSkipNetworkHydration` and trait bits on the parent
(`hasAttachments`, `hasPullRequests`). The server sets a bit when a relation is non-empty, so the client can skip a
lookup that would return nothing.

### 3.3 Network endpoints (`https://client-api.linear.app`)

| Endpoint | Role |
|---|---|
| `GET /sync/user_sync_groups` | Which sync groups (workspace, teams, private scopes) this user may receive |
| `GET /sync/bootstrap?type=full` | First load. Params: `onlyModels=`, `syncGroups=`, `modelsHash=`, `clientDatabaseId=`, `noSyncPackets=true`, `useCFCaching=true` (edge-cacheable split requests), `format=px`, `schemaHash=`, `reSyncRequired=true` |
| `GET /sync/bootstrap?type=partial` | Load more models or groups later; `preload=true` for prefetch |
| `POST /sync/bootstrap_subscriptions` | `{clientDatabaseId, subscriptions, initialize}`: tells the server which model/index slices this replica holds so it pushes only relevant deltas |
| `POST /sync/consolidate_subscriptions`, `/sync/remove_subscriptions` | Subscription upkeep (a `syncSubscriptionConsolidationCheck:<db>:<Model>` timestamp per model in localStorage) |
| `GET /sync/delta?lastSyncId=&toSyncId=&clientDatabaseId=&bootstrapType=local` | Catch-up after reconnect or a warm start |
| `POST /sync/batch` | Partial-index loads: `{clientDatabaseId, firstSyncId, requests:[{modelName, indexedKey, keyValue, operator?}]}`, for example `{modelName:"IssueLabel", indexedKey:"teamId", keyValue:null, operator:"is_null"}` |
| `POST /sync/dependents` | Load models that depend on one just loaded |
| `/sync/archived_model(s)` | Fetch archived rows on demand |
| `/sync/preload_page_models` | Route-level prefetch |
| `POST /graphql` | All mutations and the remaining queries. Response headers expose `x-complexity` and complexity and request rate-limit budgets |

Bootstrap requests are split by sync group and model set into cacheable chunks. Each chunk is retried twice with
backoff and streamed (`restModelsStream`) so a large workspace never needs one huge JSON parse. A flag
(`time-before-full-bootstrap`: `{allModelsReady:"28d", hasNotReadyModels:"14d"}`) forces a full re-bootstrap after long
absences instead of replaying a huge delta. If a delta is too big, the client falls back to a partial bootstrap with
`reSyncRequired=true`.

Request headers on sync calls: `useraccount`, `organization`, `user`, `linear-client-id` (per-tab id), `linear-client-version`.
Cookies carry authentication; these headers select which account and workspace the call acts as.

### 3.4 The sync WebSocket

`wss://sync.linear.app/?userAccountId=…&userId=…&syncCompression=zstd-v1`

**Handshake** (client → server, first frame, JSON):

```json
{ "cmd": "hshk", "userId": "<id>", "userAccountId": "<id>", "clientType": "web",
  "clientDatabaseId": "<uuid>", "protocolVersion": 3, "clientVersion": "1.100104.0",
  "useBinaryProtocol": true, "compressionDictionaryVersion": 1,
  "supportsFeatureFlagPatches": true, "omitDisabledFeatureFlags": true,
  "supportsSpectatorMode": true, "cellName": "<region cell>" }
```

The server answers with `hshk` carrying `{lastSyncId, lastSequentialSyncId, userSyncGroups}`. Messages sent before the
handshake completes are queued and retried, except `collab` and `ephp`, which are dropped (stale by then).

**Framing.** After the handshake every frame is binary msgpack. Byte 0 is a flag: `0x00` = plain msgpack,
`0x01` = zstd-compressed, byte 1 = dictionary version. The server ships the dictionary (`syncDictionary`).

**Command vocabulary**

| Direction | `cmd` | Purpose |
|---|---|---|
| ↓ | `sync`, `syncCompressed`, `syncCatchup` | Delta packets |
| ↓ | `syncDictionary` | zstd dictionary for later frames |
| ↕ | `ping` / `pong` | Heartbeat. A pong lowers the reconnect backoff |
| ↑ | `presence` | Last-active timestamp |
| ↕ | `ephm`, `ephp`, `ephs` | **Ephemeral** state: map and primitive updates, subscribe/unsubscribe per model (typing, live cursors, viewers) |
| ↕ | `streamData`, `streamEnd` | **Streamable model properties** (agent output), with `cursor` and `subscriptionId` for resume |
| ↕ | `collab`, `collabSession`, `collabApiReplace` | Yjs document sync, join/leave session, server-side replace |
| ↓ | `featureFlagsPatch`, `flagsReevaluate`, `updateWorkspaces`, `refresh`, `noauth`, `push` | Control plane |
| ↑ | `mtr`, `spn`, `track`, `log`, `flagEvaluated`, `alias` | Telemetry: metrics, trace spans, analytics, logs, flag exposures |

Reconnect: backoff `min(30 s, (200 + rand·100) · n²)` with `n` capped at 12. Users idle long enough are disconnected
on purpose (`disconnectedDueToUserIdle`). `noauth` retries a few times inside a window, then logs out.

### 3.5 Sync packets (`SyncAction`)

Each delta packet has `{id: syncId, modelName, modelId, action, data}`. Action codes:

| Code | Meaning |
|---|---|
| `I` | Insert |
| `V` | Insert of a model that became visible (for example an access change) |
| `U` | Update |
| `C` | Update from a covering change |
| `A` | Archive |
| `D` | Delete (relation-aware cascade on the client) |
| `B` | Bulk |
| `G` | Sync-group membership change, with `entitySyncGroups` and `affectedEntitySyncGroups` |
| `S` | User's sync groups changed |

The client applies packets in `syncId` order inside a MobX action, writes them to IndexedDB in one transaction, and
advances `lastSyncId` in `_meta`. `G` and `S` packets can trigger partial bootstraps of newly visible groups.

### 3.6 Optimistic writes and the offline queue

```mermaid
sequenceDiagram
  participant UI
  participant Model as MobX model
  participant TQ as TransactionQueue
  participant IDB as IndexedDB _transactions
  participant API as POST /graphql
  participant WS as sync socket
  UI->>Model: issue.title = "New"; issue.save()
  Model->>Model: changeSnapshot {title: {original, updated}}
  Model->>TQ: update(model)
  TQ->>IDB: putTransactions (persist before sending)
  TQ->>API: mutation IssueUpdate_CommentCreates { o1: …, o2: … }
  API-->>TQ: { o1: {lastSyncId: N}, o2: {lastSyncId: N+1} }
  TQ->>TQ: completedButUnsynced until syncId ≥ N+1
  WS-->>Model: sync packet U (syncId N+1)
  TQ->>IDB: deleteTransaction
```

Details worth copying:

- **Five transaction types**: `create`, `update`, `archive`, `unarchive`, `delete`. Each serialises itself
  (`{id, type, batchIndex, modelId, modelClass, changeSnapshot, options}`), so the queue survives a reload.
- **Change snapshots** store `original` and `updated` per field. Rollback writes `original` back; undo uses `updatedFrom`.
- **Batching**: transactions created in the same tick share a `batchIndex`. The queue sends up to 40 at once (max 10 per
  `batchingKey`, and a size cap of 9e6, likely bytes), merged into one GraphQL document with aliases `o1:, o2:…`. The operation name is built
  from the parts (`IssueUpdate_CommentCreates`).
- **Independence check**: a transaction is held back while another touching the same model is in flight.
- **Completion means synced**: a mutation returns `lastSyncId`; `transaction.result()` resolves only when the socket has
  delivered that sync id. No UI flicker between the optimistic value and the server echo.
- **Rebase**: when a server update arrives for a model with pending local edits, pending `update` transactions rebase
  their `original` onto the new server value and re-apply the local change on top.
- **Offline**: network errors, `downtime`, `lock timeout` and rate limits mark the batch `offlined` and return it to the
  queue head. A 2 s recheck timer drains the queue when connectivity returns. If persisting to IndexedDB stalls for 30 s,
  the queue sends anyway and reports the stall.
- **Startup recovery**: persisted transactions load first, their models hydrate from IndexedDB, then they re-enqueue.
  A persisted `create` is cancelled if the server already sent an `I` packet for that id (idempotent creates via
  client-generated UUIDs).
- `local` models skip the network and write straight to IndexedDB.
- **Undo** is a queue of captured transaction groups (`UndoQueue.addOperation`, `undoTransaction`). Actions name their
  undo step (`undoName`).

### 3.7 Multi-tab coordination

- `navigator.locks` (`Weblock.request("initial-bootstrap")`) makes sure one tab bootstraps or migrates the database while
  the others wait.
- `BroadcastChannel` is present for cross-tab signals. `linear_active_tabs` in localStorage likely tracks tab heartbeats
  (8 entries during capture; the startup metric also reported `client.tabCount: 8`). Each tab has its own `linear_tab_id` in sessionStorage.
- Per-tab navigation state lives in sessionStorage (`new-nav:<user>:<org>:location`, `railModes`, `breadcrumbTrail4:tab0:…`),
  so two tabs keep independent histories.

---

## 4. Domain model and entity graph

### 4.1 All client models found (171)

`Activity · AgentActivity · AgentSession · AgentSessionToPullRequest · AgentTrigger · AgentWorkbenchItem · AiConversation ·
AiConversationEntityReference · AiConversationTurn · AiPrompt · AiPromptMemory · AiPromptProgress · AiPromptRules · ApiKey ·
AsksWebPage · AsksWebPageToTemplate · AsksWebSettings · Attachment · BatchOperation · CalendarEvent · CodeRepository ·
CodeRepositoryFile · CodeWidget · CodingAgentSandbox · CodingEnvironment · Comment · CommentThreadAgentSuggestion ·
CustomAttribute · CustomView · Customer · CustomerGeneratedContent · CustomerNeed · CustomerNeedAttachment · CustomerSchema ·
CustomerSchemaField · CustomerSignal · CustomerSignalHistory · CustomerSignalRelation · CustomerStatus · CustomerTier · Cycle ·
Dashboard · Deployment · DiaryEntry · Diff · Document · DocumentActivity · DocumentContent · DocumentContentAgentCheckpoint ·
DocumentContentHistory · DocumentContentRevision · Draft · EmailIntakeAddress · Emoji · EntityExternalLink ·
ExternalEntityRelation · ExternalLabel · ExternalUser · Facet · Favorite · FeatureFlag · FeatureFlagRolloutStage · FeedItem ·
FeedSubscription · GitAutomationState · GitAutomationTargetBranch · GithubTeam · IdentityProvider · Initiative ·
InitiativeHistory · InitiativeLabel · InitiativeRelation · InitiativeToProject · InitiativeUpdate · Integration ·
IntegrationTemplate · IntegrationsSettings · Issue · IssueBuild · IssueDraft · IssueHistory · IssueImport · IssueLabel ·
IssueRelation · IssueSuggestion · IssueToRelease · JiraProject · LiveFavoriteFolderCache · LocalCodingWorker · LoopExecution ·
McpAppView · McpServerDefinition · MediaMetadata · Meeting · MeetingSuggestion · Notification · NotificationSubscription ·
OauthClient · OauthClientApproval · Organization · OrganizationDomain · OrganizationInvite · Page · PageEvent ·
PartnerOfferRedemption · Post · ProductAnnouncement · Project · ProjectAttachment · ProjectAutopilot · ProjectDraft ·
ProjectHistory · ProjectLabel · ProjectMilestone · ProjectRelation · ProjectStatus · ProjectUpdate · PublicLink · PullRequest ·
PullRequestAutopilot · PullRequestCheckRun · PullRequestComment · PullRequestDetails · PullRequestFile · PullRequestGroup ·
PullRequestHistory · PullRequestPendingReview · PullRequestRevision · PullRequestUnmatchedMention · PullRequestUserState ·
PushSubscription · Release · ReleaseHistory · ReleaseNote · ReleasePipeline · ReleaseStage · Reminder · RepositoryAccessPolicy ·
ResourceFolder · ReviewCriterion · SesDomainIdentity · Subscription · SubscriptionItem · Summary · Team · TeamKey ·
TeamMembership · TeamPinnedResource · TeamResourceSection · Template · TimeSchedule · TransientReviewComment ·
TriageResponsibility · UsageAlert · UsageLimit · User · UserAccess · UserSettings · ViewPreferences · Webhook · WelcomeMessage ·
WorkflowCronJobDefinition · WorkflowDefinition · WorkflowDefinitionDraft · WorkflowDefinitionHistory · WorkflowState ·
WorkloadIdentity · WorkloadIssuer · WorkspaceAnnouncement · WorkspacePinnedResource · WorkspaceResourceSection`

"Automations" and "Loops" are `WorkflowDefinition` (+ `Draft`, `History`, `CronJobDefinition`) with runs recorded as
`LoopExecution`.

### 4.2 Key fields of the models Legan cares about

| Model | Fields (→ = relation) |
|---|---|
| **Issue** | number, title, priority, estimate, sortOrder, prioritySortOrder, subIssueSortOrder, dueDate, team→, state→, project→, projectMilestone→, cycle→, parent→, children→, assignee→, delegate→ (agent), creator→, labels→ (many-to-many), subscribers→, comments→, history→, attachments→, relations→/inverseRelations→, agentSessions→, aiConversations→, linkedPullRequests→, startedAt, completedAt, canceledAt, triagedAt, snoozedUntilAt, sla* timestamps, trashed, summary |
| **Project** | name, description, slugId, icon, color, status→ (ProjectStatus), lead→, members→, teams→, startDate, targetDate (+ resolution), health, projectMilestones→, projectUpdates→, documents→, labels→, initiativeToProjects→, updateReminderFrequency |
| **Initiative** | name, status, owner→, targetDate, health, initiativeUpdates→, childRelations→/parentRelations→, initiativeToProjects→ |
| **Document** | title, slugId, icon, color, documentContent (Yjs-backed DocumentContent), parentDocument→, children→, project→/initiative→/team→/issue→, generalAccess, workspaceAccess, editUsers→, viewOnlyUsers→ |
| **Cycle** | number, name, startsAt, endsAt, completedAt, team→, issues→, scopeHistory, completedScopeHistory, currentProgress |
| **WorkflowState** | name, color, position, type (triage, backlog, unstarted, started, completed, canceled), team→ |
| **CustomView** | name, icon, color, filterData, projectFilterData, initiativeFilterData, shared, owner→, team→, viewPreferences→ |
| **Favorite** | type, parent→ (folders), folderName, sortOrder, and a nullable pointer to each favoritable model |
| **Draft** | data, bodyData, anchor, isAutogenerated, plus a nullable pointer to its parent (issue, project, comment, agentSession…) |
| **Template** | name, type, templateData, team→, recurringIssues→, setSchedule |
| **Notification** | type, actor→, readAt, snoozedUntilAt, subscriptionType, plus a pointer to the source (issue, comment, project, agentSession, aiConversation…) |
| **PullRequestUserState** | user→, pullRequest→, snoozeCondition, snoozedAt, snoozedUntilAt |

### 4.3 The agent graph ("Workbench" in Linear, **Work** in Legan)

```
User ─┬─ AgentWorkbenchItem (a row in the Workbench list; folders via parent/children)
      │     ├─ aiConversation → AiConversation ── turns → AiConversationTurn (role, status, parts*)
      │     │                       ├─ runEntityReferences → AiConversationEntityReference (issue, project, doc, PR touched)
      │     │                       ├─ codingAgentSandboxes → CodingAgentSandbox
      │     │                       └─ subAgents / parent (agent spawns sub-agents)
      │     └─ agentSession  → AgentSession ── agentActivities → AgentActivity
      │                             ├─ codingEnvironment → CodingEnvironment (repos, mise config, dev server, network policy)
      │                             ├─ codingAgentSandboxes → CodingAgentSandbox (harness, modelId, effort, branch, lifecycle)
      │                             ├─ diffs → Diff → PullRequest
      │                             └─ issue / comment (what triggered it)
      └─ LocalCodingWorker (runs agents on the user's machine: modelCatalogs, mcpCatalogs, skillCatalogs, status, usageLimits)
```

- **AgentWorkbenchItem**: `name, isFolder, parent→, sortOrder, pinnedAt, attentionState, needsInputKind, workingAt,
  idleAt, readAt, doneAt, dismissedAt, snoozedUntilAt, recap, pendingSentMessages, lastUserActionAt`.
  `attentionState ∈ {working, needsInput, failed, ready, idle}`, `needsInputKind ∈ {question, blocker}`.
  The list is a triage inbox for agent work.
- **AgentSession** `status ∈ {pending, active, stopping, complete, awaitingInput, error, stale}`; also `plan`,
  `workspaceDiff`, `modelSelection`, `localRunnerInfo`, `summary`, `externalLink`.
- **AgentActivity**: `content, signal, signalMetadata, ephemeral, queued, steer, retry, sentAt`. `steer` and `queued`
  mean users can steer a running agent or queue follow-ups.
- **AiConversationTurn**: `role ∈ {user, assistant, event}`, `status ∈ {pending, active, completed, interrupted, error,
  canceled}`, `parts` (streamed).
- **Model picker** (in the bundle): `auto`, `anthropic/auto` with Claude Fable/Opus/Sonnet/Haiku entries,
  `openai/auto` with GPT-5.x/6.x Codex entries, `open-source/auto` with GLM, Kimi and DeepSeek. Effort levels per
  provider (`anthropic: low…max`, `openai: minimal…xhigh`). Sandbox sizes `small | medium | large | extra-large`.

---

## 5. Agent streaming protocol

Agent output is **not** an SSE endpoint. It is a *streamable property* on a synced model, carried by the sync socket:

1. A model property is declared with a streaming decorator (`Fw({reducer, rebaser, shouldSubscribe})`). Two exist:
   `AiConversationTurn.parts` (subscribes while `role === assistant && status === active`) and `AiConversation.parts`.
2. When such a model is observed, the client sends
   `{cmd:"streamData", action:"subscribe", modelName, modelId, propertyName:"parts", cursor, subscriptionId}`.
   The `cursor` resumes a stream after a reconnect without replaying it.
3. The server pushes `streamData` events; each is folded into the property by a **reducer**:

| Event `type` | Effect |
|---|---|
| `text` | Upsert a text part `{id, bodyData}` (ProseMirror JSON) |
| `textDelta` | Apply `steps` (**ProseMirror `Step` JSON**) to the existing part's doc |
| `reasoning` / `reasoningDelta` | Same, for thinking blocks with a `title` |
| `toolCall` | Upsert `{toolCall, subParts}` (nested tool output) |
| `widget` / `widgetPlaceholder` | Rich inline UI, with a placeholder while it loads |
| `elicitation` | Ask the user: `multipleChoice`, `confirmation`, `entitySelection` (pick a user, team, workflow), `mcpServerConnection`, `integrationConnection`; may be `blocking` |
| any with `status: discarded` | Remove the part (the model retracted it) |

4. `streamEnd` closes the stream. The final `parts` value is then persisted on the model through a normal sync packet.
   A **rebaser** reconciles streamed parts with the persisted copy by part `id` (`firstDivergingPartIndex`), so the
   handover from live stream to stored data never flickers.
5. Approvals and answers are ordinary mutations. `AiConversation.resolvedElicitationIds` records which questions are
   answered; `AgentActivity` rows with `steer` / `queued` carry user steering.

Why it works: streaming text as editor steps means the same ProseMirror renderer shows live and final output,
mentions and code blocks render while streaming, and the payload is tiny (`insert "…" at pos`).

Local runners: the web app probes a desktop helper on `http://127.0.0.1:<DESKTOP_PORTS>/linear/check-url` (guarded by
the `local-network-access` permission) to open links in the desktop app. A `LocalCodingWorker` model advertises a
machine's model, MCP and skill catalogs so the web UI can dispatch runs to it.

---

## 6. Editor, diffs and collaboration

### 6.1 ProseMirror with a home-grown extension layer

Extensions are classes with `get name()`, `keys()`, schema contributions and plugins. About 105 were found:

- **Nodes**: paragraph, heading, collapsible_heading, collapsible_section, blockquote, callout, bullet_list, ordered_list,
  todo_list (+ items), code_block, table (+ row, cell, header), image, image_group, inline_image, audio, video, file,
  pending_file, embed, entityEmbed, githubCodeEmbed, figma, diagram (+ source), math_block (+ source), insight
  (+ row, column, group), horizontal_rule, date, emoji, title, placeholder, unsupported_block_node / inline_node.
- **Marks**: strong, em, underline, strike, code, link, highlight, inlineComment `{commentId, createdBy, resolved, block}`,
  attribution `{userId, actorType}` (who or which agent wrote a span), citation `{url, entityType, entityId}`,
  word, placeholder.
- **Behaviour**: collaboration, history, issueMention, documentMention, entityMention, codeFileMention,
  mentionHydration, mentionDisplayMode, suggestion_userMentions, emoticons, ligatures, move_lines, nodeMultiSelect,
  trailingNode, trapTab, contentLengthValidator, clipboardCopySerializer.
- **Paste pipeline**: pasteHandler, notionPaste, tsvTablePaste, contentAwareTablePaste, externalImagePaste,
  crossWorkspaceAssetPaste, largeClipboardTextUpload, uploadingMediaClipboard, textFileImport, postPasteBlockSelection.
- **Pull request editor**: pullRequestSuggestion, pullRequestCommentPrompt, pullRequestDescriptionCodeNavigation,
  previewCommentWidgets, markdownPreviewDecorations.

Formatting and slash menus are action lists with the same shape as app actions
(`{id, title, image, shortcut:{mod, shift, key}, markdownShortcut, applicable(state), execute(state, view)}`).
Editor shortcuts come from one table:

```
bold ⌘B · italic ⌘I · underline ⌘U · strikethrough ⌘⇧X · highlight ⌘⇧H · link ⌘K · inlineCode ⌘E
inlineComment ⌘⌥M · nodeToolbar ⌥F10 · nodeMenu ⇧F10 · nodeFullscreen Space/F · askLinear ⌘J · upload ⌘⇧U
bulletList ⌘⇧8 · orderedList ⌘⇧9 · todoList ⌘⇧7
pasteAndMatchStyle / pasteWithoutFormatting: per-browser overrides (Chrome/Brave vs default)
```

A Markdown serializer (`em → *`, `strike → ~~`, tables with row and column spans) is used for copy and for agents.

### 6.2 Collaboration

- Collaborative documents (`DocumentContent`) are **Yjs** docs bound to ProseMirror. There is no Hocuspocus; updates
  travel over the sync socket as `collab` commands with base64 Yjs updates, and `collabSession` `join`/`leave`
  (`readOnly` for viewers).
- The client snapshots state locally, checks `meta.version` before applying a stored state (`wouldCorruptDocument`),
  and can "flatten" history and restart syncing.
- Presence (cursors, who is viewing) uses ephemeral `ephm`/`ephp` maps, not Yjs awareness.
- `DocumentContentRevision`, `DocumentContentHistory` and `DocumentContentAgentCheckpoint` give revision history and
  agent checkpoints (roll back what an agent wrote).
- Comments and issue descriptions without live collaboration apply small edits as ProseMirror transforms
  (`applyUpdate(before, after)`), for example ticking a checklist inside a comment.

### 6.3 Diff viewer

Separate chunks for each diff body (`FileDiffBody`, `ImageDiffBody`, `AudioDiffBody`, `FontDiffBody`, `PdfDiffBody`,
`LazyFileDiffBodies`) plus `CodeReviewDiff`, `DiffChatSidebar` and `InlineCommentThread`. Heavy work is cached in the
`linear-review-cache` IndexedDB (`gitDiff`, `computedDiff` with `cacheVersion`, LRU by `lastAccess`). Diff metadata is
fetched from `GET /vcs/<prId>/metadata/<base>/<head>` and `/changes/<base>/<head>`. `Diff` models record `contentHash`,
`additions`, `deletions`, `truncated`, `hasUnpushedChanges`.

---

## 7. Action manager, hotkeys and command menu

### 7.1 One definition, every surface

An action is a plain object. Field frequency across ~885 definitions shows the real contract:

```ts
type Action = {
  id: string                          // generated or stable ("copyLink")
  name: string | ((ctx) => string)    // "Go to triage issues", or contextual ("Rename…" in a context menu)
  group: ActionGroup                  // Navigation, Issue, View, Help…
  applicable?: (ctx) => boolean       // hidden when false
  disabledReason?: (ctx) => string?   // shown greyed out with a reason
  execute?: (ctx) => void | Promise   // or
  link?: (ctx) => string              // navigation action, opens in a new tab with modifiers
  subActions?: Action[] | (ctx) => Action[]  // nested pickers (Status → Todo / In progress…)
  multiSelectSubActions?: boolean
  selected?: (ctx) => boolean         // check marks in pickers
  keyboardShortcut?: { key: string | string[], mod?, shift?, alt?, ctrl?, runWithInputFocus? }
                      | ((ctx) => …)  // ["g","t"] is a "G then T" sequence
  keywords?: string, keywordsExactMatch?: string[]
  actionVerb?: string                 // "Go", "Set", "Copy" for grouping and phrasing
  image?: ReactNode, detail?, description?
  undoName?: string                   // label of the undo toast and step
  hideInCommandMenu?, hideInMenuRoot?, onlyVisibleThroughSearch?, rankBelowExactMatches?, sortPriority?
  recalculateOnInput?: boolean        // re-run name and applicable as the query changes
  availabilityDuringBootstrap?: …     // usable before sync finishes
  confirmButtonTitle?, confirmButtonType?  // destructive confirmation built in
}
```

The context passed in is rich: `store`, `user`, `organization`, `searchInput`, `isContextualMenu`,
`targetedModelsOfType(Issue)`, `targetedModelsAre(…)`. One "Set status" action therefore works for one focused issue,
a multi-selection, the command menu and a right-click menu.

### 7.2 Registry mechanics

```ts
class ActionRegistry {
  preregisteredActions: Action[]               // global, imported once (workspace scope)
  registeredActions: Map<number, {action, shortcutHandler}>  // added by mounted components
  registerAction(action, handler) → id         // via useActionRegistry hook, removed on unmount
  applicableActions(actions, ctx)              // filter + fuzzy search + custom user shortcuts
  applicableActionsAsync(…)                    // chunked so big lists never block a frame
  actionForKeyboardEvent(keyState, ctx)        // shortcut dispatch, sequences, physical digit keys, AZERTY-safe
  withCustomShortcuts(actions, user)           // user-remapped shortcuts (Settings › Shortcuts)
}
```

- **Sequences** are arrays: `["g","h"]` Go home, `["g","t"]` triage, `["g","a"]` active issues, `["g","s"]`
  preferences, `["n","p"]` new project, `["n","r"]` new release, `["o","s"]` open settings, `["o","b"]` open chat,
  `["w","o"]` open issue in…
- Shortcuts are **skipped while typing** unless `runWithInputFocus: true` (tab management ⌘T, ⌘W…).
- A small set of punctuation keys (`!"#%&/()=+?_<>`) is treated as modifier-less so they work across keyboard layouts.
- Ranking: exact matches first; actions marked `rankBelowExactMatches` yield to exact hits; a `rootAction` link keeps
  sub-actions with their parent.
- The same objects render tooltips (name + shortcut), the keyboard sheet (`AccountShortcutsSettingsPage`), context
  menus (`ContextualMenuActions` chunk) and the ⌘K menu.

---

## 8. Auth, session and security

Cookie **names and flags** observed (values not read into this document):

| Cookie | Scope | Flags | Purpose (inferred from name and use) |
|---|---|---|---|
| `session:<userAccountId>` | `.linear.app` | HttpOnly, Secure, SameSite=Lax | Session per signed-in account. Several can coexist for multi-account |
| `sessionBound:<userAccountId>` | `.linear.app` | HttpOnly, Secure, Lax | Device-bound companion; likely Chrome **DBSC** (short-lived cookie refreshed by a key-bound proof) |
| `uploadsSig:<userAccountId>` | `.linear.app` | HttpOnly, Secure, Lax | Signed access to `uploads.linear.app` assets without bearer tokens in URLs |
| `loggedIn`, `lastUsedLogin` | `.linear.app` | readable by JS | UI hints only (marketing site redirect, last login method) |

- **ApplicationStore v2** (localStorage, mirrored in sessionStorage per tab): `{version, currentUserAccountId,
  currentUserId, userAccounts: {<accountId>: {id, email, service, users[], lockedUsers[], availableOrganizations[],
  lockedOrganizations[]}}}`. It contains no secrets, only which accounts and workspaces exist. The per-tab copy lets
  two tabs use different workspaces at once.
- Every API call sends `useraccount` (which cookie to use), and sync calls add `organization` and `user`. One browser can
  hold several accounts, each with several workspaces, without re-login.
- The bundle derives `csrfToken_<accountId>` keys for flows that need CSRF protection. Login methods:
  `google | email | saml | passkey | appUser` (passkeys via WebAuthn).
- Workspaces live in regional **cells** (`cellName` in the handshake, `region`/`cell` on the organization).
- The app sends a strict CSP, HSTS, `x-frame-options` and `referrer-policy`, and routes Sentry through a first-party tunnel
  (`s.linear.app/tunnel`), likely so ad blockers do not drop crash reports.

---

## 9. Performance and UX engineering

| Technique | How Linear does it |
|---|---|
| Instant reads | Every list reads in-memory MobX models. No spinners for data already in IndexedDB |
| Pre-paint layout | `splashScreenConfig` replays sidebar widths, rail mode and theme colours before JS loads |
| Fonts | `<link rel=preload as=font>` for `InterVariable.woff2?v=4.1`; `font-display: swap`; one variable file for weights 100–900; Berkeley Mono for code; KaTeX fonts on demand; the service worker caches both main fonts |
| Service worker | Caches only `/` and two fonts in `linear-sw-v16`; hashed assets rely on HTTP cache. `install` registers a Static Routing API rule `{requestMode:"navigate"} → race-network-and-fetch-handler`, so navigations race the network against the SW cache. Supports `prefetch` and `evict-runtime-cache` messages; disabled on Firefox |
| Startup resilience | Bounded auto-reload with jitter, a slow-load message after 8 s, a stylesheet-failure flag |
| Code splitting | Three startup tiers; `*ShouldBeLazyLoaded` chunks; route modules preloaded from an inline manifest |
| Virtualisation | react-window lists (`overscanCount` 4–10), `data-virtual-cluster` groups on boards, `data-restore-scroll-*` anchors to restore position |
| Rendering hints | `content-visibility: auto` on heavy editor blocks (math previews); scroll-driven animations; container queries; `:has()` |
| Non-blocking work | `requestIdleCallback` (15 chunks), `scheduler.yield` in one, chunked action filtering (`applicableActionsAsync`) |
| Keyboard modality | Rows carry `data-keyboard-active="true"` for the keyboard cursor, separate from hover. Keyboard focus draws an inset ring (`--row-keyboard-border`); mouse hover only tints. Inputs use `:focus-visible` with `--focus-ring-outline` |
| Hover on touch | Hover-only affordances wrapped in `@media (hover: hover)` |
| Motion | View Transitions for big layout changes (`data-workbench-preview-transition`), all disabled under `prefers-reduced-motion` |
| Icons | Three inline SVG sprite sheets (`data-sprite-set="Base" | "Brands" | "Decorative"`), each icon a `<symbol>` used via `<use>` |
| CSS cascade | `@layer reset, base, app.base, priority1…priority5`; StyleX writes atomic rules into priority layers, so specificity never fights |
| Colour | Themes computed in **LCH** at runtime and written as CSS variables on `<html>` (`--bg-color`, `--bg-sidebar-color`, …) plus `theme-provider-<hash>` classes for nested themes |
| Telemetry cost | Metrics, traces and analytics reuse the open socket instead of extra HTTP requests; sampling is flag-controlled |
| Feature flags | Delivered and patched over the socket (`featureFlagsPatch`), cached in localStorage (`FeatureFlags`, `FeatureFlagsCatalog`) so the first paint already knows them |

---

## 10. How to apply this in Legan

Legan today: React with one immutable store (`app/src/lib/store.js`: `useStore`, `update`, `patch`, `insert`,
`remove`, `uid`), seed data per area (`pages/<area>/data.js`), hash routing, a `useHotkey` hook, cross-area entry points
in `shell/actions.js`, and plain CSS with tokens (`--accent: #288164`). Storybook is the deliverable; the CLI and
ts-packwerk are future work. The plan keeps that shape and grows it in stages, so pages keep working at every step.

### 10.1 Product constants (do not change)

- **Legan logo** (`LeganLogo`) everywhere Linear shows its mark. Linear's own `sidebar-footer-linear-logo` flag is a
  reminder to keep Legan's footer mark too.
- **Work, not Workbench.** Linear's `AgentWorkbenchItem` becomes a **Work item**; the route stays `/workbench` only
  until it is renamed (see 10.6). Follow `design-system/GLOSSARY.md` ("Work … _Avoid_: Workbench").
- **Legan Green `#288164`** stays the single accent. Generate its ramp in LCH like Linear (hover, pressed, subtle bg,
  border, focus ring) from that one value, for light and dark.

### 10.2 Stage 1: a model registry behind the current store API (no network)

Goal: typed entities, indexes and relations without touching page code.

```js
// app/src/lib/models.js
export const models = {
  Issue:   { key: 'issues',   load: 'instant', indexes: ['teamId', 'projectId', 'assigneeId', 'stateId', 'parentId'],
             refs: { team: 'Team', project: 'Project', assignee: 'Member', state: 'Status', parent: 'Issue' } },
  Project: { key: 'projects', load: 'instant', indexes: ['initiativeId', 'leadId'] },
  WorkItem:{ key: 'work',     load: 'instant', indexes: ['runId', 'chatId', 'parentId'] },
  // …
}
```

- Keep `useStore`, `patch`, `insert`, `remove` as the public API. Internally, keep `byId` maps and per-index maps updated
  in `patch`, `insert` and `remove`, so `issuesByTeam(teamId)` is O(1). This fixes the "selector that builds a new array
  loops forever" pitfall for good: selectors return stable index arrays.
- Add `version` per model and a global `schemaHash`, like Linear's store hashing. Later stages use them for migrations.

### 10.3 Stage 2: persistence and the transaction queue (still local)

- Persist each model to an IndexedDB store keyed by `id`, with indexes from the registry (use `idb`; ~1 KB).
  Store `_meta {lastSyncId, schemaHash}` and `_transactions`.
- Route every write through a queue that mirrors Linear's five types:

```js
// app/src/lib/sync/transactions.js
tx.update('Issue', id, { stateId: 'done' })
// 1. apply to memory now (optimistic)  2. record {original, updated} per field
// 3. persist to _transactions          4. send (later: batched GraphQL or REST)
// 5. resolve when the server echo with syncId ≥ N arrives; rollback(original) on error
```

- `patch()` becomes a thin call to `tx.update`, so every page gains undo for free: keep an undo stack of transaction
  groups and label them (`undoName: 'Change status'`). Wire ⌘Z / ⌘⇧Z globally.
- Use client-generated UUIDs for creates so a replayed create is idempotent.
- In Storybook and `?fresh`, a `MemoryTransport` echoes writes with incrementing sync ids, so the full optimistic path
  runs without a backend. `reset()` and `startFresh()` clear IndexedDB.

### 10.4 Stage 3: the sync protocol (when Legan has a backend)

Copy the shape, not the scale:

| Linear | Legan v1 |
|---|---|
| `/sync/bootstrap?type=full&onlyModels=…` | `GET /sync/bootstrap?models=…` streaming NDJSON, one line per model row |
| `/sync/delta?lastSyncId=` | `GET /sync/delta?after=<syncId>` |
| `/sync/batch` partial indexes | Add when a workspace outgrows memory (issue history, comments) |
| Binary msgpack + zstd socket | Start with JSON over one WebSocket; same `cmd` names (`hshk`, `sync`, `ping`, `streamData`, `collab`, `eph*`) so the switch to binary is a codec change |
| `SyncAction {id, modelName, modelId, action:I/U/A/D, data}` | Same four actions first; add `G`/`S` with team-level permissions |
| GraphQL batched mutations | One `POST /sync/mutate` taking `[{type, model, id, changes}]` and returning `lastSyncId` |

- Coordinate tabs with `navigator.locks.request('legan-bootstrap')` and `BroadcastChannel('legan-sync')` so one tab
  owns the socket and the others mirror it. Linear likely keeps a socket per tab; Legan can start leaner.
- Server ordering rule: every committed change gets a monotonically increasing `syncId` per workspace. Everything else
  depends on it.

### 10.5 Stage 4: the central ActionManager

Replace the scattered `useHotkey` calls and `shell/actions.js` with one registry, keeping both as adapters while migrating.

```js
// app/src/lib/actions/registry.js
export function defineAction(a) { return a }   // {id, name, group, keywords, shortcut, applicable, selected, execute, subActions, undoName}

export const setStatus = defineAction({
  id: 'issue.setStatus', name: 'Change status…', group: 'Issue', keywords: 'state workflow',
  shortcut: { key: 's' },
  applicable: ctx => ctx.targets('Issue').length > 0,
  subActions: ctx => STATUSES.map(st => ({
    id: `issue.setStatus.${st.id}`, name: st.name, image: <StatusIcon status={st.id} />,
    selected: c => c.targets('Issue').every(i => i.status === st.id),
    execute: c => c.tx.group('Change status', () => c.targets('Issue').forEach(i => c.tx.update('Issue', i.id, { status: st.id }))),
  })),
})

export const goToWork = defineAction({ id: 'nav.work', name: 'Go to Work', group: 'Navigate', shortcut: { key: ['g', 'w'] }, link: () => '#/work' })
```

- `ActionProvider` holds global actions; `useActions([...])` registers screen-scoped ones on mount (Linear's
  `useActionRegistry`).
- `ctx` = `{ store, user, route, targets(type), isContextMenu, query }`. Focus and selection set the targets, so the
  same action serves a row, a multi-selection, a board card and the issue page.
- Renderers read the same list: `CommandMenu` (⌘K, with `subActions` as nested pages), `ContextMenu` (right-click),
  `Tooltip` (name + `Kbd`), the shortcut sheet (`?`), and menu rows (`Menu` items already support icon, shortcut,
  checked and submenu).
- One keydown listener resolves shortcuts: sequences with a 1 s window, skipped inside inputs unless `allowInInput`.
  The existing `useHotkey` key grammar (`'g i'`, `'mod+k'`) maps directly onto `shortcut`.
- Later: user-remappable shortcuts (`withCustomShortcuts`) and a `disabledReason` shown in menus.

### 10.6 Work (agent) architecture for Legan

Map Linear's agent models onto Legan's glossary (Run = "one instance of Legan working"):

| Linear | Legan (proposed) | Notes |
|---|---|---|
| AgentWorkbenchItem | **Work item** | Row in Work: `attention ∈ working, needsInput, failed, ready, idle`, pinned, snoozed, done, read, folders |
| AiConversation | **Chat** | The thread behind a Work item ("Chat" mode pill) |
| AiConversationTurn | **Turn** | `role user/assistant/event`, `status`, streamed `parts` |
| AgentSession | **Run** | Already in the glossary. Status `pending, active, awaitingInput, complete, error` |
| AgentActivity | **Run step** | Thought, action, question, steer, queued follow-up |
| CodingEnvironment / CodingAgentSandbox | **Environment** / sandbox | "Code" mode pill and environment selector |
| LocalCodingWorker | **Local worker** | Future: runs on the user's machine |
| Diff | **Change** | The diff card in Reviews and Work |
| WorkflowDefinition / LoopExecution | **Automation** / Run | Already in the glossary |

Add these to `app/src/pages/GLOSSARY.md` before using the names in code.

Streaming plan:

1. `parts` is a field on `Turn`, typed as `text | reasoning | toolCall | widget | elicitation`, each with a stable `id`.
2. Live updates arrive as events reduced into `parts` (`text`, `textDelta`, `toolCall`, `elicitation`,
   `status: discarded`). Store the reducer next to the model so Storybook can replay a recorded run from a fixture.
3. Represent text as the same document JSON the Legan editor renders, so live and final output share one renderer.
   If Legan adopts ProseMirror, ship deltas as Steps like Linear; until then, append-only text deltas are enough.
4. Questions (`elicitation`) render as inline cards with options, and answering is an ordinary transaction. A
   `blocking` question sets the Work item to `needsInput` so it rises in the list.
5. Resume with a cursor: the subscriber keeps the last event index and re-subscribes with it after a reconnect.

### 10.7 Editor

- Adopt **ProseMirror** (directly or through Tiptap) for documents, issue descriptions, comments and the Work composer,
  with one extension registry. Start with: paragraph, headings, lists, todo list, code block (lowlight, lazy),
  callout, link, mentions (people, issues, documents), inline comments, attachments, slash menu, markdown shortcuts,
  undo/redo.
- Formatting and slash menus are **actions** (same shape as 10.5), so ⌘B appears in the toolbar tooltip, the slash menu
  and the shortcut sheet from one definition.
- Add an `attribution` mark (`userId`, `actorType: user | agent`) from day one. It lets Legan show what the agent wrote
  and roll it back.
- Collaborative documents: Yjs + y-prosemirror over the same sync socket (`collab` commands), later. Presence uses
  ephemeral messages, not the document.

### 10.8 Styling and design-system fit

- Keep plain CSS + tokens for now (it matches the Storybook deliverable). Borrow Linear's cascade discipline:
  `@layer reset, tokens, ds, app;` so component CSS never needs specificity hacks.
- If Legan moves to atomic CSS later, StyleX is what Linear migrated to (the `sc2sx-*` class names are leftovers of a
  styled-components → StyleX codemod). It is a large change and not needed now.
- Generate accent ramps in LCH from `#288164`; expose `--accent`, `--accent-hover`, `--accent-subtle`, `--focus-ring`.
- Keyboard modality: put `data-keyboard-active` on the focused list row (inset ring in Legan Green), and keep hover as a
  tint only. Use `:focus-visible` for controls. Wrap hover-reveal affordances in `@media (hover: hover)`.
- Icons: one inline SVG sprite per set, injected once, `<svg><use href="#Icon-Name"/></svg>`. `registerIcons` can emit
  `<symbol>` elements instead of per-instance SVG strings.

### 10.9 Performance checklist for Legan

1. Preload Inter Variable (`<link rel=preload as=font type=font/woff2 crossorigin>`), `font-display: swap`.
2. Save sidebar width, rail state and theme to localStorage and apply them in an inline script before React mounts.
3. Virtualise lists over ~100 rows (react-window or TanStack Virtual), overscan 4–10, and restore scroll per route.
4. `content-visibility: auto` with `contain-intrinsic-size` on long document blocks and board columns.
5. Lazy-load heavy surfaces (diff viewer, charts, code highlighting, KaTeX/Mermaid) and name such chunks clearly.
6. Do expensive filtering in idle chunks (`requestIdleCallback` or `scheduler.yield`) so ⌘K stays responsive.
7. Treat the network as confirmation only: never block an interaction on a request.

### 10.10 Order of work

| Step | Deliverable | Touches |
|---|---|---|
| 1 | Model registry + indexes behind `store.js` | `lib/store.js`, new `lib/models.js` |
| 2 | ActionManager + CommandMenu/ContextMenu/shortcut sheet reading it; adapters for `useHotkey` and `actions.js` | `lib/actions/`, shell, design-system `Menu`/`Tooltip` |
| 3 | Transaction queue with undo/redo and `MemoryTransport` | `lib/sync/` |
| 4 | IndexedDB persistence + `_transactions` replay | `lib/sync/idb.js` |
| 5 | Work item / Chat / Turn / Run models with a recorded-run fixture streaming `parts` in Storybook | `pages/assist` (or the Work area), seed data |
| 6 | ProseMirror editor with attribution marks | `pages/workspace/documents/` |
| 7 | Real sync server (bootstrap, delta, socket) | future backend; out of the current Storybook build |

Steps 1–5 fit the current Storybook-only deliverable because they need no server.

---

## Appendix A. Capture facts

- Release `linear@1.100104.0`; protocol version 3; client database min version 64; IndexedDB `indexVersion` 45.
- Warm start: 948 requests, 926 hashed assets from disk cache, 1 delta request (6 packets covering a range of 57,313 sync ids,
  most of them for other users or teams), 2 `/sync/batch` partial loads (IssueLabel workspace labels, PullRequestPendingReview for one PR).
- `client-api.linear.app` served over HTTP/3; static assets over HTTP/2 from Cloudflare.
- Feature flags seen over the socket include `workbench` (on), `diff-review-agent` (on), `diffs-review-agent-ui` (on),
  `agent-comment-thread-suggested-response` (on), `project-agent` (off), `agent-personal-memory` (off),
  `workbench-overview` (off), `split-layout` (off).

## Appendix B. Method and safety

- Fresh tab in the isolated profile; Network, Page and Runtime domains only; `Browser.close` at the end.
- Captured bodies and frames were redacted (JWT patterns, token- and secret-named fields) before being written to scratch
  files under `/tmp`. Cookie inspection recorded names, flags and value lengths only.
- No clicks, no navigation beyond the app's own start route, no mutations.
