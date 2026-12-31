import type { HubRefusalReason } from './hub.ts'
import type { HubReason } from './hubRequests.ts'

export type HubPlanLeftOut = 'windows' | 'paused' | 'too_old' | 'other_hub' | 'teammates_hub' | 'removed'

export type HubPlanBlocked = 'tailscale_stopped' | 'tailscale_unreadable' | 'two_networks' | HubRefusalReason

export type HubPlanState = 'needs_tailscale' | 'needs_approval' | 'joining' | 'joined' | 'blocked' | 'left_out'

export type HubPlanHubState = 'needs_tailscale' | 'needs_approval' | 'turning_on' | 'on' | 'off' | 'blocked'

export type HubPlanComputer = { machine: string; state: HubPlanState; reason: HubPlanLeftOut | HubPlanBlocked | null }

export type HubPlanHub = { machine: string; state: HubPlanHubState; reason: 'paused' | 'too_old' | 'blocks_incoming' | 'tailscale_stopped' | 'tailscale_unreadable' | HubReason | null }

export type HubPlan = { id: string; hub: HubPlanHub; computers: HubPlanComputer[]; press: number; askedAt: string; endsAt: string }

export type HubPlanBefore = Pick<HubPlan, 'hub' | 'computers'>
