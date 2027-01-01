import type { AgentAbility, AgentId, Computer, ListedAgent, LocalAgentCheck, ThisComputer, WorkKind } from '../../../../shared/index.ts'
import { AGENTS as LIST, AGENT_IDS, can as canByList, firstAble, isAgent } from './agentList.ts'
import { getState, update } from '../store.ts'
import { remoteMode } from '../mode.ts'
import { slowEnd, type SlowEnd } from './slowEnd.ts'

type AgentModel = { value: string; short: string; label: string; description: string }

type Report = { os?: string | null | undefined; agents?: Computer['agents'] | undefined }

function supportFor(id: string, label: string) {
  const sandboxTitle = `${label} can’t ${id === 'grok' ? 'start' : 'write files'}`
  const on = (computer: Report, problem?: string) => {
    const agent = computer.agents?.find(one => one.id === id)
    const unsupported = isWindows(computer) && !can(id, 'windows') ? 'not_on_windows'
      : (problem ?? agent?.problem) === 'not_on_mac' ? 'not_on_mac' : null
    const reported = !!agent && !unsupported
    return { unsupported, reported, installable: reported && !(id === 'grok' && /^(mac|darwin)/i.test(computer.os ?? '')) } as const
  }
  return { sandboxTitle, on, onlyOnLinux: `Legan works with ${label} only on Linux.` }
}

type AgentSpec = ReturnType<typeof supportFor> & Pick<ListedAgent, 'maker' | 'byChoice' | 'needsFingerprint'> & { protocol: ListedAgent['protocol'] | null; planSignIn: ListedAgent['planSignIn'] | null } & { label: string; reports: boolean; version: string; min: string; minOnMac: string; install: string; update: string; command: string; signIn: string; installUrl: string; folder: string | null; models: AgentModel[]; slowEnd?: SlowEnd }

type ModelChoice = { value: string; label: string; description: string; short?: string }

type ComputerView = Omit<ThisComputer, 'status'> & { status: string }

type ComputerEntry = Pick<Computer, 'id' | 'name' | 'status'> & { os: string | null } & Partial<Omit<Computer, 'id' | 'name' | 'os' | 'status'>>

type DemoState = 'not_connected' | 'online' | 'cli_missing' | 'version_old' | 'codex_sandbox'

type AgentFields = Pick<ThisComputer, 'agents'>

