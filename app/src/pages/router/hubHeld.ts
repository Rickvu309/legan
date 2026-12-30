import type { AgentAccount, AgentId, AiKind, Computer, HeldAccount, HeldState, PlanWindow, SourceRoutes, SourceSetting } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, NEEDS, can, mayPick } from '../../lib/agent/computer.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { WORK_ROWS, type WorkRow } from '../../lib/defaultAgent/workRows.ts'
import { windowLines } from '../../lib/planWindows/planWindows.ts'
import { capital } from '../../lib/hubs/hubs.ts'
import { kindsUsing, type Mark } from './hubFacts.ts'

export type SignIn = HeldAccount & { agent: AgentId }

export type AskedKind = { kind: AiKind; label: string; note: string | null; on: boolean }

type Place = Pick<Computer, 'id' | 'name' | 'repos'>

const MARKS: Record<HeldState, Mark> = {
  ready: { tone: 'review', label: 'Connected' },
  limit: { tone: 'pending', label: 'Limit reached' },
  paused: { tone: 'pending', label: 'Paused' },
  ended: { tone: 'error', label: 'Signed out' },
  expired: { tone: 'error', label: 'Sign-in expired' },
  changed: { tone: 'pending', label: 'Different sign-in' },
  refused: { tone: 'error', label: 'Refused' },
  disconnected: { tone: 'neutral', label: 'Disconnected' },
  off: { tone: 'neutral', label: 'Off' },
  missing: { tone: 'neutral', label: 'Not installed' },
  not_ready: { tone: 'pending', label: 'Not ready' },
  unknown: { tone: 'neutral', label: 'Computer is offline' },
}

const WORKS: ReadonlySet<HeldState> = new Set(['ready', 'limit'])
const SAID_IN_THE_QUESTION: Partial<Record<AiKind, string>> = { chat: 'chats', document: 'documents', message: 'messages', build: 'builds' }

const listed = (names: readonly string[]): string => new Intl.ListFormat('en').format(names)

export const SUBSCRIPTIONS: readonly AgentId[] = AGENT_IDS.filter(id => mayPick(id, 'documents'))

export const subscriptionName = (agent: AgentId): string => AGENTS[agent].planSignIn!.label.replace(/ account$/, '')

export const hasPlan = ({ agent, method, address }: Pick<AgentAccount, 'agent' | 'method' | 'address'>): boolean =>
  !address?.custom && [AGENTS[agent].planSignIn?.method, 'oauth_token', 'unread'].includes(method)

export const markOf = ({ state }: Pick<HeldAccount, 'state'>): Mark => MARKS[state]

export const signInsIn = (accounts: readonly HeldAccount[], hubs: ReadonlySet<string>): SignIn[] =>
  accounts.filter((account): account is SignIn => account.agent !== null && !hubs.has(account.id))

export const works = ({ state, source }: HeldAccount): boolean => WORKS.has(state) && source !== null

export const titleOf = ({ name, plan }: HeldAccount): string => plan ? `${name} ${plan.split('_').map(capital).join(' ')}` : name

export const windowsOf = ({ windows }: HeldAccount): PlanWindow[] => windows.map(({ name, leftPercent, resetsAt, reportedAt }) => ({ window: name, used: 100 - leftPercent, resetsAt, reportedAt }))

const signInAgain = (hub: string): string => `Sign in again on ${hub}. Legan never asks for the password here.`

const HELP: Partial<Record<HeldState, (account: SignIn, hub: string) => string>> = {
  paused: (_, hub) => `${hub} is paused, so it starts no new work. Resume it in Router.`,
  ended: (_, hub) => signInAgain(hub),
  expired: ({ renews }, hub) => renews === 'key' ? `Replace the key or token on ${hub}. Legan never asks for it here.` : signInAgain(hub),
  changed: (_, hub) => `Another account is signed in on ${hub} now. Connect it if Legan may use it.`,
  missing: ({ agent }, hub) => `${AGENTS[agent].label} isn’t installed on ${hub}.`,
  not_ready: ({ agent }, hub) => `${AGENTS[agent].label} on ${hub} needs a look. Open ${hub} in Router to see what to do.`,
}

export const helpOf = (account: SignIn, hub: string): string | null => HELP[account.state]?.(account, hub) ?? null

export function linesOf(account: SignIn, hub: string, now: Date): string[] {
  const { kind, who, alsoOn, state } = account
  const help = helpOf(account, hub)
  return [
    [who && `${who}.`, 'Only you can use it.'].filter(Boolean).join(' '),
    ...(alsoOn.length ? [`Also signed in on ${listed(alsoOn)}. It’s one account, and Legan can use it on each computer.`] : []),
    ...(help ? [help] : []),
    ...(kind === 'subscription' && state !== 'missing' && state !== 'disconnected' ? windowLines(windowsOf(account), now) : []),
  ]
}

export const elsewhereText = (agent: AgentId, hub: string): string =>
  `Legan’s own work runs on ${hub} with this subscription. ${AGENTS[agent].label} in your own terminal on another computer can’t use it, and needs its own sign-in there.`

