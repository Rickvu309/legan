import type { AgentId, PlanLimit, RunMove, RunState } from './agents.ts'
import type { Block } from './documents.ts'
import type { PriorityId } from './org.ts'
import type { ByOrder } from './router.ts'
import type { AgentSignature, IssueFile, IssueFilter } from './work.ts'

export type SpecKind = 'requirement' | 'blueprint'

export type Criterion = { id: string; text: string }

export type SpecPin = { id: string; revision: number }

export type AgentStep = { by: string; agent: AgentSignature }

export type ApprovedRevision = { revision: number; at: string; by: string; requirements: SpecPin[] }

type FactoryRecord = {
  id: string
  key: string
  project: string
  title: string
  body: Block[]
  createdAt: string
  updatedAt?: string
  archivedAt?: string | null
}

export type RequirementSection = 'overview' | 'features'

export type BlueprintSection = 'containers' | 'components' | 'features'

type TreePlace<S extends string> = { section?: S; parent?: string | null; order?: number }

export type Requirement = FactoryRecord & TreePlace<RequirementSection> & {
  criteria: Criterion[]
  revision: number | null
  revisionMark: string | null
}

export type FileMark = 'there' | 'new' | 'not_found'

export type FilesRead = { repository: string; commit: string; files: { path: string; mark: FileMark }[] }

export type Blueprint = FactoryRecord & TreePlace<BlueprintSection> & {
  requirements: string[]
  revision: number | null
  revisionMark: string | null
  approved: ApprovedRevision | null
  read?: FilesRead
}

export type SpecRevision = {
  id: string
  kind: SpecKind
  of: string
  key: string
  project: string
  n: number
  title: string
  criteria: Criterion[]
  requirements: SpecPin[]
  mark: string
  at: string
  by: string
  cause: 'approved' | 'pinned' | 'proposal'
  files?: { fileId: string }[]
}

export type SpecRevisionContent = SpecRevision & { body: Block[] }

export type SpecVersionReason = 'saved' | 'before' | 'suggestion' | 'undo' | 'restore'

export type SpecTextPlace = { version: number } | { revision: number }

export type SpecVersion = {
  n: number
  title: string
  mark: string
  reason: SpecVersionReason
  by: string
  session: string | null
  restoredFrom: SpecTextPlace | null
  revision: number | null
  openedAt: string
  at: string
}

export type SpecVersionContent = SpecVersion & { body: Block[]; criteria: Criterion[] }

export type SpecVersionPage = { versions: SpecVersion[]; before: number | null }

export type SpecRestored = { status: 'restored' | 'unchanged'; version: SpecVersion | null }

export type WorkOrderStage =
  | 'draft'
  | 'ready'
  | 'queued'
  | 'running'
  | 'needs_input'
  | 'failed'
  | 'review'
  | 'changes_requested'
  | 'accepted'
  | 'delivering'
  | 'delivery_failed'
  | 'delivered'
  | 'closed'
  | 'canceled'

export type WorkPins = { blueprint: SpecPin; requirements: SpecPin[]; at: string }

export type WorkTarget = {
  machine: string
  machineName: string
  account: string
  accountLabel: string
  accountMachine: string
  accountMachineName: string
  agent: AgentId
  model: string | null
}

export type WorkOrderType = 'build' | 'fix' | 'requirements' | 'blueprint' | 'other'

type Planning = {
  priority?: PriorityId
  assignee?: string | null
  phase?: string | null
  labels?: string[]
  type?: WorkOrderType
  parent?: string | null
  blockedBy?: string[]
  order?: number
}

export type OrderSource = { attempt: string; finding: number }

export type KnownCases = { cases: string[]; how: 'included' | 'read' }

export type LineReason =
  | { kind: 'merge'; orders: string[] }
  | { kind: 'not_merged'; order: string; target?: string }
  | { kind: 'unseen'; orders: string[] }
  | { kind: 'reviews'; count: number }
  | { kind: 'refused'; reason: string; text: string }

export type WorkLine = { press: string; at: string; why: LineReason }

export type IssueChoice = { number: number; title: string; cut: boolean }
export type IssueWords = { author: string; text: string; cut: boolean }
export type GitHubIssue = IssueChoice & IssueWords & { repository: string; url: string; readAt: string; comments: IssueWords[]; omitted: number }
export type IssueRead = { choices: IssueChoice[]; omitted: number } | { issue: GitHubIssue }

