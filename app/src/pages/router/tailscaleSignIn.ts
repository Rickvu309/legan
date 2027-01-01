import type { Computer, SignInReason, TailscaleFound, TailscaleOnComputer } from '../../../../shared/index.ts'
import { howItUpdates } from '../../lib/updates/updates.ts'
import type { Mark } from './hubFacts.ts'
import { isMac } from './hubRequests.ts'

export const MACHINES_PAGE = 'https://login.tailscale.com/admin/machines'
export const DOWNLOAD_PAGE = 'https://tailscale.com/download'
export const RIGHTS_COMMAND = 'sudo tailscale set --operator=$USER'
export const RIGHTS_BACK = 'sudo tailscale set --operator='

const SIGN_IN_PAGE = /^https:\/\/login\.tailscale\.com\/a\/[A-Za-z0-9_-]{6,128}$/
const LONG_NAME = 24

export const isSignInPage = (link: unknown): link is string => typeof link === 'string' && SIGN_IN_PAGE.test(link)

export type SignInDoes = 'install' | 'ask' | 'open' | 'machines'

export type SignInAct = { does: SignInDoes; words: string; label: string; wait: string | null; confirm: boolean }

export type SignInView = { label: string; lines: string[]; problem: string | null; mark: Mark | null; command: { run: string; after: string; back: string } | null; act: SignInAct | null }

export type SignInOn = { name: string; hub?: string | undefined; computer: (Pick<Computer, 'status'> & Partial<Pick<Computer, 'os' | 'notTaken' | 'updateCommand'>>) | undefined }

type Found = Exclude<TailscaleFound, 'running'>

export const SIGN_IN_TEXT: Record<SignInReason, (name: string) => string> = {
  not_installed: name => `Tailscale isn’t installed on ${name} yet. Install it, and this page continues on its own.`,
  not_open: name => `Tailscale doesn’t answer on ${name}. Open Tailscale there, answer what it asks, then try again.`,
  unreadable: name => `Legan on ${name} couldn’t read how Tailscale is set, so it changed nothing. Sign in on ${name} itself.`,
  other_server: name => `${name} gets its Tailscale network from another server, so Legan leaves it alone. Sign in on ${name} itself.`,
  own_settings: name => `Tailscale on ${name} has settings of its own, and a sign-in from here could reset them. Legan changed nothing. Sign in on ${name} itself.`,
  not_allowed: name => `Legan on ${name} has no right to start Tailscale’s sign-in. Try again, and this page shows what to run there once.`,
  did_not_start: name => `Tailscale didn’t start on ${name}. Open Tailscale there, then try again.`,
  no_link: name => `Tailscale on ${name} gave no link to approve. Check its internet connection, then try again.`,
  odd_link: name => `Tailscale on ${name} gave a link that isn’t for Tailscale’s own sign-in page, so Legan doesn’t open it. Sign in on ${name} itself.`,
  needs_approval: name => `An administrator of the Tailscale network must let ${name} in first.`,
  not_approved: name => `Nobody approved ${name} in 10 minutes, so it isn’t connected. Try again for a new link.`,
  failed: name => `The sign-in on ${name} didn’t work. Try again.`,
  no_answer: name => `${name} didn’t answer. Check that it’s awake and connected to the internet, then try again.`,
}

export const MAC_ASKS = 'Allow what macOS asks there. It asks only once, after Tailscale is installed.'

export const waitsForMac = (tailscale: TailscaleFound | null | undefined, os: string | null | undefined): boolean => tailscale === 'unreadable' && isMac(os ?? '')

const MAC_UNREADABLE = (name: string): string => `Tailscale on ${name} didn’t answer Legan, so nothing changed. Open Tailscale there, allow what macOS asks, then try again.`

const ONLY_WHILE: Partial<Record<SignInReason, Found>> = { not_installed: 'missing', did_not_start: 'stopped', needs_approval: 'needs_approval' }

export const PLAN = 'Tailscale’s free plan is for non-commercial use. Work needs a paid plan.'
const UPDATES = 'If you turned off Tailscale’s automatic updates there, they go back to your network’s default.'

const approve = (name: string): string => name.length > LONG_NAME ? 'Approve' : `Approve ${name}`

const ROWS: Record<Found, (name: string) => { label: string; lines: string[]; act: Omit<SignInAct, 'wait' | 'confirm'> | null }> = {
  missing: name => ({
    label: `Install Tailscale on ${name}`, lines: ['Your computers reach each other over Tailscale.', 'This page continues once it’s installed.'],
    act: { does: 'install', words: 'Install', label: `Install Tailscale on ${name}` },
  }),
  stopped: name => ({
    label: `Start Tailscale on ${name}`, lines: ['It’s installed, but it’s off.'],
    act: { does: 'ask', words: 'Start Tailscale', label: `Start Tailscale on ${name}` },
  }),
  signed_out: name => ({
    label: `Sign ${name} in to Tailscale`, lines: ['You approve it on Tailscale’s own page. Use the same Tailscale account for all your computers.', PLAN, UPDATES],
    act: { does: 'ask', words: approve(name), label: `Approve ${name}` },
  }),
  ended: name => ({
    label: `Sign ${name} in to Tailscale again`, lines: ['Its Tailscale sign-in has ended, so your other computers can’t reach it.', UPDATES],
    act: { does: 'ask', words: approve(name), label: `Approve ${name}` },
  }),
  needs_approval: name => ({
    label: `${name} waits for an administrator`, lines: [`An administrator of the Tailscale network must let ${name} in, on Tailscale’s page.`],
    act: { does: 'machines', words: 'Open Tailscale', label: `Open Tailscale to let ${name} in` },
  }),
  unreadable: name => ({ label: `Legan can’t read Tailscale on ${name}`, lines: [`Check on ${name} that Tailscale is open and isn’t waiting for an answer.`], act: null }),
}

