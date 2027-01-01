import type { AgentAccount, Computer, HeldAccount, HeldState, HeldWindow, Hub, HubHolds, HubPlan, HubUse, OnTimes, StaysOn } from '../../../../../shared/index.ts'
import { isWindows } from '../../../lib/agent/computer.ts'
import { whenText } from '../../../lib/when.ts'
import { agentServed, capital } from '../../../lib/hubs/hubs.ts'
import { callerRows, type CallerRow } from '../hubFacts.ts'
import { hasPlan, signInsIn, subscriptionName } from '../hubHeld.ts'
import { tokenTable, type Week } from '../hubTokens.ts'
import { isMac } from '../hubRequests.ts'
import { beforeTheHub, withSleep } from '../staysOn.ts'
import { SEE, needText, type Need } from './needs.ts'
import { LEFT, inMove, isSettled, isStopped, besideIn, standingIn, type Beside, type InMove } from './planFacts.ts'
import { lastingOf, type Lasting } from './onWeek.ts'
import type { Shape } from './tableLayout.ts'
import { ADD, AGAIN, APPROVE, INSTALL, REFUSED, and, shortName } from './words.ts'

export { and, shortName }

type Known = Pick<Computer, 'id' | 'name' | 'os' | 'status' | 'lastSeenAt'> & Partial<Pick<Computer, 'notTaken' | 'updateCommand'>>

type Tone = 'neutral' | 'review' | 'pending' | 'error'

export type Says = { tone: Tone | null; text: string; more?: string }

export type Batteries = Readonly<Record<string, boolean>>

export type Choice = { id: string; name: string; shape: Shape; lit: boolean; able: boolean; lasting: Lasting | null; good: boolean | null; says: string; tells: string }

export type OnTable = {
  id: string
  name: string
  shape: Shape
  lit: boolean
  state: 'joined' | 'cut' | 'joining' | 'waits' | 'asks' | 'refused' | 'later' | 'offers' | 'unable'
  says: Says | null
  why: string
  act: string | null
  stuck?: boolean
  atMac?: boolean
  waitsFor?: 'approval' | 'setup'
}

export type AccountTile = { id: string; name: string; kind: string; marks: [string, string | null]; left: number | null; rests: boolean; usable: boolean; shared: boolean; unsure: boolean; says: Says }

export type Used = { tokens: number | null; requests: number }

export type HubTable = { id: string; need: Need | null; name: string; shape: Shape; says: Says; computers: OnTable[]; accounts: AccountTile[] }

export type Failed = Readonly<Record<string, { text: string; old: boolean }>>

export type Step = { ok: boolean; name: string; says: string; act: { does: 'use' | 'see' | 'add_computer' | 'add_account'; machine?: string; label: string } | null }

export const SHOWN = 5

export const batteriesOf = (stays: Readonly<Record<string, StaysOn>>): Batteries =>
  Object.fromEntries(Object.entries(stays).flatMap(([id, { battery }]) => battery === null ? [] : [[id, battery]]))

export function shapeOf({ id, os }: Pick<Computer, 'id' | 'os'>, asHub: boolean, batteries: Batteries = {}): Shape {
  const battery = batteries[id]
  if (battery) return 'laptop'
  if (/^(?:mac|darwin)/i.test(os)) return battery === false ? 'mini' : 'laptop'
  return asHub ? 'tower' : 'display'
}

const WITHOUT = 'While the hub is off or asleep, no computer can use your accounts.'