export type WorkOrder = FactoryRecord & Planning & {
  githubIssue?: GitHubIssue
  outOfScope: string
  criteria: Criterion[]
  ready: boolean
  canceledAt?: string | null
  repository: string | null
  target: Pick<WorkTarget, 'machine' | 'account' | 'model'> | null
  pins: WorkPins | null
  stage: WorkOrderStage
  attempts: number
  latestAttempt: string | null
  acceptedAttempt: string | null
  latestDelivery: string | null
  continuesResolution?: boolean
  from?: OrderSource | null
  tests?: KnownCases
  line?: WorkLine | null
  lineEnded?: LineReason | null
  fits?: OrderFits | null
}

export type CheckStatus = 'passed' | 'failed' | 'timed_out' | 'not_run'

export type WorkCheck = {
  name: string
  command: string
  status: CheckStatus
  exitCode: number | null
  durationMs: number | null
  log: string | null
  reason?: string
  before?: 'failed' | 'passed' | 'not_run'
  beforeNote?: string
  online?: true
  waits?: true
}

export type TouchedFile = { path: string; how: 'added' | 'changed' | 'deleted' | 'switched_off' | 'decides' }

export type WithoutChange = { result: 'fail' | 'pass' | 'none' | 'not_run'; log: string | null; note?: string }

export type SaidPlace = { path: string; found: boolean; words?: string }

export type SaidCriterion = { id: string; claim: 'done' | 'not_done' | 'not_sure'; places: SaidPlace[] }

export type SaidDecision = { chose: string; instead: string; why: string; path: SaidPlace | null }

export type WorkSaid = { criteria: SaidCriterion[]; decisions: SaidDecision[]; differs: string[]; notRun: string[]; missing: string[]; alsoFound: string[]; short?: ShortSaid }

export type ShortSaid = { texts?: number; places?: number }

export type SaidByNumber = Omit<WorkSaid, 'criteria'> & { criteria: (Omit<SaidCriterion, 'id'> & { n: number })[] }

export type FitsUnknown = 'not_fetched' | 'git_old' | 'too_slow' | 'history' | 'failed' | 'gone'

export type WorkFits = { branch: string } & (
  | { answer: 'yes'; commit: string; at: string }
  | { answer: 'no'; commit: string; at: string; files: string[]; more?: number }
  | { answer: 'unknown'; why: FitsUnknown; commit?: string; at?: string }
)

export type AskedResult = { order: string; key: string; attempt: number; commit: string; with?: string[] }

export type PairFits = { answer: 'yes' } | { answer: 'no'; files: string[]; more?: number } | { answer: 'unknown'; why: FitsUnknown }

export type ComparedPair = PairFits & { key: string; at: string }

export type OtherFits = PairFits & { order: string; attempt: string; head: string; at: string }

export type ComparedResult = AskedResult & { fits: WorkFits; others?: ComparedPair[] }

export type FitsWait = 'factory_access_lost' | 'runner_outdated' | 'machine_revoked' | 'shared_compare' | 'too_many' | 'branch_moved' | 'not_fetched' | 'failed'

export type OrderFits = { attempt: string; head: string; main: WorkFits | null; old?: { since: string; merged?: string; why?: FitsWait }; others?: OtherFits[]; wait?: FitsWait }

export type ChangedFile = {
  path: string
  from?: string
  change: 'added' | 'modified' | 'deleted' | 'renamed'
  added: number | null
  removed: number | null
}

export type LeftOut = { files?: number; unseen?: number; touched?: number; packages?: number }

export type PageShot = { file: string; width: number; height: number; marks: (number | null)[]; cut?: true }

export type PageShots = { before?: PageShot; after?: PageShot }

export type PagePictures = { path: string; wide: PageShots; phone: PageShots; same?: true; unbuilt?: true; stuck?: true; late?: true; empty?: true; outside?: true }

export type NoPictures = 'no_page' | 'no_browser' | 'no_mac_browser' | 'no_sandbox' | 'not_here' | 'not_served' | 'same' | 'failed'

export type WorkPages = { shown: PagePictures[]; more?: number; used?: string } | { none: NoPictures; used?: string; said?: string }

