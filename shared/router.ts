import type { AgentId, QueuedCause } from './agents.ts'
import type { PersonRole } from './org.ts'

export type ComputerAudienceFacts = {
  workspace: string
  kind: 'person' | 'team' | 'workspace'
  team: Record<string, unknown> | null
  roles: Readonly<Record<string, PersonRole | 'Owner'>>
}

export type WorkKind = 'chat' | 'document' | 'message' | 'thread' | 'factory_chat' | 'build' | 'test' | 'delivery' | 'checks'

export type ComputersPages = { task: 'Router'; factory: 'Settings, Computers' }

export type AiKind = Exclude<WorkKind, 'delivery' | 'checks'>

export type SourceReason = 'picked' | 'your_setting' | 'default_agent' | 'continues' | 'sent_by_hand' | 'built_here'

export type ComputerReason = 'picked' | 'your_default' | 'holds_conversation' | 'has_repository' | 'same_source' | 'built_here'

export type HubBecause = 'no_sign_in' | 'no_sign_in_there'

export type SourcePick = ({ source: string; account?: string | undefined; pickedAccount?: true; agent?: AgentId } | { source?: null; pickedAccount?: undefined; agent: AgentId }) & { model?: string | null; usualModel?: boolean; machine?: string | null; chosen?: true }

export type SourceState = 'ready' | 'offline' | 'paused' | 'agent_missing' | 'agent_not_ready' | 'agent_outdated' | 'runner_outdated' | 'windows' | 'signed_out' | 'expired' | 'changed' | 'disconnected' | 'hub_off' | 'hub_limit' | 'source_removed' | 'source_off' | 'sources_off' | 'key_refused' | 'company_settings'

export type OwnSourceKind = 'key' | 'local'

export type AiSource = {
  id: string
  machine: string
  agent: AgentId
  name: string
  kind: OwnSourceKind
  host: string
  model: string | null
  source: string
  state: 'ready' | 'off' | 'key_refused' | 'company_settings'
}

export type SourcePlace = {
  source: string
  own: string
  agent: AgentId
  label: string
  machine: string
  machineName: string
  owner: string
  audience?: ComputerAudienceFacts
  credential?: 'personal' | 'key' | 'local'
  state: SourceState
  buildState?: SourceState
  on: boolean
  unmarked?: boolean
  unchecked?: true
  needsCommand?: true
  unnamed?: 'account' | 'key' | 'team' | 'organization' | 'unclear'
  version?: string | null
  models?: string[]
  shares: boolean
  hub?: string
  hubRuns?: 'key' | 'local'
  guest?: true
  off?: true
  custom?: { kind: OwnSourceKind; model: string | null }
  account?: string
  rev?: number
  costs?: boolean
  asks?: true
}

export type SourceComputer = { id: string; name: string; owner: string; audience?: ComputerAudienceFacts; os?: string; commands?: boolean | null; runnerVersion?: string | null; sharedLinux?: boolean | null; sharedAgentVersions?: Readonly<Record<string, string | null>>; state: 'ready' | 'offline' | 'paused'; repositories: readonly string[]; checking?: readonly AgentId[]; signedOut?: readonly AgentId[] }

export type OrderPaid = { at: string; rev?: number }

export type OrderEntry = { source: string; account?: string; paid?: OrderPaid }

export type AccountOrder = Partial<Record<AgentId, OrderEntry[]>>

export type SkippedAccount = { source: string; account?: string; until: string }

export type ByOrder = { skipped: SkippedAccount[]; until?: string; anew?: true; without?: string; unpaid?: string; others?: true }

export type NextAccount = { source: string; account?: string; label: string; state: SourceState; costs: boolean; model: string | null }

export type OrderAccount = { source: string; account?: string; agent: AgentId; label: string; computers: string[]; state: SourceState; costs: boolean; rev?: number; restsUntil: string | null }

export type OrderAccounts = { accounts: OrderAccount[] }

export type SourceSetting = { agent: AgentId; source: string | null; model: string | null; machine?: string | undefined }

export type SourceFacts = { places: readonly SourcePlace[]; computers: readonly SourceComputer[] }

export type SourceRoutes = Partial<Record<AiKind, SourceSetting>>

export type SourceAnswer = {
  chosen: { agent: AgentId | null; source: string | null; label: string | null; model: string | null; machine: string | null; account: string | null; reason: SourceReason; because: ComputerReason | null; hubBecause?: HubBecause; hubAccount?: string; pickedAccount?: true; brought?: true; modelChosen?: true; order?: ByOrder } | null
  waiting: { cause: QueuedCause; text: string } | null
  refused: { reason: string; text: string; machine: string | null; account: string | null } | null
  next?: NextAccount
  noneWith?: string
}

export type RunChoice = { kind: WorkKind; source: string | null; label: string | null; reason: SourceReason | null; computer: ComputerReason | null; hubBecause?: HubBecause; modelChosen?: true; order?: ByOrder; noneWith?: string }
