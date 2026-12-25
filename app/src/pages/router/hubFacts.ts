import type { AiKind, Computer, Hub, HubAccount, HubCaller, HubRefusal, SourceRoutes } from '../../../../shared/index.ts'
import { AGENTS, isWindows } from '../../lib/agent/computer.ts'
import { hubSource } from '../../lib/hubs/hubs.ts'
import { WORK_NAMES } from '../../lib/why/why.ts'
import { recentText, whenText } from '../../lib/when.ts'

type Tone = 'neutral' | 'review' | 'pending' | 'error'

type Known = Pick<Computer, 'id' | 'name' | 'status' | 'lastSeenAt'> & { os?: string }

export type CallerAction = 'use' | 'again' | 'cancel' | 'stop'

export type CallerRow = { machine: string; name: string; join: string | null; mark: { tone: Tone; label: string } | null; line: string; actions: CallerAction[] }

export type HubView = { id: string; name: string; state: 'online' | 'off' | 'offline'; tone: Tone; label: string; line: string }

const HALF_HOUR = 30 * 60_000
const LONG_NAME = 24

const nameIn = (computers: readonly Known[], id: string, otherwise = 'a computer'): string => computers.find(computer => computer.id === id)?.name ?? otherwise

const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const agoText = (at: string, now: Date): string => recentText(at, now) ?? whenText(at, { mid: true, now })

const usedText = (at: string | null, now: Date): string =>
  !at ? 'Not used yet.' : now.getTime() - Date.parse(at) < HALF_HOUR ? 'Used in the last half hour.' : `Last used ${agoText(at, now)}.`

const both = (caller: string, hub: string, word: 'and' | 'or'): string => caller === hub ? hub : `${caller} ${word} ${hub}`

export function refusalText({ by, reason }: HubRefusal, caller: string, hub: string): string {
  const [here, there] = by === 'hub' ? [hub, caller] : [caller, hub]
  switch (reason) {
    case 'other_user': return `${both(caller, hub, 'and')} use different Tailscale accounts. Sign in to both with the same one, then try again.`
    case 'tagged': return `${both(caller, hub, 'or')} has a tag in Tailscale, so it belongs to nobody there. Remove the tag, then try again.`
    case 'subnet_router': return `${both(caller, hub, 'or')} passes on another network in Tailscale. Turn that off, then try again.`
    case 'not_found': return `Tailscale on ${here} doesn’t know ${there}. Sign in to both with the same Tailscale account, then try again.`
    case 'tailscale_off': return `Tailscale is off on ${here}. Turn it on and try again.`
    case 'other_device': return `Tailscale now shows another device in place of ${there}. Check ${there} in Tailscale, then try again.`
    case 'removed_on_hub': return `${caller} was removed on ${hub}. Try again to make a new key.`
    case 'too_old': return `Legan on ${here} is too old. Update it there, then try again.`
    case 'windows_hub': return `${hub} runs Windows, so it can’t be a hub. Use a hub on a Mac or a Linux computer.`
    default: return `${here} refused. Check Tailscale on both computers, then try again.`
  }
}

export function hubView(hub: Hub, computers: readonly Known[], now = new Date()): HubView {
  const holder = computers.find(computer => computer.id === hub.machine)
  const name = holder?.name ?? 'a computer'
  const shown = { id: hub.machine, name }
  if (!hub.on) return { ...shown, state: 'off', tone: 'neutral', label: 'Off', line: 'No computer can use its accounts until it’s on again.' }
  if (holder?.status !== 'online') return { ...shown, state: 'offline', tone: 'neutral', label: 'Offline', line: holder?.lastSeenAt ? `Last seen ${agoText(holder.lastSeenAt, now)}.` : 'Not connected yet.' }
  const using = hub.callers.filter(caller => usesHub(caller) && !computers.some(one => one.id === caller.machine && isWindows(one))).length
  return {
    ...shown, state: 'online', tone: 'review', label: 'Online',
    line: `${hub.accounts.length ? counted(hub.accounts.length, 'account', 'accounts') : 'No account yet'}. ${using ? counted(using, 'computer uses it', 'computers use it') : 'No computer uses it yet'}.`,
  }
}

const usesHub = (caller: HubCaller): boolean => caller.state === 'joined' && !caller.refusal