export function choicesOf(computers: readonly Known[], times: Readonly<Record<string, OnTimes>>, stays: Readonly<Record<string, StaysOn>>, now: Date): Choice[] {
  const rank = ({ able, lit, lasting, good }: Choice): number => !able ? 5 : good ? 0 : lasting?.good && good === null ? 1 : (lasting?.fit ?? true) && lit ? 2 : lit ? 3 : 4
  const list = computers.map((computer): Choice => {
    const { id, name, status } = computer
    const lit = status === 'online'
    const about = { id, name, shape: shapeOf(computer, false, batteriesOf(stays)), lit }
    if (isWindows(computer)) return { ...about, able: false, lasting: null, good: null, says: 'Runs Windows', tells: `${shortName(name)} runs Windows, so it can’t be the hub yet.` }
    const lasting = times[id] ? lastingOf(times[id], shortName(name), now) : null
    const facts = stays[id] ? withSleep(stays[id], lasting ? lasting.sleptAt : stays[id].sleptAt) : null
    const isTold = !!lasting && !lasting.good && !lasting.isNew
    const before = beforeTheHub(facts, { ...computer, name: shortName(name) }, { isOnline: lit, isTold, now })
    const good = isTold || before.good === false ? false : lasting?.good ? before.good : null
    return { ...about, able: true, lasting, good, says: lasting?.week.says ?? (lit ? 'Online' : 'Offline'), tells: [lasting?.tells ?? `Choose a computer that is on all day. ${WITHOUT}`, ...before.says].join(' ') }
  })
  const sorted = list.map((choice, i) => ({ choice, i })).sort((a, b) => rank(a.choice) - rank(b.choice) || a.i - b.i).map(({ choice }) => choice)
  const [first] = sorted
  if (first?.shape === 'display') first.shape = 'tower'
  return sorted
}

export function cutToFit<T extends { id: string }>(list: readonly T[], keep?: string | null): { shown: T[]; rest: T[] } {
  if (list.length <= SHOWN) return { shown: [...list], rest: [] }
  const shown = list.slice(0, SHOWN)
  const kept = list.findIndex(({ id }) => id === keep)
  if (kept >= SHOWN) shown[SHOWN - 1] = list[kept]!
  return { shown, rest: list.filter(one => !shown.includes(one)) }
}

type Standing = Pick<OnTable, 'state' | 'says' | 'why' | 'act' | 'stuck' | 'waitsFor' | 'atMac'>

type Resting = { now: 'is off' | 'is offline' | 'doesn’t answer now'; name: string }

function standing(computer: Known, row: CallerRow, hub: Hub, failed: Failed[string] | undefined, { plan, hubName, uses, move, beside, resting }: { plan: HubPlan | null; hubName: string; resting: (id: string) => Resting | null; uses: readonly HubUse[]; move: InMove | null; beside: Beside | null }): Standing {
  const caller = hub.callers.find(({ machine }) => machine === computer.id)
  const online = computer.status === 'online'
  const why = row.line
  if (isWindows(computer)) return { state: 'unable', says: { tone: null, text: 'Runs Windows' }, why, act: null }
  const entry = plan?.computers.find(({ machine }) => machine === computer.id)
  const inPlan = () => standingIn(entry!, computer, { name: hubName, on: hub.on }, uses, move)
  if (beside?.machine === computer.id && (!caller || caller.refusal)) return beside.standing(computer.name, computer.status)
  const { now: rests, name: otherName } = resting(computer.id) ?? {}
  const onResting: Standing | null = rests ? { state: 'offers', says: { tone: null, text: `Its hub ${rests}` }, why: `${computer.name} is set to use the hub on ${otherName}, and that hub ${rests}. This hub would replace it.`, act: 'Use this hub' } : null
  if (entry?.state === 'left_out' && !failed && (!caller || caller.refusal)) return (entry.reason === 'other_hub' ? onResting : null) ?? inPlan()
  if (caller?.refusal && !(failed && entry?.state === 'left_out')) {
    const { reason } = caller.refusal
    return { state: 'refused', says: { tone: 'error', text: REFUSED[reason] ?? 'Refused' }, why, act: AGAIN }
  }
  if (caller?.state === 'joined') return { state: 'joined', says: online ? { tone: 'review', text: 'Connected' } : { tone: 'neutral', text: 'Offline' }, why, act: null }
  if (caller?.state === 'asked' || caller?.state === 'offered') {
    return online ? { state: 'joining', says: { tone: 'pending', text: 'Joining…' }, why, act: null } : { state: 'waits', says: { tone: 'neutral', text: 'Joins when it’s back' }, why, act: null }
  }
  if (failed) return { state: failed.old ? 'unable' : 'refused', says: { tone: failed.old ? null : 'error', text: failed.old ? REFUSED.too_old : 'Couldn’t connect' }, why: failed.text, act: failed.old ? null : AGAIN }
  if (entry?.state === 'joining' && isStopped(plan, hub.on)) return { state: 'waits', says: { tone: 'neutral', text: 'Waits for the setup' }, why: `${computer.name} joins by itself when the setup goes on.`, act: null, waitsFor: 'setup' }
  if (entry) return inPlan()
  if (uses.some(({ machine }) => machine === computer.id)) return standingIn({ machine: computer.id, state: 'left_out', reason: 'teammates_hub' }, computer, { name: hubName, on: hub.on }, uses)
  if (row.line.startsWith('Uses the hub on ')) return onResting ?? { state: 'offers', says: { tone: null, text: 'Uses another hub' }, why, act: 'Use this hub' }
  if (hub.leftOut?.includes(computer.id)) return { state: 'offers', says: { tone: null, text: 'Left out' }, why: LEFT(computer.name), act: ADD }
  if (plan && !isSettled(plan)) return { state: 'offers', says: { tone: null, text: 'Left out' }, why: `${computer.name} isn’t part of this setup.`, act: ADD }
  return { state: 'asks', says: null, why, act: APPROVE }
}

