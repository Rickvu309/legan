export type HeldState = 'ready' | 'limit' | 'paused' | 'ended' | 'expired' | 'changed' | 'refused' | 'disconnected' | 'off' | 'missing' | 'not_ready' | 'unknown'

export type HeldWindow = { name: string; leftPercent: number; resetsAt: string | null; reportedAt: string; someModels?: true }

export type HeldAccount = {
  id: string
  kind: 'subscription' | 'key' | 'local'
  agent: string | null
  name: string
  who: string | null
  plan: string | null
  source: string | null
  alsoOn: string[]
  renews: 'sign_in' | 'key'
  state: HeldState
  windows: HeldWindow[]
}

export type HubHolds = { accounts: HeldAccount[]; shares: boolean }