export type WorkEvidence = {
  conflicts?: string[]
  resolution?: { versions: string; sides: ('pull' | 'target' | 'both')[]; target: string; empty: boolean }
  repository: string
  base: string
  head: string | null
  branch: string
  files: ChangedFile[]
  patch: string | null
  patchTruncated: boolean
  redacted: boolean
  unchanged?: true
  checks: WorkCheck[]
  touched?: TouchedFile[]
  without?: WithoutChange
  fits?: WorkFits
  packages?: { changed: string[] }
  patchWhole?: true
  since?: { patch: string | null; files: number; cut?: true }
  left?: LeftOut
  unread?: { files: string[]; more?: number }
  pages?: WorkPages
  again?: { at: string; install: WorkCheck | null }
}

export type ShownChecks = { checks: { command: string; online: boolean }[]; install: string | null }

export type CheckPress = {
  run: string
  startedBy?: AgentStep
  at: string
  state: 'running' | 'done' | 'failed'
  install: boolean
  reason: WorkFailure | string | null
  error: string | null
}

export type PullChecks =
  | { state: 'none' }
  | { state: 'unreadable' }
  | { state: 'passed' | 'failed' | 'waiting'; passed: number; failed: number; waiting: number; failing: { name: string; url?: string }[] }

export type PullStart = { number: number; head: string; target?: string; resolve?: true }

export type PullOptions = { draft?: true; target?: string; reviewers?: string[] }

export type PullRequest = {
  target?: string
  otherBranch?: true
  unasked?: string[]
  unconfirmed?: string[]
  targetChanged?: true
  url: string
  number: number
  title: string
  branch: string
  head: string
  state: 'open' | 'merged' | 'closed'
  seenAt: string
  lost?: true
  draft?: true
  merge?: 'clean' | 'conflicts' | 'unknown'
  review?: 'approved' | 'changes_requested' | 'required' | 'none'
  checks?: PullChecks
  pushed?: string
  comments?: string[]
  commentsRead?: string
}

export type WorkAnswer = { attempt: number; question: string; answer: string; withNextBuild?: true }

export type ReviewPicture = { fileId: string; name: string }

export type WorkFeedback = { attempt: number; note: string; unmet: string[]; pictures?: ReviewPicture[] }

export type WorkCode = { attempt: number; commit: string; branch: string; machine?: string; computer: string; other?: true; unfinished?: true; prompt?: string }

export type WorkUnfinished = { commit: string; files?: number; left?: number; finished?: true; until: string } | { why: string; left?: number; there?: true }

export type WorkCodeStart = { how: 'commit' | 'summary'; from?: 'here' | 'computer'; why?: string }

export type WorkSpec =
  | { action: 'issues'; order: null; key: null; attempt: null; repository: string; query: string | number }
  | {
    action: 'build'
    order: string
    key: string
    attempt: number
    title: string
    repository: string
    from?: string | null
    account: string
    proxy: WorkProxy | null
    byOrder?: ByOrder
    noneWith?: string
    modelChosen?: true
    acceptUnchanged?: true
    branch?: string
    code?: WorkCode
    onto?: PullStart
    resumed?: { run: string; githubKept?: number; waits?: { since: string | null; seen: string | null }; why?: string; some?: true }
  }
  | {
    action: 'deliver'
    options?: PullOptions
    order: string
    key: string
    attempt: number
    repository: string
    branch: string
    base: string
    head: string
    acceptedHead?: string
    title: string
    body: string
    pullRequest: number | null
    needsTarget?: true
    quiet?: true
    onto?: PullStart
  }
  | {
    action: 'checks'
    order: string | null
    key: string | null
    attempt: number | null
    repository: string
    commit: string | null
    install: boolean
    online: boolean
    shown?: ShownChecks
  }
  | {
    action: 'test'
    order: string
    key: string
    attempt: number
    testRun: string
    repository: string
    commit: string
    cases: string[]
    account: string
    proxy: WorkProxy | null
  }
  | {
    action: 'compare'
    order: null
    key: null
    attempt: null
    repository: string
    results: AskedResult[]
    quiet: true
  }
  | {
    action: 'feedback'
    order: string
    key: string
    attempt: number
    repository: string
    pullRequest: number
  }

export type WorkProxy = { machine: string; address: string | null; grant: string }