export const QUIET: ReadonlySet<OnTable['state']> = new Set(['later', 'offers', 'unable'])

function withNeed(standing: Standing, need: Need | null | undefined): Standing {
  if (!need || QUIET.has(standing.state)) return standing
  const { tone, label } = need.short
  const said = { says: { tone, text: label }, why: needText(need) }
  return standing.state === 'asks' ? { ...standing, ...said, ...(need.act && { act: need.act }) } : { state: standing.state === 'joined' ? 'cut' : standing.state, ...said, act: null, stuck: true }
}

const withAsked = (standing: Standing, { id, name, os }: Known, asked: ReadonlySet<string>): Standing => standing.state === 'asks' && asked.has(id)
  ? { ...standing, says: { tone: 'pending', text: 'Asks again by itself' }, why: isMac(os) ? `Legan can’t read Tailscale on ${name} yet. Open it there and allow what macOS asks. Legan asks again by itself.` : `Legan can’t read Tailscale on ${name} now, so it asks again by itself.`, ...(isMac(os) && { atMac: true }) } : standing

const ORDER: readonly OnTable['state'][] = ['joined', 'cut', 'joining', 'asks', 'refused', 'waits', 'later', 'offers', 'unable']

const KINDS: Record<HeldAccount['kind'], string> = { subscription: 'Subscription', key: 'API key', local: 'Local model' }

export const ACCOUNT_STATES: Record<Exclude<HeldState, 'ready' | 'limit' | 'unknown'>, Says> = {
  ended: { tone: 'error', text: 'Sign-in has ended' },
  expired: { tone: 'error', text: 'Sign-in has expired' },
  paused: { tone: 'neutral', text: 'Paused' },
  changed: { tone: 'pending', text: 'New sign-in to check' },
  refused: { tone: 'error', text: 'Refused by its provider' },
  disconnected: { tone: 'neutral', text: 'Disconnected' },
  off: { tone: 'neutral', text: 'Turned off' },
  missing: { tone: 'error', text: 'Its program is missing' },
  not_ready: { tone: 'pending', text: 'Not ready yet' },
}

const short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export const compact = (n: number): string => short.format(n)

export const isOver = ({ resetsAt }: HeldWindow, now: Date): boolean => !!resetsAt && Date.parse(resetsAt) <= now.getTime()

export const isToday = (at: string, now: Date): boolean => new Date(at).toDateString() === now.toDateString()

export function readAt(at: string, now: Date): string {
  const when = whenText(at, { short: true, now })
  return when === 'Yesterday' ? 'yesterday' : `${isToday(at, now) ? 'at' : 'on'} ${when}`
}

const until = (at: string, now: Date): string => isToday(at, now) ? whenText(at, { short: true, now }) : whenText(at, { mid: true, now })

const RESET: Says = { tone: null, text: 'Limit has reset' }

export function usedByAccount(week: Week): Record<string, Used> {
  const none = (week.accounts ?? []).map(({ id }) => [id, { tokens: 0, requests: 0 }])
  return Object.fromEntries([...none, ...tokenTable(week, 'account').rows.map(({ id, numbers, requests }) => [id, { tokens: numbers?.total ?? null, requests }])])
}