const MAC_ROW = (name: string): ReturnType<typeof ROWS.unreadable> => ({ label: `Open Tailscale on ${name}`, lines: [MAC_ASKS, 'This page continues on its own.'], act: null })

const pending = (label: string): Mark => ({ tone: 'pending', label })

function goingOn({ signIn, tailscale, recent }: TailscaleOnComputer, name: string): SignInView | null {
  const starts = tailscale === 'stopped'
  switch (signIn?.step) {
    case 'asked': return {
      label: starts ? `Starting Tailscale on ${name}` : `Getting the link for ${name}`, lines: [starts ? 'This takes a moment.' : 'This takes a moment. Then you open Tailscale’s page from here.'], problem: null,
      mark: pending(starts ? 'Starting…' : 'Getting the link…'), command: null,
      act: { does: 'ask', words: starts ? 'Start Tailscale' : approve(name), label: starts ? `Start Tailscale on ${name}` : `Approve ${name}`, wait: starts ? 'Starting…' : 'Getting the link…', confirm: false },
    }
    case 'needs_rights': return {
      label: `Run this once on ${name}`, lines: [`Without it, Legan may not start Tailscale’s sign-in on ${name}. It asks for the password of that computer.`, 'This page continues on its own.'], problem: null,
      mark: pending('Waiting…'), act: null,
      command: { run: RIGHTS_COMMAND, after: `From then on, your user on ${name} can control Tailscale there without that password. To take that back, run`, back: RIGHTS_BACK },
    }
    case 'link': return {
      label: `Approve ${name} on Tailscale’s page`, problem: null, mark: pending('Waits for you'), command: null,
      lines: [`Whoever approves ${name} adds it to their own network, so do it yourself. The link works for 10 minutes.`, PLAN],
      act: { does: 'open', words: 'Open Tailscale', label: `Open Tailscale to approve ${name}`, wait: null, confirm: !recent },
    }
    default: return null
  }
}

function whenRunning({ network, signIn }: TailscaleOnComputer, name: string, hub: string | undefined): SignInView | null {
  if (network === 'other') return {
    label: `${name} joined another Tailscale network`, problem: null, mark: { tone: 'error', label: 'Other network' }, command: null, act: null,
    lines: [`It can’t reach ${hub ?? 'the hub'} from there. Sign out of Tailscale on ${name} itself, because Legan never does that. Then approve it here with the account of ${hub ?? 'the hub'}.`],
  }
  return signIn?.step !== 'joined' ? null : { label: `${name} is connected to Tailscale`, lines: network === 'unknown' ? [`Legan couldn’t compare its network with the one of ${hub ?? 'the hub'}. Both must use the same Tailscale account.`] : [], problem: null, mark: { tone: 'review', label: 'Connected' }, command: null, act: null }
}

export function signInView(state: TailscaleOnComputer | null | undefined, on: SignInOn): SignInView | null {
  if (!state?.tailscale || state.not === 'not_open' || state.not === 'windows') return null
  const { name, hub, computer } = on
  const { tailscale, not, recent, signIn } = state
  if (tailscale === 'running') return whenRunning(state, name, hub)
  const going = tailscale === 'needs_approval' ? null : goingOn(state, name)
  if (going) return going
  const row = { ...(waitsForMac(tailscale, computer?.os) ? MAC_ROW : ROWS[tailscale])(name), problem: null, mark: null, command: null }
  if (row.act?.does !== 'ask') return { ...row, act: row.act && { ...row.act, wait: null, confirm: false } }
  if (not === 'too_old') return { ...row, act: null, lines: [...row.lines.filter(line => line !== UPDATES), `Do this on ${name} itself. Legan there needs an update before it can do this from here. ${howItUpdates('hub_buttons', computer)}`] }
  if (not === 'offline' || computer?.status !== 'online') return { ...row, lines: [`${name} is offline. Wake it up, or start Legan there.`], act: { ...row.act, wait: `${name} is offline.`, confirm: false } }
  const reason = signIn?.step === 'failed' ? signIn.reason : null
  const only = reason && ONLY_WHILE[reason]
  const problem = reason && (!only || only === tailscale) ? (reason === 'unreadable' && isMac(computer?.os ?? '') ? MAC_UNREADABLE : SIGN_IN_TEXT[reason] ?? SIGN_IN_TEXT.failed)(name) : null
  return { ...row, problem, act: { ...row.act, wait: null, confirm: tailscale !== 'stopped' && !recent } }
}

export const blocksJoining = (state: TailscaleOnComputer | null | undefined, name: string): string | null => {
  if (!state?.tailscale || state.not === 'not_open' || state.not === 'windows') return null
  if (state.network === 'other') return `${name} is in another Tailscale network.`
  return state.tailscale === 'running' || state.tailscale === 'unreadable' ? null : `Connect ${name} to Tailscale first.`
}

export const isAsked = (state: TailscaleOnComputer | null | undefined): boolean => state?.signIn?.step === 'asked' || state?.signIn?.step === 'needs_rights' || state?.signIn?.step === 'link'

export function installOn(os: string | null | undefined): { command: string; after: string } {
  return /^(mac|darwin)/i.test(os ?? '')
    ? { command: 'brew install --cask tailscale-app', after: 'This needs Homebrew. Without it, download Tailscale. Then open Tailscale once, and allow what the Mac asks.' }
    : { command: 'curl -fsSL https://tailscale.com/install.sh | sh', after: 'It asks for the password of that computer.' }
}