export type WorkFailure =
  | 'shared_account'
  | 'shared_addresses'
  | 'shared_agent'
  | 'shared_code'
  | 'shared_platform'
  | 'shared_sandbox'
  | 'shared_session'
  | 'shared_update'
  | 'shared_work'
  | 'shared_workflows'
  | 'factory_access_lost'
  | 'factory_off'
  | 'build_not_open'
  | 'proxy_unreachable'
  | 'proxy_off'
  | 'grant_refused'
  | 'account_expired'
  | 'not_your_source'
  | 'source_missing'
  | 'source_refused'
  | 'source_managed'
  | 'account_signed_out'
  | 'account_changed'
  | 'account_unasked'
  | 'account_unnamed'
  | 'account_disconnected'
  | 'account_folder'
  | 'account_not_lent'
  | 'personal_plan'
  | 'computer_folder'
  | 'hub_off'
  | 'hub_limit'
  | 'hub_left'
  | 'hub_refused'
  | 'hub_no_account'
  | 'hub_outdated'
  | 'hub_account_refused'
  | 'machine_revoked'
  | 'machine_offline'
  | 'machine_paused'
  | 'machine_unsupported'
  | 'runner_outdated'
  | 'runner_outdated_for_agent'
  | 'agent_missing'
  | 'agent_outdated'
  | 'agent_signed_out'
  | 'agent_not_for_builds'
  | 'model'
  | 'conversation_too_long'
  | 'source_unreachable'
  | 'proxy_version'
  | 'proxy_busy'
  | 'proxy_cut'
  | 'tree_too_large'
  | 'repo_missing'
  | 'fetch_failed'
  | 'install_failed'
  | 'repo_unclean'
  | 'repo_unsupported'
  | 'timed_out'
  | 'sandbox_unavailable'
  | 'no_changes'
  | 'no_conflicts'
  | 'target_rewritten'
  | 'patch_refused'
  | 'change_holds_key'
  | 'push_refused'
  | 'gh_missing'
  | 'gh_signed_out'
  | 'pull_request_refused'
  | 'pull_request_closed'
  | 'branch_moved'
  | 'pull_request_moved'
  | 'commit_missing'
  | 'unfinished_not_here'
  | 'checks_changed'
  | 'not_github'
  | 'github_unreachable'

export type WorkHold = { id: string; waits: 'reset' | 'trial' | 'go_on'; resetsAt: string | null }

export type WorkBuiltOn = { attempt: number; how: 'commit' | 'summary'; computer?: string; coming?: true; why?: string; unfinished?: true; noReport?: true }

export type PictureFrom = 'change_request' | 'blueprint' | 'requirement' | 'work_order' | 'feedback'

export type PictureLeft = 'missing' | 'not_picture' | 'too_large' | 'too_many' | 'agent' | 'runner' | 'elsewhere'

export type AttemptPicture = {
  from: PictureFrom
  key: string
  where: string
  alt: string
  name: string
  fileId?: string
  width?: number
  height?: number
  left?: PictureLeft
}

export type WorkAttempt = {
  id: string
  order: string
  project: string
  n: number
  run: string
  session: string
  state: RunState
  title: string
  outOfScope: string
  criteria: Criterion[]
  pins: WorkPins
  target: WorkTarget
  repository: string
  checks: { name: string; command: string }[]
  github?: { review: string; count: number; left: number }[]
  feedback: WorkFeedback[]
  answers?: WorkAnswer[]
  startedBefore?: string[]
  pictures?: AttemptPicture[]
  builtOn: WorkBuiltOn | null
  onto?: PullStart
  evidence: WorkEvidence | null
  said?: WorkSaid
  summary: string | null
  error: string | null
  reason: WorkFailure | string | null
  limit?: PlanLimit | null
  hold?: WorkHold
  review: string | null
  press?: CheckPress
  unfinished?: WorkUnfinished
  startedBy?: AgentStep
  resumed?: { why: string; some?: true }
  moving?: RunMove
  startedAt: string
  endedAt: string | null
}

export type WorkAttemptContent = WorkAttempt & { body: Block[] }

export type CriterionVerdict = { id: string; verdict: 'met' | 'unmet' | 'unclear'; note?: string }

export type ReviewFinding = 'defect' | 'changed_understanding' | 'lesson'