const NOT_KNOWN = 'Not known'

function usedSays({ tokens, requests }: Used): Says {
  if (tokens === 0 || requests === 0) return { tone: null, text: 'Not used this week' }
  if (tokens !== null) return { tone: null, text: `${compact(tokens)} token${tokens === 1 ? '' : 's'} this week` }
  return { tone: null, text: `${compact(requests)} request${requests === 1 ? '' : 's'} this week`, more: 'tokens not counted' }
}

export const planWindows = ({ windows }: Pick<HeldAccount, 'windows'>): HeldWindow[] => windows.filter(({ someModels }) => !someModels)

export function accountTile(account: HeldAccount, used: Used | null, now: Date, unread = NOT_KNOWN, own = account.kind !== 'subscription' && account.source === null): AccountTile {
  const { id, name, kind, agent, state } = account
  const windows = planWindows(account)
  const plan = kind === 'subscription' && account.plan ? `${account.plan.split('_').map(capital).join(' ')} subscription` : KINDS[kind]
  const about = { id, name, kind: plan, marks: [name, agent] as [string, string | null], left: null, rests: false, usable: agent !== null && (own || account.source !== null) && (state === 'ready' || state === 'limit'), shared: own, unsure: state === 'unknown' }
  if (state === 'limit') {
    const full = windows.filter(window => window.leftPercent <= 0)
    if (full.length && full.every(window => isOver(window, now))) return { ...about, says: RESET }
    const ends = full.map(({ resetsAt }) => resetsAt).filter(at => at !== null).sort().at(-1)
    return { ...about, rests: true, says: { tone: 'pending', text: ends ? `Rests until ${until(ends, now)}` : 'Limit reached' } }
  }
  if (state === 'expired' && account.renews === 'key') return { ...about, says: { tone: 'error', text: 'Its key has expired' } }
  const [tightest] = windows.filter(window => !isOver(window, now)).sort((a, b) => a.leftPercent - b.leftPercent)
  const left = tightest && { left: tightest.leftPercent, says: { tone: null, text: `${Math.round(tightest.leftPercent)}% left ${readAt(tightest.reportedAt, now)}` } }
  if (state === 'unknown') return { ...about, ...(left ?? { says: used ? usedSays(used) : { tone: 'neutral', text: unread } }) }
  if (state !== 'ready') return { ...about, says: ACCOUNT_STATES[state] ?? { tone: 'neutral', text: NOT_KNOWN } }
  if (agent === null) return { ...about, says: { tone: null, text: 'Only for your own tools' } }
  if (left) return { ...about, ...left }
  if (windows.length) return { ...about, says: RESET }
  return { ...about, says: used ? usedSays(used) : { tone: null, text: 'Ready' } }
}

const KNOWN: Record<AgentAccount['state'], HeldState> = { ready: 'unknown', signed_out: 'ended', expired: 'expired', changed: 'changed', disconnected: 'disconnected', unknown: 'not_ready' }

const NOTHING_MORE = { who: null, plan: null, source: null, alsoOn: [], renews: 'key' as const, windows: [] }

export const idsOf = ({ accounts }: Pick<Hub, 'accounts'>): ReadonlySet<string> => new Set(accounts.map(({ id }) => id))

export function heldOn(hub: Hub, holds: HubHolds | null = null, signIns: readonly AgentAccount[] = []): HeldAccount[] {
  const inPrograms = holds ? signInsIn(holds.accounts, idsOf(hub)) : signIns.filter(({ machine }) => machine === hub.machine).map((account): HeldAccount => {
    const { id, agent, plan, source, state, label } = account
    const about = { ...NOTHING_MORE, id, agent, plan, source: source ?? null, state: KNOWN[state] ?? 'unknown' }
    return hasPlan(account) ? { ...about, kind: 'subscription', renews: 'sign_in', name: subscriptionName(agent) } : { ...about, kind: 'key', name: label }
  })
  const own = hub.accounts.map((account): HeldAccount => {
    const { id, kind, label, on, form } = account
    const agent = agentServed(form)
    const told = holds?.accounts.find(one => one.id === id)
    const state = !on ? 'off' : !told || told.state === 'off' ? 'ready' : told.state
    return { ...NOTHING_MORE, ...told, id, kind, name: label, agent, state }
  })
  return [...inPrograms, ...own]
}

