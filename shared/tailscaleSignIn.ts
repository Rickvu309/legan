import type { HubNotAsked } from './hubRequests.ts'

export type TailscaleFound = 'running' | 'missing' | 'stopped' | 'signed_out' | 'ended' | 'needs_approval' | 'unreadable'

export type SignInRunnerReason =
  | 'not_installed' | 'not_open' | 'unreadable' | 'other_server' | 'own_settings' | 'not_allowed'
  | 'did_not_start' | 'no_link' | 'odd_link' | 'needs_approval' | 'not_approved' | 'failed'

export type SignInReason = SignInRunnerReason | 'no_answer'

export type SignInStep = 'asked' | 'needs_rights' | 'link' | 'joined' | 'failed'

export type TailscaleSignIn = { step: SignInStep; reason: SignInReason | null; askedAt: string; endsAt: string | null }

export type TailscaleLink = { link: string; livesMs: number }

export type TailscaleOnComputer = {
  not: HubNotAsked | null
  tailscale: TailscaleFound | null
  network: 'same' | 'other' | 'unknown' | null
  recent: boolean
  signIn: TailscaleSignIn | null
}