export type ReviewGap =
  | { kind: 'redacted' }
  | { kind: 'evidence' }
  | { kind: 'checks' }
  | { kind: 'check'; name: string; status: Exclude<CheckStatus, 'passed'>; reason?: string }
  | { kind: 'check_doubt'; name: string; reason: string }
  | { kind: 'weak_tests' }
  | { kind: 'unseen'; files: string[]; more?: number }
  | { kind: 'unread_tests'; files: string[]; more?: number }
  | { kind: 'changes' }
  | { kind: 'criterion'; id: string; text: string; verdict: Exclude<CriterionVerdict['verdict'], 'met'> | null }

export type WorkReview = {
  id: string
  project?: string
  order: string
  attempt: string
  n: number
  decision: 'accepted' | 'changes_requested'
  githubCount?: number
  findings: ReviewFinding[]
  note: string
  pictures?: ReviewPicture[]
  criteria: CriterionVerdict[]
  unproved: ReviewGap[]
  proposal: string | null
  guidance: string | null
  at: string
  by: string
}

export type SpecProposal = {
  id: string
  project: string
  kind: SpecKind
  of: string
  from: number
  title: string
  body: Block[]
  criteria: Criterion[]
  why: string
  order: string
  attempt: string
  state: 'proposed' | 'accepted' | 'dismissed'
  revision: number | null
  at: string
  decidedAt: string | null
}

export type GuidanceNote = {
  id: string
  project: string
  text: string
  order: string
  attempt: string
  review: string
  state: 'proposed' | 'kept' | 'dismissed'
  at: string
  decidedAt: string | null
}

export type FeedbackComment = {
  id: string
  kind: 'line' | 'review' | 'general'
  author: string
  bot?: true
  role: 'member' | 'other'
  path?: string
  line?: number
  outdated?: true
  state?: 'changes_requested' | 'commented' | 'approved'
  text: string
  cut?: true
  url: string
  at: string
}

export type FeedbackCheck = {
  name: string
  url?: string
  step?: string
  log?: string
  why?: 'not_readable' | 'not_actions' | 'expired'
  cut?: true
}

export type FeedbackPick = { run: string; ids: string[] }

export type FeedbackRead = { feedback?: PullFeedback; problem?: string; waiting?: string }

export type PullFeedback = {
  headUnverified?: true
  number: number
  head: string
  readAt: string
  comments: FeedbackComment[]
  checks: FeedbackCheck[]
  more?: { comments?: number; checks?: number }
  unread?: ('comments' | 'checks')[]
}

export type WorkDelivery = {
  options?: PullOptions
  id: string
  project?: string
  order: string
  attempt: string
  n: number
  run: string
  state: 'queued' | 'delivering' | 'delivered' | 'failed'
  repository: string
  branch: string
  head: string
  pullRequest: PullRequest | null
  error: string | null
  reason: WorkFailure | string | null
  startedAt: string
  endedAt: string | null
  unseen?: { at: string; reason: WorkFailure | string; error: string }
}

export type CheckedCommit = { commit: string; branch?: string; install: WorkCheck | null; checks: WorkCheck[] }

export type CheckTry = {
  id: string
  machine: string
  repository: string
  run: string
  state: 'running' | 'done' | 'failed'
  reason: WorkFailure | string | null
  error: string | null
  commit: string | null
  branch?: string
  at: string
  install: WorkCheck | null
  checks: WorkCheck[]
}

export type MachineRepository = {
  key: string
  name: string
  defaultBranch: string | null
  host: 'github' | 'other'
  install?: string
  tests?: string[]
  env?: string[]
  checks: { name: string; command: string; online?: boolean }[]
  problem?: string
}

export type MachineProxy = { address: string; name: string | null }

export type NetworkFacts = {
  tailscale: 'running' | 'missing' | 'stopped' | 'signed_out' | 'needs_approval' | 'unreadable'
  keyExpiresAt: string | null
  blocksIncoming: boolean | null
  mark: string | null
  sharing: boolean
  addresses?: AddressPlace[]
}

export type AddressPlace = { id: string; rev: number; on: 'this' | 'device' | 'none' | 'unknown' | 'network'; open: boolean | null }

export type AddressCheck = { state: 'checking' | 'answers' | 'fails' | 'late'; text: string; at: string | null }

export type AddressState = { source: string; text: string | null; warning: string | null; mayCheck: boolean; check: AddressCheck | null }

export type AddressStates = { addresses: AddressState[] }