export type TableAsk = {
  hub: Hub
  hubs: readonly Hub[]
  computers: readonly Known[]
  held: readonly HeldAccount[]
  used?: Readonly<Record<string, Used>>
  unread?: string | undefined
  batteries?: Batteries
  failed?: Failed
  going?: ReadonlySet<string>
  asked?: ReadonlySet<string>
  needs?: Readonly<Record<string, Need | null>>
  plan?: HubPlan | null | undefined
  move?: HubPlan | null | undefined
  uses?: readonly HubUse[]
  now: Date
}

const NOBODY: ReadonlySet<string> = new Set()

const JOINING: Standing = { state: 'joining', says: { tone: 'pending', text: 'Joining…' }, why: 'Checking both computers with Tailscale.', act: null }

export function tableOf({ hub, hubs, computers, held, used = {}, unread, batteries = {}, failed = {}, going = NOBODY, asked = NOBODY, needs = {}, plan, move = plan, uses = [], now }: TableAsk): HubTable {
  const holder = computers.find(({ id }) => id === hub.machine)
  const away = holder?.status !== 'online'
  const own = idsOf(hub)
  const here = plan?.hub.machine === hub.machine ? plan : null
  const resting = (id: string): Resting | null => {
    const other = hubs.find(({ machine, callers }) => machine !== hub.machine && callers.some(one => one.machine === id && !one.refusal))
    if (!other) return null
    const name = computers.find(one => one.id === other.machine)?.name ?? 'another computer'
    const old = move?.from?.machine === other.machine ? move.from : null
    if (old?.state === 'waits') return { now: 'is offline', name }
    if (old?.state === 'off' && old.endedAt !== null && !old.stays) return { now: 'is off', name }
    return other.on ? null : { now: 'doesn’t answer now', name }
  }
  const within = { resting, plan: here, hubName: holder?.name ?? 'the hub', uses, move: here && inMove(here, computers.find(({ id }) => id === here.from?.machine)?.name), beside: besideIn(move, hub.machine) }
  const others = callerRows(hub, hubs, computers, now).filter(({ machine }) => machine !== hub.machine).map((row): OnTable => {
    const computer = computers.find(({ id }) => id === row.machine)!
    return { id: row.machine, name: row.name, shape: shapeOf(computer, false, batteries), lit: computer.status === 'online', ...(going.has(row.machine) ? JOINING : withNeed(withAsked(standing(computer, row, hub, failed[row.machine], within), computer, asked), needs[row.machine])) }
  })
  return {
    id: hub.machine,
    need: needs[hub.machine] ?? null,
    name: holder?.name ?? 'A computer',
    shape: shapeOf({ id: hub.machine, os: holder?.os ?? '' }, true, batteries),
    says: { tone: null, text: held.length ? 'Holds your AI accounts' : 'Hosts the network' },
    computers: others.map((one, i) => ({ one, i })).sort((a, b) => ORDER.indexOf(a.one.state) - ORDER.indexOf(b.one.state) || a.i - b.i).map(({ one }) => one),
    accounts: held.map(account => accountTile(away && (account.state === 'ready' || account.state === 'limit') ? { ...account, state: 'unknown' } : account, used[account.id] ?? null, now, away ? 'Computer is offline' : unread, own.has(account.id))),
  }
}

export function nextOf(computers: readonly OnTable[]): OnTable | undefined {
  const first = (...states: OnTable['state'][]) => computers.find(({ state }) => states.includes(state))
  return computers.find(({ state, act }) => state === 'asks' && act !== INSTALL) ?? first('asks') ?? computers.find(({ state, act, lit }) => state === 'refused' && act !== null && lit)
}

function comingText(coming: readonly OnTable[]): string {
  const say = (list: readonly OnTable[], one: string, more: string) => list.length ? [`${and(list.map(({ name }) => name))} ${list.length === 1 ? one : more}`] : []
  return [
    ...say(coming.filter(({ waitsFor }) => !waitsFor), 'joins by itself once both computers are awake', 'join by themselves once both computers are awake'),
    ...say(coming.filter(({ waitsFor }) => waitsFor === 'approval'), 'needs your approval when it’s back', 'need your approval when they’re back'),
    ...say(coming.filter(({ waitsFor }) => waitsFor === 'setup'), 'waits until the setup goes on', 'wait until the setup goes on'),
  ].join(', ')
}

