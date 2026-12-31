import type { AgentAccount, AiKind, Computer, Hub, HubAccount, HubCaller, HubGuest, HubLimit, HubRefusal, HubServes, HubUse, SourceRoutes } from '../../../../shared/index.ts'
import { howItUpdates } from '../../lib/updates/updates.ts'
import { AGENTS, AGENT_IDS, anyAgent, isWindows } from '../../lib/agent/computer.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { agentServed, capital, hubPlaces } from '../../lib/hubs/hubs.ts'
import { WORK_NAMES } from '../../lib/why/why.ts'
import { recentText, whenText } from '../../lib/when.ts'
import { isReached, isUncounted, limitLines } from './hubLimits.ts'

type Tone = 'neutral' | 'review' | 'pending' | 'error'

type Known = Pick<Computer, 'id' | 'name' | 'status' | 'lastSeenAt'> & Partial<Pick<Computer, 'os' | 'notTaken' | 'updateCommand'>>

type CallerAction = 'use' | 'again' | 'cancel' | 'stop'

export type Mark = { tone: Tone; label: string }

export type CallerRow = { machine: string; name: string; line: string; actions: CallerAction[] }

export type GuestRow = { id: string; name: string; mark: Mark | null; lines: string[]; removable: boolean; limit: HubLimit | null | undefined }

export type UsedView = { title: string; owner: string; computer: string; state: HubUse['state'] | 'limited' | 'unknown'; tone: Tone; label: string; line: string }

export type HubView = { id: string; name: string; state: 'online' | 'off' | 'offline'; tone: Tone; label: string; line: string; next: string }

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

export function hubView(hub: Hub, computers: readonly Known[], now = new Date(), signIns: number | null = 0): HubView {
  const held = hub.accounts.length + (signIns ?? 0)
  const holder = computers.find(computer => computer.id === hub.machine)
  const name = holder?.name ?? 'a computer'
  const shown = { id: hub.machine, name, next: howItUpdates('next_version', holder) }
  if (!hub.on) return { ...shown, state: 'off', tone: 'neutral', label: 'Off', line: 'No computer can use its accounts until it’s on again.' }
  if (holder?.status !== 'online') return { ...shown, state: 'offline', tone: 'neutral', label: 'Offline', line: holder?.lastSeenAt ? `Last seen ${agoText(holder.lastSeenAt, now)}.` : 'Not connected yet.' }
  return {
    ...shown, state: 'online', tone: 'review', label: 'Online',
    line: [held ? counted(held, 'account', 'accounts') : signIns !== null && 'No account yet', whoUses(hub, computers)].filter(Boolean).map(part => `${part}.`).join(' '),
  }
}

export const signInsOn = ({ machine }: Pick<Hub, 'machine'>, accounts: readonly Pick<AgentAccount, 'machine' | 'state'>[] | undefined): number =>
  accounts?.filter(account => account.machine === machine && account.state !== 'disconnected').length ?? 0

function whoUses(hub: Hub, known: readonly Known[]): string {
  const computers = hubPlaces([hub], [], known)[0]!.users.length
  const teammates = hub.guests?.filter(({ removed }) => !removed).length ?? 0
  if (!computers && !teammates) return 'No computer uses it yet'
  const who = [computers && counted(computers, 'computer', 'computers'), teammates && counted(teammates, 'teammate', 'teammates')].filter(Boolean).join(' and ')
  return `${who} ${computers + teammates === 1 ? 'uses' : 'use'} it`
}

const LEAVING: Record<HubView['state'], (hub: string) => string> = {
  online: () => 'Ends as soon as the hub hears from Legan.',
  off: () => 'The hub is off, so they can’t use it. When it’s on again, their access ends as soon as it hears from Legan.',
  offline: hub => `Waiting for ${hub} to come back. Until it hears from Legan, they may still use the hub.`,
}

const ENDED_THERE = (hub: string): string => `They were let in with a command. To end their access, run ${leganCommand('hub forget')} with their name on ${hub}.`