export type OtherReason =
  | 'not_open' | 'windows' | 'offline' | 'paused' | 'runner_outdated' | 'not_reported'
  | 'tailscale_missing' | 'tailscale_stopped' | 'tailscale_key_expired' | 'tailscale_signed_out' | 'tailscale_needs_approval' | 'tailscale_unreadable'
  | 'blocks_incoming' | 'sharing_off' | 'no_address' | 'no_account' | 'two_networks'
  | 'hub_off' | 'hub_removed' | 'hub_refused' | 'hub_waiting' | 'hub_no_account'

export type OtherComputer = { id: string; name: string; seenAt: string | null; reason: OtherReason | null; on: 'this' | 'other' | 'both' | null; text: string; warning: string | null; connection?: OtherConnection }

export type ConnectionCheck = { state: 'checking' | 'reachable' | 'fails' | 'unsure'; text: string; at: string | null; newest: boolean }

export type OtherConnection = { mayCheck: boolean; text: string | null; check: ConnectionCheck | null }

export type TailscaleSignInEnd = { endsAt: string | null }

export type OtherComputers = { others: OtherComputer[]; hub: OtherComputer | null; signIn?: TailscaleSignInEnd | null }

export type MachineGitHub = { host: 'github.com'; state: 'signed_in' | 'signed_out' | 'no_cli' }

export type AgentAccountState = 'ready' | 'signed_out' | 'expired' | 'changed' | 'disconnected' | 'unknown'

export type DetectedAccount = {
  agent: AgentId
  method: string
  plan: string | null
  label: string
  fingerprint: string | null
  mark?: string | null
  address?: AccountAddress | null
  expiresAt: string | null
  refused?: boolean | undefined
}
export type AccountAddress = { host: string; custom: boolean }

export type AgentAccount = {
  id: string
  machine: string
  agent: AgentId
  method: string
  plan: string | null
  label: string
  person?: string | null
  source?: string
  address?: AccountAddress | null
  whose?: 'team' | 'organization' | 'unclear'
  state: AgentAccountState
  connectedAt: string | null
  checkedAt: string | null
  expiresAt: string | null
}

export type PlanWindow = { window: string; used: number; resetsAt: string | null; reportedAt: string; reached?: boolean }

export type PlansLeft = { plans: { source: string; windows: PlanWindow[] }[] }

export type FactoryRecordKind = SpecKind | 'workOrder' | 'testCase' | 'testRun' | 'feedback' | 'theme'

export type FactoryLink = { kind: FactoryRecordKind; id: string }

export type FactoryPhase = {
  id: string
  project: string
  name: string
  start: string | null
  end: string | null
  order: number
  archivedAt?: string | null
}

export type TestStep = { id: string; action: string; expected: string }

export type CriterionLink = { requirement: string; criterion: string }

export type ProofKind = 'command' | 'picture' | 'person'

export type CaseCheck = CriterionLink & { text: string }

export type TestCase = FactoryRecord & {
  preconditions: string
  steps: TestStep[]
  requirement: string | null
  criterion: string | null
  also?: CriterionLink | null
  proof?: ProofKind
  labels: string[]
}

export type TestStatus = 'untested' | 'passed' | 'failed' | 'blocked' | 'skipped'

export type TestFile = { fileId: string; name: string; size: number }

export type TestedText = { title: string; preconditions: string; steps: TestStep[]; criterion?: string | null; also?: string | null }

export type AgentCheck = { run: string; command: string; expected: string; exitCode: number | null; log: string | null; durationMs: number | null }

export type TestResult = {
  id: string
  project: string
  run: string
  case: string
  status: TestStatus
  step: string | null
  note: string
  files: TestFile[]
  tested: TestedText
  workOrder?: string | null
  after?: string[]
  undoes?: string
  agent?: AgentCheck
  confirms?: string
  recordedAt: string
  at?: string
  by?: string
}

export type TestPlanItem = { case: string; command: string; expected: string; why?: string }

export type RanCase = { case: string; command: string; exitCode: number | null; durationMs: number | null; log: string | null; blocked: string | null }

export type RanTests = { plan: TestPlanItem[]; ran: RanCase[] }

export type TestAgentRun = {
  run: string
  state: 'queued' | 'planning' | 'running' | 'stopping' | 'ended' | 'stopped' | 'failed'
  machineName: string
  cases: string[]
  plan: TestPlanItem[] | null
  reason: string | null
  note?: string | undefined
  startedAt: string
  endedAt: string | null
}

