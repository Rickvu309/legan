import type { AgentId } from './agents.ts'

export type HubForm = 'anthropic' | 'responses'

export type HubAccount = { id: string; label: string; kind: 'key' | 'local'; form: HubForm; on: boolean }

export type HubRefusalReason = 'other_user' | 'tagged' | 'subnet_router' | 'not_found' | 'tailscale_off' | 'other_device' | 'removed_on_hub' | 'too_old' | 'windows_hub'

export type HubRefusal = { by: 'caller' | 'hub'; reason: HubRefusalReason }

export type HubJoinState = 'asked' | 'offered' | 'joined' | 'refused'

export type HubCaller = { join: string; machine: string; name: string; state: HubJoinState; refusal: HubRefusal | null; lastUsedAt: string | null }

export type Hub = { id: string; machine: string; on: boolean; address: string; version: string | null; accounts: HubAccount[]; callers: HubCaller[] }

export type HubReport = {
  address: string
  version: string | null
  accounts: HubAccount[]
  callers: { join: string; lastUsedAt: string | null; refused: HubRefusalReason | null }[]
}

export type HubWanted = {
  rev: string
  callers: { join: string; name: string; hash: string; address: string; state: HubJoinState }[]
  join: { id: string; hub: { name: string; address: string }; state: HubJoinState; hash: string | null } | null
}

export type HubTotal = {
  caller: string
  account: string
  model: string
  kind: string | null
  fresh: number
  cached: number
  written: number
  output: number
  requests: number
  notCounted: number
}

export type HubUsageWeek = {
  from: string
  first: string | null
  callers: { id: string; machine: string | null; name: string | null }[]
  accounts: { id: string; name: string | null }[]
  rows: (HubTotal & { day: string })[]
}

export type HubSource = `${AgentId}/hub/${string}`
