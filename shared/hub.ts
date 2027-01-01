import type { AgentId } from './agents.ts'
import type { AiKind } from './router.ts'

export type HubForm = 'anthropic' | 'responses'

export type HubServes = { form: HubForm | 'chat'; kind: 'key' | 'local' }

export type HubAccount = HubServes & { id: string; label: string; on: boolean }

export type HubRefusalReason = 'other_user' | 'tagged' | 'subnet_router' | 'not_found' | 'tailscale_off' | 'other_device' | 'removed_on_hub' | 'too_old' | 'windows_hub'

export type HubRefusal = { by: 'caller' | 'hub'; reason: HubRefusalReason }

export type HubJoinState = 'asked' | 'offered' | 'joined' | 'refused'

export type HubCaller = { join: string; machine: string; name: string; state: HubJoinState; refusal: HubRefusal | null; lastUsedAt: string | null }

export type HubAllowed = { id: string; name: string }

export type HubAsk = { agent: AgentId; accounts: { account: string; label: string }[]; work: AiKind[] }

export type HubLimit = { tokens: { max: number; per: 'day' | 'week' } | null; requests: number | null }

export type HubGuest = {
  id: string
  by: 'code' | 'command'
  name: string | null
  computer: string | null
  lastUsedAt: string | null
  limit?: HubLimit | null
  used: { tokens: number; until: string } | null
  reached: boolean
}

export type HubUse = { id: string; machine: string; mark: string; name: string | null; state: 'answers' | 'refused' | 'silent'; forms: HubServes[]; limited: { until: string } | null }

export type Hub = { id: string; machine: string; on: boolean; address: string; version: string | null; accounts: HubAccount[]; callers: HubCaller[]; allowed?: HubAllowed[]; asks?: HubAsk[]; leftOut?: string[]; guests?: (HubGuest & { removed: boolean; wanted?: { limit: HubLimit | null } })[]; guestsEnd?: true }

export type HubReport = {
  address: string
  version: string | null
  accounts: HubAccount[]
  callers: { join: string; lastUsedAt: string | null; refused: HubRefusalReason | null }[]
  allowed?: HubAllowed[]
  guests?: (HubGuest & { change: string | null; before?: string[] })[]
}

type HubWantedJoin = { id: string; hub: { name: string; address: string }; state: HubJoinState; hash: string | null }

export type HubWanted = {
  rev: string
  callers: { join: string; name: string; hash: string; address: string; state: HubJoinState }[]
  removed?: string[]
  limits?: { guest: string; change: string; limit: HubLimit | null; was: (HubLimit | null)[] }[]
  join: HubWantedJoin | null
  next?: HubWantedJoin & { go: boolean }
  leaving?: string[]
  off?: { request: string; turn: number | null }
}

export type HubCount = {
  model: string
  kind: string | null
  fresh: number
  cached: number
  written: number
  output: number
  requests: number
  notCounted: number
}

export type HubTotal = HubCount & { caller: string; account: string }

export type HubUsageWeek = {
  from: string
  first: string | null
  callers: { id: string; machine: string | null; name: string | null; former?: true }[]
  accounts: { id: string; name: string | null }[]
  rows: (HubTotal & { day: string })[]
}

export type HubSource = `${AgentId}/hub/${string}`

export type HubUsedWeek = {
  from: string
  first: string | null
  hubs: { id: string; name: string | null }[]
  rows: (HubCount & { day: string; hub: string })[]
}
