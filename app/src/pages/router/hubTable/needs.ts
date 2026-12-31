import type { HubPowerAction, HubReason, TailscaleOnComputer } from '../../../../../shared/index.ts'
import type { HubView, Mark } from '../hubFacts.ts'
import type { Power } from '../hubRequests.ts'
import { blocksJoining, signInView, type SignInOn } from '../tailscaleSignIn.ts'
import { INSTALL } from './words.ts'

export const SEE = 'See what to do'

export type Need = { label: string; line: string; short: Mark; act?: string }

type Asked = TailscaleOnComputer | null | undefined

export const SHORT: Partial<Record<NonNullable<TailscaleOnComputer['tailscale']>, string>> = {
  missing: 'Tailscale isn’t installed', stopped: 'Tailscale is off', signed_out: 'Signed out of Tailscale', ended: 'Tailscale sign-in ended', needs_approval: 'Waits for an admin',
}

export function needOf(state: Asked, on: SignInOn): Need | null {
  if (!state?.tailscale || on.computer?.status !== 'online' || !blocksJoining(state, on.name)) return null
  const view = signInView(state, on)
  return view && { label: view.label, line: view.lines[0] ?? '', short: view.mark ?? { tone: 'pending', label: SHORT[state.tailscale] ?? view.label }, ...(state.tailscale === 'missing' && { act: INSTALL }) }
}

export const needText = ({ label, line }: Need): string => [`${label}.`, line].filter(Boolean).join(' ')

const FOR_TAILSCALE: ReadonlySet<HubReason> = new Set(['no_tailscale', 'waits_for_tailscale', 'tailscale_off'])

export const failureText = (problem: string | null, reason: HubReason | null | undefined, state: Asked, name: string): string | null =>
  problem && reason && FOR_TAILSCALE.has(reason) && state?.tailscale === 'running' ? `The hub didn’t turn on, because Tailscale wasn’t ready on ${name}. It’s ready now.` : problem

export const ENDED = 'This setup is over.'

const STOPPED = 'You asked to turn this hub off, so the setup doesn’t go on by itself.'

export type Top = { text: string; alert: boolean; does: 'see' | 'again' | 'turn_on' | null; goOn?: boolean; main: boolean }

export type TopAsk = { state: HubView['state']; turning: HubPowerAction | null; need: Need | null; problem: string | null; failed: Power['failed']; text: string | null; goesOn?: boolean; stopped?: boolean }

export function topOf({ state, turning, need, problem, failed, text, goesOn = false, stopped = false }: TopAsk): Top | null {
  const off = state === 'off'
  if (need && !turning && state !== 'offline') return { text: needText(need), alert: true, does: 'see', main: true }
  if (stopped && !turning && state !== 'offline') return { text: [problem, STOPPED].filter(Boolean).join(' '), alert: !!problem, does: failed ? 'again' : null, goOn: true, main: true }
  const turnsOn = off && !goesOn ? 'turn_on' : null
  if (problem && !turning && state !== 'offline') return { text: problem, alert: true, does: goesOn ? null : failed ? 'again' : turnsOn, main: off && !goesOn }
  return text ? { text, alert: false, does: turnsOn, main: turnsOn !== null } : null
}

export function leadOf(state: Asked, name: string): { title: string; text: string } {
  const [first, title] = state?.tailscale === 'missing' || state?.tailscale === 'signed_out' ? [true, 'Sign in to Tailscale'] : [false, state?.tailscale === 'ended' ? 'Sign in to Tailscale again' : `Connect ${name} to Tailscale`]
  return { title, text: first ? `The first sign-in makes your private network, with ${name} on it. It belongs to you, not to Legan.` : 'Your computers meet on your own Tailscale network. It belongs to you, not to Legan.' }
}

export type Moves = { moved: () => void; mark: () => () => boolean }

export function countMoves(): Moves {
  let n = 0
  return {
    moved: () => { n++ },
    mark: () => {
      const at = n
      return () => at === n
    },
  }
}