export function guestRows({ guests }: Pick<Hub, 'guests'>, view: HubView, now = new Date()): GuestRow[] | null {
  return guests?.map(guest => {
    const { id, name, computer, lastUsedAt, removed, by, wanted } = guest
    const row = { id, name: name ?? 'Teammate without a readable name' }
    if (removed) return { ...row, mark: { tone: 'pending', label: 'Removing…' }, lines: [LEAVING[view.state](view.name)], removable: false, limit: undefined }
    return {
      ...row, removable: by !== 'command', limit: guest.limit === undefined ? undefined : wanted ? wanted.limit : guest.limit,
      mark: wanted ? { tone: 'pending', label: 'Changing limit…' } : isUncounted(guest) ? { tone: 'error', label: 'Can’t count' } : isReached(guest, now) ? { tone: 'pending', label: 'Limit reached' } : null,
      lines: [`${computer ? `On ${computer}. ` : ''}${usedText(lastUsedAt, now)}`, ...limitLines(guest, view, now), ...(by === 'command' ? [ENDED_THERE(view.name)] : [])],
    }
  }) ?? null
}

export function usedView({ machine, name, state, limited }: HubUse, computers: readonly Known[], now = new Date()): UsedView {
  const holder = computers.find(({ id }) => id === machine)
  const computer = holder?.name ?? 'your computer'
  const about = { title: capital(`${name ?? 'another person'}’s hub`), owner: name ?? 'its owner', computer }
  if (state === 'refused') return { ...about, state, tone: 'error', label: 'Refused', line: `It no longer accepts ${computer}, so no work goes through it.` }
  if (holder?.status !== 'online') return { ...about, state: 'unknown', tone: 'neutral', label: 'Not known', line: `Legan hears about this hub from ${computer}, which is offline.` }
  if (state === 'silent') return { ...about, state, tone: 'pending', label: 'Doesn’t answer', line: `${computer} can’t reach it now.` }
  if (limited && Date.parse(limited.until) > now.getTime()) return { ...about, state: 'limited', tone: 'pending', label: 'Limit reached', line: `Your limit starts again ${whenText(limited.until, { mid: true, now })}.` }
  return { ...about, state, tone: 'review', label: 'Online', line: `${computer} uses it.` }
}

export function usedRows(uses: readonly HubUse[], computers: readonly Known[], now = new Date()): (UsedView & { machine: string; by: string | null })[] {
  const views = uses.map(use => ({ machine: use.machine, ...usedView(use, computers, now) }))
  return views.map(view => ({ ...view, by: views.some(other => other !== view && other.title === view.title) ? view.computer : null }))
}

export const offersOf = (forms: readonly HubServes[]): { name: string; by: string }[] => AGENT_IDS.flatMap(id => {
  const kinds = new Set(forms.filter(({ form }) => agentServed(form) === id).map(({ kind }) => kind))
  return kinds.size ? [{ name: AGENTS[id].label, by: kinds.size > 1 ? 'API key and local model' : kinds.has('key') ? 'API key' : 'Local model' }] : []
})

function waitText(caller: HubCaller, computer: Known, hub: HubView): string {
  if (hub.state === 'off') return `Waiting until the hub on ${hub.name} is on.`
  if (caller.state === 'asked' && computer.status !== 'online') return `Waiting for ${computer.name} to come back.`
  if (hub.state === 'offline') return `Waiting for ${hub.name} to come back.`
  return 'Checking both computers with Tailscale.'
}

const ON_WINDOWS = 'Runs Windows. Legan can’t send its work through a hub yet.'

function windowsRow(row: Omit<CallerRow, 'line' | 'actions'>, caller: HubCaller | undefined): CallerRow {
  const actions: CallerAction[] = caller?.state === 'joined' ? ['stop'] : caller?.state === 'asked' || caller?.state === 'offered' ? ['cancel'] : []
  return { ...row, line: ON_WINDOWS, actions }
}

export const isCaller = (hub: Hub, id: string): boolean => hub.callers.some(({ machine, refusal, state }) => machine === id && !refusal && state !== 'refused')