const repositoriesAway = (hub: string, computers: readonly Place[]): Place[] => {
  const here = new Set(computers.find(({ id }) => id === hub)?.repos?.map(({ key }) => key))
  return computers.filter(({ id, repos }) => id !== hub && repos?.some(({ key }) => !here.has(key)))
}

export function buildsNote(agent: AgentId, hub: Place, computers: readonly Place[], shares: boolean): string | null {
  const away = repositoriesAway(hub.id, computers)
  if (!away.length) return null
  const [first] = away as [Place]
  const names = listed(away.map(({ name }) => name))
  const missing = `Some repositories are on ${names}, not on ${hub.name}. Builds of them don’t start by themselves with this account.`
  if (!can(agent, 'lending')) return `${missing} Only builds on ${hub.name} can use it.`
  const pick = `For those, choose ${away.length > 1 ? 'the computer' : first.name} in the build`
  if (!shares) return `${missing} ${pick}. First let ${hub.name} share its accounts: on ${hub.name}, run ${leganCommand('proxy on')}.`
  return `${missing} ${pick}.${can(agent, 'buildsWithoutCommands') ? ` ${AGENTS[agent].label} can edit files there but can’t run commands. Legan still runs your checks there.` : ''}`
}

const takes = ({ kind }: WorkRow, agent: AgentId): boolean => can(agent, NEEDS[kind] ?? (kind === 'build' ? 'builds' : 'documents'))

const goesTo = (hub: string, { source, alsoOn }: HeldAccount, set: SourceSetting | undefined): boolean => source !== null && set?.source === source && (set.machine ? set.machine === hub : !alsoOn.length)

type Asking = { rows: readonly WorkRow[]; routes: SourceRoutes | undefined; computers: readonly Place[]; shares: boolean; today?: boolean }

export function kindsToAsk(account: SignIn, hub: Place, { rows, routes, computers, shares, today = false }: Asking): AskedKind[] {
  const all = rows.filter(row => takes(row, account.agent)).map(({ kind, label }) => {
    const set = routes?.[kind]
    const here = goesTo(hub.id, account, set)
    const other = !!set?.source && set.source !== account.source
    const away = !!set?.source && !other && !here
    const builds = kind === 'build' ? buildsNote(account.agent, hub, computers, shares) : null
    const note = [other && 'Set to another account now.', away && `Uses ${account.name} already, but not always on ${hub.name}.`, builds].filter(Boolean).join(' ') || null
    return { kind, label, note, on: today ? here : !other && !builds && !(away && set.machine) }
  })
  return today && !works(account) ? all.filter(({ on }) => on) : all
}

export function questionOf(account: SignIn, hub: string, kinds: readonly { kind: AiKind }[]): string {
  const named = (['document', 'chat', 'message', 'build'] as const).flatMap(kind => kinds.some(one => one.kind === kind) ? SAID_IN_THE_QUESTION[kind] ?? [] : [])
  return `Use ${account.name} on ${hub} for your ${named.length ? listed(named) : 'work'}?`
}

export const choiceOf = (account: SignIn, hub: string, chosen: ReadonlySet<AiKind>, routes: SourceRoutes | undefined, unticked: ReadonlySet<string> = new Set()): SourceRoutes => ({
  ...Object.fromEntries(Object.entries(routes ?? {}).filter(([kind, set]) => !unticked.has(kind) || !goesTo(hub, account, set))),
  ...Object.fromEntries([...chosen].map(kind => [kind, { agent: account.agent, source: account.source, model: routes?.[kind]?.agent === account.agent ? routes[kind].model : null, machine: hub }])),
})

export const kindsHere = (hub: string, account: HeldAccount, routes: SourceRoutes | undefined): string =>
  account.source === null ? '' : kindsUsing(account.source, Object.fromEntries(Object.entries(routes ?? {}).filter(([, set]) => goesTo(hub, account, set))))

export const isSet = (hub: string, account: HeldAccount, routes: SourceRoutes | undefined): boolean => WORK_ROWS.some(({ kind }) => goesTo(hub, account, routes?.[kind]))

const KEY = 'legan.hubs.answered'
const MOST = 50
const unstored = new Set<string>()
const listeners = new Set<() => void>()
let answers = 0

export const answersSoFar = (): number => answers

export function onAnswer(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function stored(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list.filter(one => typeof one === 'string') : []
  } catch {
    return []
  }
}

const noted = (hub: string, { source }: HeldAccount): string => `${hub} ${source}`

const isAnswered = (hub: string, account: HeldAccount): boolean => unstored.has(noted(hub, account)) || stored().includes(noted(hub, account))

export function noteAnswer(hub: string, account: HeldAccount): void {
  const note = noted(hub, account)
  try {
    localStorage.setItem(KEY, JSON.stringify([...stored().filter(one => one !== note), note].slice(-MOST)))
  } catch {
    unstored.add(note)
  }
  answers += 1
  for (const listener of listeners) listener()
}

export const mayAsk = (hub: string, account: HeldAccount, routes: SourceRoutes | undefined): boolean => works(account) && !isSet(hub, account, routes) && !isAnswered(hub, account)
