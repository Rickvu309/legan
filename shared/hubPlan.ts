import type { AgentId } from './agents.ts'
import type { HubRefusalReason } from './hub.ts'
import type { HubReason } from './hubRequests.ts'

export type HubPlanLeftOut = 'windows' | 'paused' | 'too_old' | 'other_hub' | 'teammates_hub' | 'removed'

export type HubPlanBlocked = 'tailscale_stopped' | 'tailscale_unreadable' | 'two_networks' | 'paused' | HubRefusalReason

export type HubPlanState = 'needs_tailscale' | 'needs_approval' | 'joining' | 'joined' | 'blocked' | 'left_out'

export type HubPlanHubState = 'needs_tailscale' | 'needs_approval' | 'turning_on' | 'on' | 'off' | 'blocked'

export type HubPlanComputer = { machine: string; state: HubPlanState; reason: HubPlanLeftOut | HubPlanBlocked | null }

export type HubPlanHub = { machine: string; state: HubPlanHubState; reason: 'paused' | 'too_old' | 'blocks_incoming' | 'tailscale_stopped' | 'tailscale_unreadable' | HubReason | null }

export type HubPlanMissing = {
  agent: AgentId
  kind: 'account' | 'subscription'
  reason: 'absent' | 'costs'
  account: string | null
  label: string | null
  pair: string | null
  to: { account: string; label: string } | null
  also?: { account: string; label: string }[]
  by: ('setting' | 'order' | 'waiting' | 'new')[]
}

export type HubPlanPair = { to: string; also?: string[]; paid: { at: string } | null }

export type HubPlanFrom = {
  machine: string
  state: 'on' | 'turning_off' | 'waits' | 'off' | 'blocked'
  reason: HubReason | 'too_old' | null
  go: boolean
  endedAt: string | null
  stays: boolean
  accounts: Record<string, HubPlanPair>
  missing: HubPlanMissing[]
  jobs: string[]
  teammates: number
}

export type HubPlan = { id: string; hub: HubPlanHub; computers: HubPlanComputer[]; from?: HubPlanFrom; press: number; askedAt: string; endsAt: string | null }

export type HubPlanBefore = Pick<HubPlan, 'hub' | 'computers' | 'from'>