export type TestRun = FactoryRecord & {
  cases: string[]
  attempt: string | null
  workOrder?: string | null
  agentRun?: TestAgentRun | null
  completedAt: string | null
  completedBy?: string | null
}

export type FeedbackStatus = 'new' | 'planned' | 'done' | 'dismissed'

export type FeedbackType = 'bug' | 'request' | 'question' | 'praise' | 'other'

export type Feedback = FactoryRecord & {
  type: FeedbackType
  status: FeedbackStatus
  source: string
  from: string
  receivedAt: string
  theme: string | null
  quote?: string | null
  labels: string[]
  files: IssueFile[]
  requirements?: string[]
  workOrders?: string[]
}

export type FeedbackTheme = FactoryRecord & {
  type: FeedbackType
  status: FeedbackStatus
  statusAt?: string
  priority: PriorityId
  assignee: string | null
  labels: string[]
  requirements: string[]
  workOrders: string[]
}

export type FactoryCommentMessage = { id: string; by: string; text: string; at: string; editedAt?: string | null; agent?: true }

export type FactoryComment = {
  id: string
  project: string
  on: FactoryLink
  quote: { block: string; text: string; start: number } | null
  messages: FactoryCommentMessage[]
  resolvedAt: string | null
  resolvedBy: string | null
  createdAt: string
}

export type FactoryKind = 'requirement' | 'blueprint' | 'workOrder' | 'testCase'

export type SuggestionState = 'open' | 'accepted' | 'rejected' | 'withdrawn'

export type SuggestedChange = { id: string; state: SuggestionState; decidedAt: string | null } & (
  | { part: 'title'; before: string; after: string }
  | { part: 'body'; before: Block | null; after: Block | null; follows: string | null }
  | { part: 'criteria'; before: Criterion | null; after: Criterion | null; follows: string | null }
)

export type SuggestedRecord = {
  title: string
  body: Block[]
  criteria: Criterion[]
  section?: string
  parent?: string | null
  requirements?: string[]
  blueprint?: string
  blueprintRevision?: number
  outOfScope?: string
  blockedBy?: string[]
  checks?: CaseCheck[]
  proof?: ProofKind
  preconditions?: string
  steps?: TestStep[]
}

export type DecideAsk = { suggestion: string; changes?: string[]; seen?: string }

export type DecideResult = {
  decision: string
  suggestion: string
  change: string | null
  outcome: 'accepted' | 'rejected' | 'stale' | 'blocked'
  record: { kind: FactoryKind; id: string; key: string } | null
  message: string | null
}

export type FactorySuggestion = {
  id: string
  project: string
  session: string
  run: string
  kind: FactoryKind
  of: string | null
  why: string
  state: SuggestionState
  changes: SuggestedChange[]
  record: SuggestedRecord | null
  tests?: KnownCases
  read?: FilesRead
  made: string | null
  at: string
  updatedAt: string
  decidedAt: string | null
}

export type ListLayout = { order?: string[]; hidden?: string[]; widths?: Record<string, number> }

export type KeptViews<V> = { now?: V; using?: string | null; saved?: { id: string; name: string; view: V }[] }

export type WorkOrderGrouping = 'phase' | 'stage' | 'priority' | 'assignee' | 'blueprint' | 'label' | 'none'

export type WorkOrderSort = 'manual' | 'key' | 'name' | 'stage' | 'priority' | 'assignee' | 'phase' | 'type' | 'created' | 'updated'

export type WorkOrdersView = {
  show: 'table' | 'board' | 'roadmap'
  group: WorkOrderGrouping
  sort: WorkOrderSort
  direction: 'asc' | 'desc'
  children: boolean
  columns: ListLayout
  filters: IssueFilter[]
  closed: string[]
}

export type KeptList = {
  group: string
  sort: string
  direction: 'asc' | 'desc'
  columns: ListLayout
  filters: Record<string, string[]>
  closed: string[]
}

export type FeedbackView = KeptList

export type FactoryViews = {
  testCases?: Record<string, KeptList>
  testRuns?: Record<string, KeptList>
  workOrders?: Record<string, KeptViews<WorkOrdersView>>
  feedback?: Record<string, FeedbackView>
  feedbackThemes?: Record<string, FeedbackView>
}