export const demoComputer = (): ThisComputer => ({
  status: 'online',
  name: 'Tuấn’s MacBook Pro',
  os: 'macOS 15.2',
  worker: '0.4.2',
  agent: 'claude',
  agents: { claude: { version: '2.1.347', state: 'ready' }, codex: { version: '0.177.3', state: 'ready', models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'] } },
  enabled: { claude: true, codex: true },
  models: { claude: 'opus' },
})

const unchecked = (): ThisComputer['agents'] => Object.fromEntries(AGENT_IDS.map(id => [id, { version: null, state: 'unknown' }]))

export const emptyComputer = (): ThisComputer => ({
  status: 'not_connected', name: null, os: null, worker: null,
  agent: firstAble('documents'), agents: unchecked(), enabled: Object.fromEntries(AGENT_IDS.map(id => [id, true])), models: {},
})

const OWN_DEFAULT: AgentModel = { value: 'default', short: 'Codex default', label: 'Codex default', description: 'The model Codex picks for your account' }

const APP: Record<AgentId, Pick<AgentSpec, 'version' | 'install' | 'signIn' | 'installUrl' | 'folder' | 'models' | 'slowEnd'>> = {
  claude: {
    version: '2.1.347', install: 'npm install -g @anthropic-ai/claude-code', signIn: 'claude', installUrl: 'https://code.claude.com/docs/en/setup', folder: 'CLAUDE_CONFIG_DIR',
    models: [
      { value: 'opus', short: 'Opus', label: 'Claude Opus', description: 'Best for drafting and review' },
      { value: 'sonnet', short: 'Sonnet', label: 'Claude Sonnet', description: 'Faster, uses less of your plan' },
      { value: 'haiku', short: 'Haiku', label: 'Claude Haiku', description: 'Quick lookups and summaries' },
    ],
  },
  codex: { version: '0.177.3', install: 'npm install -g @openai/codex', signIn: 'codex login', installUrl: 'https://learn.chatgpt.com/docs/codex/cli', folder: 'CODEX_HOME', models: [OWN_DEFAULT], slowEnd: slowEnd('codex', { from: '0.173.0', fixed: '0.178.0', seconds: 2 }) },
  grok: { version: '1.0.121', install: 'curl -fsSL https://x.ai/cli/install.sh | bash', signIn: 'grok login', installUrl: '', folder: null, models: [] },
}
const shortVersion = (version: string): string => version.replace(/\.0$/, '')
const specOf = (id: AgentId): AgentSpec => {
  const { name, maker, byChoice, needsFingerprint, protocol, planSignIn, models, command, oldest, oldestOnMac, updateCommand } = LIST[id]
  return { ...APP[id], ...supportFor(id, name), label: name, maker, byChoice, needsFingerprint, protocol, planSignIn, reports: models === 'reported', command, min: shortVersion(oldest), minOnMac: shortVersion(oldestOnMac), update: updateCommand }
}
const KNOWN = Object.fromEntries(AGENT_IDS.map(id => [id, specOf(id)])) as Record<AgentId, AgentSpec>
export { AGENT_IDS, firstAble }
const isOpen = (id: AgentId): boolean => LIST[id].outsideFrom === null || !!getState()?.computers?.some(one => one.agents?.some(agent => agent.id === id && agent.outside))
export const can = (id: string | null | undefined, ability: AgentAbility): boolean => canByList(id, ability) && (ability !== 'outsideText' || (isAgent(id) && isOpen(id)))
export const mayPick = (id: AgentId, ability: AgentAbility): boolean => can(id, ability) && !LIST[id].byChoice
export const knowsAgent: (id: string | null | undefined) => id is AgentId = isAgent
export const NEEDS: Readonly<Partial<Record<WorkKind, AgentAbility>>> = { thread: 'botConversation', factory_chat: 'factoryChat', test: 'agentTests' }
const EITHER = new Intl.ListFormat('en-GB', { type: 'disjunction' })
type AgentNames = { ability: AgentAbility; computer?: Report; onlyChoice?: boolean; withoutChoice?: string | undefined }

export function anyAgent(forWork: AgentAbility | Report | AgentNames = 'documents'): string {
  const options: AgentNames = typeof forWork === 'string' ? { ability: forWork }
    : 'ability' in forWork ? forWork : { ability: 'documents', computer: forWork }
  const { ability, computer, onlyChoice, withoutChoice } = options
  const computers = computer ? [computer] : getState()?.computers ?? []
  const setup = ability === 'builds' || (typeof forWork !== 'string' && 'ability' in forWork)
  const ids = AGENT_IDS.filter(id => {
    if (mayPick(id, ability)) return !onlyChoice
    return can(id, ability) && computers.some(one => AGENTS[id].on(one)[setup ? 'installable' : 'reported'])
  })
  if (withoutChoice !== undefined && !ids.some(id => LIST[id].byChoice)) return withoutChoice
  return EITHER.format(ids.map(id => LIST[id].name))
}

function agentNamed(id: string | null | undefined): string | null {
  if (knowsAgent(id)) return KNOWN[id].label
  return getState()?.computers?.flatMap(computer => computer.agents ?? []).find(agent => agent.id === id && agent.name.trim())?.name ?? null
}
const NO_NAME = 'Another agent'
const unknownAgent = (id: string, label = agentNamed(id) ?? NO_NAME): AgentSpec => ({ ...supportFor(id, label), label, maker: '', byChoice: false, needsFingerprint: false, protocol: null, planSignIn: null, reports: false, version: '', min: '0', minOnMac: '0', install: '', update: '', command: '', signIn: '', installUrl: '', folder: null, models: [] })
export const AGENTS: Record<AgentId, AgentSpec> = new Proxy(KNOWN, { get: (known, id) => typeof id === 'symbol' ? undefined : knowsAgent(id) ? known[id] : unknownAgent(id) })
export const said = (text: string): string => text
  .replace(/\b(?:the |an? |its |your own )?another agent( (?:sign-in|account|settings|default))?/gi, (_, owns: string | undefined) => `another agent${owns ? `’s${owns}` : ''}`)
  .replace(/(^|[.!?] )another agent/g, '$1Another agent')
const EVERY_MODEL = AGENT_IDS.flatMap(id => AGENTS[id].models)
const LONGEST_FIRST = [...EVERY_MODEL].sort((a, b) => b.value.length - a.value.length)
function modelEntry(value: unknown): AgentModel | null {
  if (!value) return null
  const v = String(value).toLowerCase()
  return EVERY_MODEL.find(m => m.value === v || m.label.toLowerCase() === v) ?? LONGEST_FIRST.find(m => v.includes(m.value)) ?? codexModel(v)
}
const ownDefault = (id: AgentId): AgentModel => {
  const name = said(`${AGENTS[id].label} default`)
  return AGENTS[id].models.find(m => m.value === OWN_DEFAULT.value) ?? { value: OWN_DEFAULT.value, short: name, label: name, description: '' }
}
const asReported = (value: string): AgentModel => ({ value, short: value, label: value, description: '' })
const entryFor = (value: unknown, id?: AgentId): AgentModel | null => {
  if (id && value === OWN_DEFAULT.value) return ownDefault(id)
  return value && id && AGENTS[id].reports && !AGENTS[id].models.length ? asReported(String(value)) : modelEntry(value)
}
const RECORDED_ON = /-\d{4}-\d{2}(?:-\d{2})?$/
function codexModel(value: string): AgentModel | null {
  if (!/^(?:gpt|codex|o\d)\b/.test(value)) return null
  const slug = value.replace(RECORDED_ON, '')
  const label = slug.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ').replace(/^Gpt /, 'GPT-')
  return { value: slug, short: label, label, description: 'Offered by Codex on that computer' }
}
export const modelName = (value: unknown, id?: AgentId): string | null => entryFor(value, id)?.label ?? null
export const modelShortName = (value: unknown, id?: AgentId): string | null => entryFor(value, id)?.short ?? null
export const agentOf = (c: Partial<AgentFields>, id: AgentId): LocalAgentCheck => (c.agents && Object.hasOwn(c.agents, id) && c.agents[id]) || { version: null, state: 'unknown' }
export function modelsOf(c: Partial<AgentFields>, id: AgentId): AgentModel[] {
  const { only } = agentOf(c, id)
  if (only !== undefined) return [only === null ? { ...ownDefault(id), description: '' } : { value: only, short: only, label: only, description: '' }]
  const { models, reports } = AGENTS[id]
  if (!reports) return [...models]
  return [ownDefault(id), ...(agentOf(c, id).models ?? []).map(value => ({ ...((models.length ? codexModel(value) : null) ?? asReported(value)), value }))]
}
export function modelOf(c: Partial<Pick<ThisComputer, 'agents' | 'models'>>, id: AgentId): ModelChoice {
  const saved = c.models && Object.hasOwn(c.models, id) ? c.models[id] : null
  const value = saved ?? agentOf(c, id).model
  return modelsOf(c, id).find(m => m.value === value)
    ?? (AGENTS[id].reports ? ownDefault(id) : null)
    ?? { value: value ?? 'default', label: value ?? said(`${AGENTS[id].label} default`), description: 'Used until you pick one.' }
}

type Seen = { lastSeenAt?: string | null | undefined } & Partial<Pick<Computer, 'audience'>>
export const SHARED_RUNS_BUILDS = 'A shared computer runs builds, checks without the internet, and deliveries only. Choose your own computer for this work.'
export const detailsMine = (computer: Seen): boolean => !computer.audience || computer.lastSeenAt !== undefined
export const isSharedComputer = (computer: Seen): boolean => !!computer.audience && computer.audience.kind !== 'person'
export const placeForMe = (computer: Seen): boolean => detailsMine(computer) || isSharedComputer(computer)

const kept = (test: (computer: Computer) => boolean) => {
  const known = new WeakMap<Computer[], Computer[]>()
  return (list: Computer[]): Computer[] => {
    if (list.every(test)) return list
    const found = known.get(list) ?? list.filter(test)
    known.set(list, found)
    return found
  }
}
export const myPlaces: (list: Computer[]) => Computer[] = kept(placeForMe)
export const ownComputers: (list: Computer[]) => Computer[] = kept(computer => detailsMine(computer) && !isSharedComputer(computer))

export function computersOf(state: { computers?: Computer[] | undefined; computer?: ThisComputer | undefined }): { synced: boolean; list: ComputerEntry[] } {
  if (state.computers || remoteMode()) return { synced: true, list: myPlaces(state.computers ?? []) }
  const c = state.computer
  return { synced: false, list: c?.name ? [{ id: 'this', name: c.name, os: c.os, status: c.status === 'online' ? 'online' : 'offline' }] : [] }
}

const startsWork = (computer: ComputerEntry): boolean => computer.status === 'online' && !isWindows(computer) && !isSharedComputer(computer)
export const chosenComputer = (c: Pick<ThisComputer, 'machine'> | null | undefined, list: readonly ComputerEntry[]): ComputerEntry | null => {
  const own = list.filter(x => !isSharedComputer(x))
  return list.find(x => x.id === c?.machine) ?? own.find(startsWork) ?? own.find(x => x.status === 'online') ?? own[0] ?? null
}
export const recordAgents = (record: Pick<ComputerEntry, 'agents'> | null | undefined): ThisComputer['agents'] => Object.fromEntries(AGENT_IDS.map(id => {
  const a = record?.agents?.find(x => x.id === id)
  return [id, a ? { version: a.version, state: a.problem === 'ready' ? 'unknown' : a.problem ?? 'ready', model: a.model ?? null, ...(a.models && { models: a.models }) } : { version: null, state: 'missing' }]
}))

type WillRun = { agent?: AgentId | null; model?: string | null; machine?: string | null; address?: boolean; hubPicks?: readonly AgentId[] }

const withAnswer = (computer: ThisComputer, { agent, model, machine }: WillRun): ThisComputer => ({
  ...computer,
  ...(machine && { machine }),
  ...(agent && { agent, models: { ...Object.fromEntries(Object.entries(computer.models ?? {}).filter(([id]) => id !== agent)), ...(model && { [agent]: model }) } }),
})

const atAddress = (agents: ThisComputer['agents'], { agent, model = null, address }: WillRun): ThisComputer['agents'] => {
  const check = knowsAgent(agent) && agents[agent]
  return address && check ? { ...agents, [agent]: { ...check, only: model, state: check.state === 'signed_out' ? 'ready' : check.state } } : agents
}

const pickedByHub = (computer: ComputerView, { hubPicks = [] }: WillRun): ComputerView => (hubPicks.length
  ? { ...computer, models: Object.fromEntries(Object.entries(computer.models ?? {}).filter(([id]) => !hubPicks.some(picks => picks === id))), agents: { ...computer.agents, ...Object.fromEntries(hubPicks.map(id => [id, { ...agentOf(computer, id), model: null }])) } }
  : computer)

export function workTarget(setting: ThisComputer, listed: Computer[] | undefined, answer: WillRun = {}): { synced: boolean; list: ComputerEntry[]; chosen: ComputerEntry | null; target: ComputerView; agentIds: AgentId[] } {
  const computer = withAnswer(setting, answer)
  const { synced, list } = computersOf({ computers: listed, computer })
  const chosen = chosenComputer(computer, list)
  const target: ComputerView = synced ? pickedByHub({ ...computer, status: chosen?.status ?? 'not_connected', agents: atAddress(recordAgents(chosen), answer) }, answer) : computer
  const ready = AGENT_IDS.filter(id => agentOf(target, id).state === 'ready' && isEnabled(target, id))
  const agentIds = target.agent && !knowsAgent(target.agent) && chosen?.agents?.some(({ id, problem }) => id === target.agent && !problem) ? [...ready, target.agent] : ready
  return { synced, list, chosen, target, agentIds }
}

export const setComputer = (changes: Partial<ThisComputer>): void => update(s => ({ computer: { ...s.computer, ...changes } }))
const computerOf = (): ThisComputer => getState().computer

const usedUnasked = AGENT_IDS.filter(id => mayPick(id, 'documents'))
const readyAgents = (): ThisComputer['agents'] => Object.fromEntries(usedUnasked.map(id => [id, { version: AGENTS[id].version, state: 'ready' }]))
const keep = (c: ThisComputer): Partial<ThisComputer> => ({ agent: c.agent, models: c.models, enabled: c.enabled })

export const isEnabled = (c: Partial<Pick<ThisComputer, 'enabled'>>, id: AgentId): boolean => c.enabled?.[id] !== false
const namedModel = (c: Partial<AgentFields>, id: AgentId, value: string | undefined): string | undefined =>
  value !== OWN_DEFAULT.value && modelsOf(c, id).some(m => m.value === value) ? value : undefined

export function agentChoice(c: ComputerView, requested: string | null | undefined, sessionModel?: string): { agent: AgentId; model: string | undefined } | null {
  const usable = (id: string | null | undefined): id is AgentId => knowsAgent(id) && isEnabled(c, id) && agentOf(c, id).state === 'ready'
  const agent = [requested, c.agent, ...usedUnasked].find(usable)
  if (!agent) return null
  return { agent, model: sessionModel === OWN_DEFAULT.value ? undefined : namedModel(c, agent, sessionModel) ?? namedModel(c, agent, c.models?.[agent]) }
}

export function demoState(state: DemoState): void {
  const c = computerOf()
  const base = demoComputer()
  const named = c.name ? {} : { name: base.name, os: base.os, worker: base.worker }
  const online = { ...named, status: 'online' as const }
  const ready = readyAgents()
  switch (state) {
    case 'not_connected': return setComputer({ ...emptyComputer(), ...keep(c) })
    case 'online': return setComputer({ ...online, agents: ready })
    case 'cli_missing': return setComputer({ ...online, agents: { claude: { version: null, state: 'missing' }, codex: { version: null, state: 'missing' } } })
    case 'version_old': return setComputer({ ...online, agents: { ...ready, claude: { version: '1.0.88', state: 'outdated' } } })
    case 'codex_sandbox': return setComputer({
      ...online, name: 'Tuấn’s ThinkPad', os: 'Ubuntu 24.04', worker: base.worker,
      agents: { ...ready, codex: { version: AGENTS.codex.version, state: 'sandbox' } },
    })
  }
}

export const isWindows = (computer: { os?: string | null | undefined }): boolean => /^windows/i.test(computer.os ?? '')
