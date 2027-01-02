export type HubPowerAction = 'hub_on' | 'hub_off' | 'hub_restart'

export type StaysOnAction = 'keep_awake' | 'start_after_restart'

export type HubAction = HubPowerAction | StaysOnAction

export type HubRunnerReason =
  | 'not_connected' | 'revoked' | 'legan_unreachable' | 'legan_refused' | 'not_open' | 'windows'
  | 'no_tailscale' | 'waits_for_tailscale' | 'tailscale_off' | 'port_taken' | 'no_free_port' | 'no_start_time'
  | 'another_legan' | 'no_systemd' | 'service_refused' | 'stuck' | 'earlier_ending' | 'not_listening' | 'not_running'
  | 'still_stopping' | 'codes_kept' | 'is_off' | 'turned_off' | 'turned_on_since' | 'busy' | 'needs_password' | 'not_changed' | 'not_known' | 'failed'

export type HubReason = HubRunnerReason | 'no_answer'

export type HubRequest = { id: string; machineId: string; action: HubAction; state: 'asked' | 'working' | 'done' | 'failed'; reason: HubReason | null; askedAt: string; kept?: true }

export type HubNotAsked = 'not_open' | 'windows' | 'offline' | 'too_old'

export type HubRequests = { not: HubNotAsked | null; requests: HubRequest[] }
