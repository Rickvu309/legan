import type { AgentId, RunState } from './agents.ts'
import type { Block } from './documents.ts'

export type SpecKind = 'requirement' | 'blueprint'

export type Criterion = { id: string; text: string }

export type SpecPin = { id: string; revision: number }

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

export type Requirement = FactoryRecord & {
  criteria: Criterion[]
  revision: number | null
  revisionMark: string | null
}

export type Blueprint = FactoryRecord & {
  requirements: string[]
  revision: number | null
  revisionMark: string | null
  approved: ApprovedRevision | null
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
}

export type SpecRevisionContent = SpecRevision & { body: Block[] }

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

export type WorkOrder = FactoryRecord & {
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
}

export type ChangedFile = {
  path: string
  from?: string
  change: 'added' | 'modified' | 'deleted' | 'renamed'
  added: number | null
  removed: number | null
}

export type WorkEvidence = {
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
}

export type PullRequest = { url: string; number: number; title: string; branch: string; head: string; state: 'open' | 'merged' | 'closed'; seenAt: string }

export type WorkFeedback = { attempt: number; note: string; unmet: string[] }

export type WorkSpec =
  | {
    action: 'build'
    order: string
    key: string
    attempt: number
    title: string
    repository: string
    from: string | null
    account: string
    proxy: WorkProxy | null
    acceptUnchanged?: true
    branch?: string
  }
  | {
    action: 'deliver'
    order: string
    key: string
    attempt: number
    repository: string
    branch: string
    base: string
    head: string
    title: string
    body: string
    pullRequest: number | null
  }

export type WorkProxy = { machine: string; address: string | null; grant: string }

export type WorkFailure =
  | 'factory_off'
  | 'proxy_unreachable'
  | 'proxy_off'
  | 'grant_refused'
  | 'account_expired'
  | 'account_signed_out'
  | 'account_changed'
  | 'account_disconnected'
  | 'machine_revoked'
  | 'machine_offline'
  | 'machine_paused'
  | 'machine_unsupported'
  | 'runner_outdated'
  | 'agent_missing'
  | 'agent_outdated'
  | 'proxy_version'
  | 'proxy_busy'
  | 'proxy_cut'
  | 'tree_too_large'
  | 'repo_missing'
  | 'fetch_failed'
  | 'repo_unclean'
  | 'repo_unsupported'
  | 'timed_out'
  | 'sandbox_unavailable'
  | 'no_changes'
  | 'patch_refused'
  | 'push_refused'
  | 'gh_missing'
  | 'gh_signed_out'
  | 'pull_request_refused'
  | 'pull_request_closed'
  | 'branch_moved'
  | 'commit_missing'
  | 'not_github'
  | 'github_unreachable'

export type WorkBuiltOn = { attempt: number; how: 'commit' | 'summary' }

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
  feedback: WorkFeedback[]
  builtOn: WorkBuiltOn | null
  evidence: WorkEvidence | null
  summary: string | null
  error: string | null
  reason: WorkFailure | string | null
  review: string | null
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
  | { kind: 'unseen'; files: string[] }
  | { kind: 'changes' }
  | { kind: 'criterion'; id: string; text: string; verdict: Exclude<CriterionVerdict['verdict'], 'met'> | null }

export type WorkReview = {
  id: string
  order: string
  attempt: string
  n: number
  decision: 'accepted' | 'changes_requested'
  findings: ReviewFinding[]
  note: string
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

export type WorkDelivery = {
  id: string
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
}

export type MachineRepository = {
  key: string
  name: string
  defaultBranch: string | null
  host: 'github' | 'other'
  checks: { name: string; command: string; online?: boolean }[]
  problem?: string
}

export type MachineProxy = { address: string; name: string | null }

export type AgentAccountState = 'ready' | 'signed_out' | 'expired' | 'changed' | 'disconnected' | 'unknown'

export type DetectedAccount = {
  agent: AgentId
  method: string
  plan: string | null
  label: string
  fingerprint: string | null
  expiresAt: string | null
}

export type AgentAccount = {
  id: string
  machine: string
  agent: AgentId
  method: string
  plan: string | null
  label: string
  person?: string | null
  state: AgentAccountState
  connectedAt: string | null
  checkedAt: string | null
  expiresAt: string | null
}