function rowOf(computer: Known, hub: Hub, view: HubView, hubs: readonly Hub[], computers: readonly Known[], now: Date): CallerRow {
  const caller = hub.callers.find(one => one.machine === computer.id)
  const row = { machine: computer.id, name: computer.name }
  const hubName = computer.id !== hub.machine && computer.name === view.name ? `${view.name} (the hub)` : view.name
  if (isWindows(computer)) return windowsRow(row, caller)
  if (caller?.refusal) return { ...row, line: refusalText(caller.refusal, computer.name, hubName), actions: caller.state === 'joined' ? ['again', 'stop'] : ['again'] }
  if (caller?.state === 'joined') return { ...row, line: usedText(caller.lastUsedAt, now), actions: ['stop'] }
  if (caller?.state === 'asked' || caller?.state === 'offered') return { ...row, line: waitText(caller, computer, view), actions: ['cancel'] }
  const other = hubs.find(one => one.machine !== hub.machine && isCaller(one, computer.id))
  return { ...row, line: other ? `Uses the hub on ${nameIn(computers, other.machine)}. This hub would replace it.` : 'Doesn’t use this hub.', actions: ['use'] }
}

export function callerRows(hub: Hub, hubs: readonly Hub[], computers: readonly Known[], now = new Date()): CallerRow[] {
  const view = hubView(hub, computers, now)
  return computers.filter(({ id }) => id !== hub.machine || hub.callers.some(caller => caller.machine === id)).map(computer => rowOf(computer, hub, view, hubs, computers, now))
}

const KINDS: readonly AiKind[] = ['chat', 'document', 'message', 'thread', 'factory_chat', 'build']

export const kindsUsing = (sources: readonly string[], routes: SourceRoutes | undefined): string =>
  KINDS.filter(kind => sources.some(source => routes?.[kind]?.source === source)).map(kind => WORK_NAMES[kind]).join('; ')

export const crumbLabel = (name: string | null | undefined, joined: 'on' | 'of' = 'on'): string => !name || name.length > LONG_NAME ? 'Hub' : joined === 'on' ? `Hub on ${name}` : capital(`${name}’s hub`)

const servesWhom = (form: HubServes['form']): string => {
  const agent = agentServed(form)
  return agent ? AGENTS[agent].label : 'other tools'
}

export const servesText = ({ form }: Pick<HubAccount, 'form'>): string => servesWhom(form)

export const TRUST = 'Whoever controls this computer holds these accounts and can read every prompt sent through it. If this computer sleeps or is off, no computer that uses the hub has a model. Tailscale’s free plan is for non-commercial use only.'

export const logText = (name: string): string => `The log on ${name} names the computer or the teammate, the account and the result of each request to a model, never the prompt or a key. While the hub is on, it removes lines older than 30 days once a day.`

export const joiningTrusts = (): string => `Joining trusts Legan to name the right computer. Both computers must use the same Tailscale account. Legan sends work with ${anyAgent('hub')} through a hub, from a Mac or a Linux computer.`

export const servesLegan = ({ on, form }: Pick<HubAccount, 'on' | 'form'>): boolean => on && agentServed(form) !== null

const ENDS = 'access ends as soon as the hub hears from Legan'

const FINISHES = 'The hub finishes any answer already in progress.'

export type Ending = { ends: string; forget: string | null; also: string | null; after: string }

const and = (names: readonly string[]): string => new Intl.ListFormat('en').format(names)

