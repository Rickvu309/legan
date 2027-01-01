import type { StaysOnAction } from './hubRequests.ts'

export type StaysOnWhy =
  | 'kept_by_hub' | 'without_hub' | 'own_desktop' | 'idle' | 'on_battery' | 'login_screen' | 'other_desktop'
  | 'at_sign_in' | 'hub_off' | 'encrypted' | 'filevault' | 'automatic_login' | 'by_hand'
  | 'offline' | 'sign_in_ends' | 'sign_in_ended' | 'signed_out' | 'tailscale_off'
  | 'unreadable' | 'not_reported' | 'too_old'

export type StaysOnFix = StaysOnAction | 'mac_never_sleeps' | 'stop_sleep' | 'keep_signed_in'

export type StaysOnLine = { state: 'yes' | 'no' | 'unknown'; why: StaysOnWhy | null; fix: StaysOnFix | null }

export type StaysOnFacts = { sleep: StaysOnLine; restart: StaysOnLine; power: StaysOnLine; battery: boolean | null }

export type StaysOn = StaysOnFacts & { signIn: StaysOnLine; signInEndsAt: string | null; sleptAt: string | null; changes: boolean }