function bringIn({ computers }: HubTable): Step {
  const name = 'Bring in your other computers'
  const inState = (...states: OnTable['state'][]) => computers.filter(({ state }) => states.includes(state))
  const [joined, cut, open, coming, refused, later, offers] = [inState('joined'), inState('cut'), inState('asks'), inState('joining', 'waits'), inState('refused'), inState('later'), inState('offers')]
  if (joined.length + cut.length + open.length + coming.length + refused.length + later.length + offers.length === 0) return {
    ok: false, name, act: { does: 'add_computer', label: 'Add computer' },
    says: computers.length ? 'None of your other computers can use a hub yet' : 'Add another computer, and it shows here',
  }
  const next = nextOf(computers)
  const lost = !next && computers.find(({ stuck }) => stuck)
  if (lost) return { ok: false, name, says: lost.why, act: { does: 'see', machine: lost.id, label: SEE } }
  const installs = open.filter(({ act }) => act === INSTALL)
  const approves = open.filter(({ act }) => act !== INSTALL)
  const needs = (list: readonly OnTable[], what: string) => list.length ? [`${and(list.map(one => one.name))} ${list.length === 1 ? 'needs' : 'need'} ${what}`] : []
  const says = open.length ? [...needs(approves, 'your approval'), ...needs(installs, 'Tailscale first')].join(', ')
    : refused.length ? (next ?? refused[0]!).why
      : coming.length ? comingText(coming)
        : joined.length ? `${and(joined.map(one => one.name))} joined`
          : later.length ? later[0]!.why : `${and(offers.map(one => one.name))} can use this hub too`
  return {
    ok: !next && !cut.length && (joined.length > 0 ? !coming.some(({ state, waitsFor }) => state === 'joining' || waitsFor) : !coming.length), name, says,
    act: next ? { does: 'use', machine: next.id, label: next.act === APPROVE ? `Approve ${shortName(next.name)}` : next.act === INSTALL ? `${INSTALL} on ${shortName(next.name)}` : `${next.act}: ${shortName(next.name)}` } : null,
  }
}

export function stepsOf(table: HubTable): Step[] {
  const { id, need, name, accounts } = table
  const usable = accounts.filter(one => one.usable)
  const unsure = accounts.find(one => one.unsure)
  return [
    need ? { ok: false, name: 'Start your private network', says: needText(need), act: { does: 'see', machine: id, label: SEE } }
      : { ok: true, name: 'Start your private network', says: `${shortName(name)} is on it, through Tailscale`, act: null },
    bringIn(table),
    {
      ok: usable.length > 0, name: 'Add an AI account',
      says: usable.length ? `${and(usable.map(one => one.name))}, kept on ${shortName(name)}` : unsure ? `${shortName(unsure.name)}: ${unsure.says.text}` : accounts.length ? 'None of the accounts on the hub can do Legan’s work now' : `A subscription, an API key or a model on ${shortName(name)}`,
      act: { does: 'add_account', label: usable.length ? 'Add another' : 'Add AI account' },
    },
  ]
}

const few = (list: readonly { name: string }[], many: string): string => list.length > 2 ? `${list.length} ${many}` : and(list.map(({ name }) => name))

export function readyLine({ name, computers, accounts }: HubTable): string | null {
  const joined = computers.filter(({ state, lit }) => state === 'joined' && lit)
  const works = accounts.filter(({ usable, rests }) => usable && !rests)
  if (!joined.length || !works.length) return null
  const [shared, onHub] = [works.filter(one => one.shared), works.filter(one => !one.shared)]
  const run = `can run on ${shortName(name)} with ${few(onHub, 'accounts')}`
  if (!shared.length) return `Work from ${few(joined, 'computers')} ${run} now.`
  return `${few(joined, 'computers')} can use ${few(shared, 'accounts')} now${onHub.length ? `, and ${joined.length === 1 ? 'its' : 'their'} work ${run}` : ''}.`
}