const inShell = (name: string): string => /["$`\\!]/.test(name) ? `'${name.replaceAll("'", `'\\''`)}'` : `"${name}"`

const forgetting = (name: string | null | undefined): string | null => name ? `forget ${inShell(name)}` : null

export function alsoEnded({ callers, guests, allowed }: Pick<Hub, 'callers' | 'guests' | 'allowed'>, name: string, meant: { machine: string } | { guest: string }): string | null {
  if (!guests || !allowed) return 'This ends the access of every computer and teammate with this name.'
  const same = (one: string | null) => one?.toLowerCase() === name.toLowerCase()
  const own = callers.filter(one => (one.state === 'joined' || one.state === 'offered') && same(one.name) && !('machine' in meant && one.machine === meant.machine))
  const others = guests.filter(one => !one.removed && (same(one.name) || same(one.computer)) && !('guest' in meant && one.id === meant.guest))
  const other = 'machine' in meant ? 'other ' : ''
  const computers = own.length > 1 ? `${own.length} ${other}computers of yours with this name` : own.map(one => `your ${other}computer ${one.name}`)
  const devices = allowed.filter(one => same(one.name)).map(one => `the device ${one.name} that you allowed with a command`)
  const names = [computers, devices, others.map(one => one.name ? `your teammate ${one.name}${one.computer ? ` (${one.computer})` : ''}` : `a teammate on ${one.computer}`)].flat()
  return names.length ? `This also ends the access of ${and(names)}.` : null
}

export function stopEnding({ machine, callers, guests, allowed }: Pick<Hub, 'machine' | 'callers' | 'guests' | 'allowed'>, { name: hub, state }: Pick<HubView, 'name' | 'state'>, id: string, name: string): Ending {
  const away = id === machine ? `${hub} is offline. Its ${ENDS}.` : `${hub} is offline in Legan. If its hub still runs, ${name} can go on using it until the hub hears from Legan again, with no time limit.`
  const known = callers.find(caller => caller.machine === id)?.name ?? name
  return {
    ends: `${state === 'offline' ? away : `Its ${ENDS}.`} ${FINISHES}`, forget: forgetting(known), also: alsoEnded({ callers, guests, allowed }, known, { machine: id }),
    after: 'Work that waits for the hub then goes on only on another computer that uses it, or after you send it to another account.',
  }
}

export function removeEnding({ id, name }: Pick<HubGuest, 'id' | 'name'>, on: Pick<Hub, 'callers' | 'guests' | 'allowed' | 'guestsEnd'>, { name: hub, state }: Pick<HubView, 'name' | 'state'>): Ending {
  const hour = on.guestsEnd
  const away = `${hub} is offline in Legan. If its hub still runs, ${name ?? 'this teammate'} can go on using it ${hour ? 'for up to 60 minutes after it last heard from Legan' : 'until the hub hears from Legan again'}.`
  return { ends: `${state === 'offline' ? away : `Their ${ENDS}${hour ? ', and after 60 minutes at the latest' : ''}.`} ${FINISHES}`, forget: forgetting(name), also: name ? alsoEnded(on, name, { guest: id }) : null, after: 'To let them in again, send a new code.' }
}

export const UNNAMING = 'The name leaves Legan’s counts for the access that has ended. Earlier versions of the hub’s entry in your account still hold it, and the hub’s own files on its computer can hold it too. The counts stay. This can’t be undone. If this person joins the hub again, the counts can show their name again.'

export function removalText(id: string, hubs: readonly Hub[], uses: readonly HubUse[] = []): string | null {
  const guest = uses.find(({ machine, state }) => machine === id && state !== 'refused')
  const own = hubs.find(hub => hub.machine === id)
  const used = hubs.flatMap(hub => hub.callers.flatMap(caller => caller.machine === id && caller.state !== 'refused' ? [{ hub, name: caller.name }] : []))[0]
  const also = used && alsoEnded(used.hub, used.name, { machine: id })
  const lines = [
    own && 'Computers that use its hub can’t use it any more.',
    own?.guests?.length && `Teammates ${own.guestsEnd ? 'can go on using its hub for up to 60 minutes. To end that at once' : 'keep their access to its hub while it’s on. To end that'}, run ${leganCommand('hub forget')} there with each name, or turn off the hub.`,
    used && `Its ${ENDS}. ${FINISHES} To end it at once, run ${leganCommand('hub forget')} with its name on the hub.${also ? ` ${also}` : ''}`,
    guest && `${capital(guest.name ?? 'another person')}’s hub lists it until the hub’s owner removes it.`,
  ].filter(line => !!line)
  return lines.length ? lines.join(' ') : null
}
