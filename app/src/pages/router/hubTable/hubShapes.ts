export type Silence = 'asleep' | 'restarted' | 'not_running' | 'no_internet' | 'not_heard'

export type OnStretch = { from: string; to: string | null; ended: Silence | null }

export type OnTimes = { since: string; computer: OnStretch[]; hub: OnStretch[] }

export type HeldState = 'ready' | 'limit' | 'ended' | 'changed' | 'refused' | 'disconnected' | 'off' | 'missing' | 'not_ready' | 'unknown'

export type HeldWindow = { name: string; leftPercent: number; resetsAt: string | null; reportedAt: string }

export type HeldAccount = {
  id: string
  kind: 'subscription' | 'key' | 'local'
  agent: string | null
  name: string
  plan?: string | null
  source: string | null
  state: HeldState
  windows: HeldWindow[]
}