function waitText(caller: HubCaller, computer: Known, hub: HubView): string {
  if (hub.state === 'off') return `Waiting until the hub on ${hub.name} is on.`
  if (caller.state === 'asked' && computer.status !== 'online') return `Waiting for ${computer.name} to come back.`
  if (hub.state === 'offline') return `Waiting for ${hub.name} to come back.`
  return 'Checking both computers with Tailscale.'
}

const ON_WINDOWS = 'Runs Windows. Legan can’t send its work through a hub yet.'

function windowsRow(row: Omit<CallerRow, 'mark' | 'line' | 'actions'>, caller: HubCaller | undefined): CallerRow {
  const actions: CallerAction[] = caller?.state === 'joined' ? ['stop'] : caller?.state === 'asked' || caller?.state === 'offered' ? ['cancel'] : []
  return { ...row, mark: null, line: ON_WINDOWS, actions }
}

function rowOf(computer: Known, hub: Hub, view: HubView, hubs: readonly Hub[], computers: readonly Known[], now: Date): CallerRow {
  const caller = hub.callers.find(one => one.machine === computer.id)
  const row = { machine: computer.id, name: computer.name, join: caller?.join ?? null }
  if (isWindows(computer)) return windowsRow(row, caller)
  if (caller?.refusal) return { ...row, mark: { tone: 'error', label: 'Refused' }, line: refusalText(caller.refusal, computer.name, view.name), actions: caller.state === 'joined' ? ['again', 'stop'] : ['again'] }
  if (caller?.state === 'joined') return { ...row, mark: { tone: view.state === 'online' ? 'review' : 'neutral', label: 'Uses this hub' }, line: usedText(caller.lastUsedAt, now), actions: ['stop'] }
  if (caller?.state === 'asked' || caller?.state === 'offered') return { ...row, mark: { tone: 'pending', label: 'Joining…' }, line: waitText(caller, computer, view), actions: ['cancel'] }
  const other = hubs.find(one => one.machine !== hub.machine && one.callers.some(({ machine, refusal, state }) => machine === computer.id && !refusal && state !== 'refused'))
  return { ...row, mark: null, line: other ? `Uses the hub on ${nameIn(computers, other.machine)}. This hub would replace it.` : 'Doesn’t use this hub.', actions: ['use'] }
}

export function callerRows(hub: Hub, hubs: readonly Hub[], computers: readonly Known[], now = new Date()): CallerRow[] {
  const view = hubView(hub, computers, now)
  return computers.filter(({ id }) => id !== hub.machine || hub.callers.some(caller => caller.machine === id)).map(computer => rowOf(computer, hub, view, hubs, computers, now))
}

const KINDS: readonly AiKind[] = ['chat', 'document', 'message', 'thread', 'factory_chat', 'build']

export const kindsUsing = (hub: string, routes: SourceRoutes | undefined): string =>
  KINDS.filter(kind => routes?.[kind]?.source === hubSource('claude', hub)).map(kind => WORK_NAMES[kind]).join('; ')

export const useLabel = (hub: string): string => hub.length > LONG_NAME ? 'Use this hub' : `Use the hub on ${hub}`

export const crumbLabel = (hub: string | undefined): string => !hub || hub.length > LONG_NAME ? 'Hub' : `Hub on ${hub}`

export const accountLine = ({ kind, form }: Pick<HubAccount, 'kind' | 'form'>): string =>
  `${kind === 'local' ? 'Local model' : 'API key'} for ${form === 'responses' ? `${AGENTS.codex.label} in your own terminal` : AGENTS.claude.label}`

export const servesLegan = ({ on, form }: Pick<HubAccount, 'on' | 'form'>): boolean => on && form === 'anthropic'

const KEY_ENDS = 'ends as soon as the hub next hears from Legan. The hub finishes any answer already in progress.'

export const STOPPING = `Its key ${KEY_ENDS}`

export function removalText(id: string, hubs: readonly Hub[]): string | null {
  const own = hubs.find(hub => hub.machine === id)
  const lines = [
    own && 'Computers that use its hub can’t use it any more.',
    hubs.some(hub => hub.callers.some(caller => caller.machine === id && caller.state !== 'refused')) && `Its key for the hub ${KEY_ENDS}`,
  ].filter(line => !!line)
  return lines.length ? lines.join(' ') : null
}
