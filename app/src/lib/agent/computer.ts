import type { AgentId, Computer, LocalAgentCheck, ThisComputer } from '../../../../shared/index.ts'
import { getState, update } from '../store.ts'
import { remoteMode } from '../mode.ts'

type AgentModel = { value: string; short: string; label: string; description: string }

type AgentSpec = { label: string; version: string; min: string; install: string; command: string; signIn: string; installUrl: string; models: AgentModel[] }

type ModelChoice = { value: string; label: string; description: string; short?: string }

type ComputerView = Omit<ThisComputer, 'status'> & { status: string }

type ComputerEntry = Pick<Computer, 'id' | 'name' | 'status'> & { os: string | null } & Partial<Omit<Computer, 'id' | 'name' | 'os' | 'status'>>

type AgentStep = { title: string; text: string; command?: string }

type AgentProblem = { title: string; text: string; steps: AgentStep[] }

type DemoState = 'not_connected' | 'online' | 'cli_missing' | 'version_old' | 'codex_sandbox'

type AgentFields = Pick<ThisComputer, 'agents'>

export const demoComputer = (): ThisComputer => ({
  status: 'online',
  name: 'Tuấn’s MacBook Pro',
  os: 'macOS 15.2',
  worker: '0.4.2',
  agent: 'claude',
  agents: { claude: { version: '2.1.4', state: 'ready' }, codex: { version: '0.177.3', state: 'ready', models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'] } },
  enabled: { claude: true, codex: true },
  models: { claude: 'opus' },
})

const unchecked = (): ThisComputer['agents'] => ({ claude: { version: null, state: 'unknown' }, codex: { version: null, state: 'unknown' } })

export const emptyComputer = (): ThisComputer => ({
  status: 'not_connected', name: null, os: null, worker: null,
  agent: 'claude', agents: unchecked(), enabled: { claude: true, codex: true }, models: {},
})

const OWN_DEFAULT: AgentModel = { value: 'default', short: 'Codex default', label: 'Codex default', description: 'The model Codex picks for your account' }

export const AGENTS: Record<AgentId, AgentSpec> = {
  claude: {
    label: 'Claude Code', version: '2.1.4', min: '2.0', install: 'npm install -g @anthropic-ai/claude-code', command: 'claude', signIn: 'claude', installUrl: 'https://code.claude.com/docs/en/setup',
    models: [
      { value: 'opus', short: 'Opus', label: 'Claude Opus', description: 'Best for drafting and review' },
      { value: 'sonnet', short: 'Sonnet', label: 'Claude Sonnet', description: 'Faster, uses less of your plan' },
      { value: 'haiku', short: 'Haiku', label: 'Claude Haiku', description: 'Quick lookups and summaries' },
    ],
  },
  codex: {
    label: 'Codex', version: '0.177.3', min: '0.79', install: 'npm install -g @openai/codex', command: 'codex', signIn: 'codex login', installUrl: 'https://learn.chatgpt.com/docs/codex/cli',
    models: [OWN_DEFAULT],
  },
}
export const AGENT_IDS: AgentId[] = ['claude', 'codex']
const EVERY_MODEL = AGENT_IDS.flatMap(id => AGENTS[id].models)
const LONGEST_FIRST = [...EVERY_MODEL].sort((a, b) => b.value.length - a.value.length)
function modelEntry(value: unknown): AgentModel | null {
  if (!value) return null
  const v = String(value).toLowerCase()
  return EVERY_MODEL.find(m => m.value === v || m.label.toLowerCase() === v) ?? LONGEST_FIRST.find(m => v.includes(m.value)) ?? codexModel(v)
}
const RECORDED_ON = /-\d{4}-\d{2}(?:-\d{2})?$/
function codexModel(value: string): AgentModel | null {
  if (!/^(?:gpt|codex|o\d)\b/.test(value)) return null
  const slug = value.replace(RECORDED_ON, '')
  const label = slug.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ').replace(/^Gpt /, 'GPT-')
  return { value: slug, short: label, label, description: 'Offered by Codex on that computer' }
}
export const modelName = (value: unknown): string | null => modelEntry(value)?.label ?? null
export const modelShortName = (value: unknown): string | null => modelEntry(value)?.short ?? null
export const agentOf = (c: Partial<AgentFields>, id: AgentId): LocalAgentCheck => c.agents?.[id] ?? { version: null, state: 'unknown' }
export function modelsOf(c: Partial<AgentFields>, id: AgentId): AgentModel[] {
  const reported = id === 'codex' ? agentOf(c, id).models ?? [] : []
  return [...AGENTS[id].models, ...reported.map(value => ({ ...(codexModel(value) ?? { short: value, label: value, description: '' }), value }))]
}
export function modelOf(c: Partial<Pick<ThisComputer, 'agents' | 'models'>>, id: AgentId): ModelChoice {
  const value = c.models?.[id] ?? agentOf(c, id).model
  return modelsOf(c, id).find(m => m.value === value)
    ?? (id === 'codex' ? OWN_DEFAULT : null)
    ?? { value: value ?? 'default', label: value ?? `${AGENTS[id].label} default`, description: 'Used until you pick one.' }
}

export const AGENT_STATE: Record<string, { label: string; tone: string }> = {
  ready: { label: 'Ready', tone: 'review' },
  missing: { label: 'Not found', tone: 'error' },
  outdated: { label: 'Update needed', tone: 'pending' },
  sandbox: { label: 'Can’t write files', tone: 'error' },
  signed_out: { label: 'Not signed in', tone: 'error' },
  unknown: { label: 'Not checked', tone: 'neutral' },
}

export function computersOf(state: { computers?: Computer[] | undefined; computer?: ThisComputer | undefined }): { synced: boolean; list: ComputerEntry[] } {
  if (state.computers || remoteMode()) return { synced: true, list: state.computers ?? [] }
  const c = state.computer
  return { synced: false, list: c?.name ? [{ id: 'this', name: c.name, os: c.os, status: c.status === 'online' ? 'online' : 'offline' }] : [] }
}
export const COMPUTERS_LABEL: string = remoteMode() ? 'Computers' : 'This computer'
export const chosenComputer = (c: Pick<ThisComputer, 'machine'> | null | undefined, list: readonly ComputerEntry[]): ComputerEntry | null => list.find(x => x.id === c?.machine) ?? list.find(x => x.status === 'online') ?? list[0] ?? null
export const recordAgents = (record: Pick<ComputerEntry, 'agents'> | null | undefined): ThisComputer['agents'] => Object.fromEntries(AGENT_IDS.map(id => {
  const a = record?.agents?.find(x => x.id === id)
  return [id, a ? { version: a.version, state: a.problem ?? 'ready', model: a.model ?? null, ...(a.models && { models: a.models }) } : { version: null, state: 'missing' }]
}))

export function workTarget(computer: ThisComputer, listed: Computer[] | undefined): { synced: boolean; list: ComputerEntry[]; chosen: ComputerEntry | null; target: ComputerView; agentIds: AgentId[] } {
  const { synced, list } = computersOf({ computers: listed, computer })
  const chosen = chosenComputer(computer, list)
  const target: ComputerView = synced ? { ...computer, status: chosen?.status ?? 'not_connected', agents: recordAgents(chosen) } : computer
  const agentIds = AGENT_IDS.filter(id => agentOf(target, id).state === 'ready' && isEnabled(target, id))
  return { synced, list, chosen, target, agentIds }
}

export const agentIssues = (c: ComputerView): AgentId[] => c.status === 'online' ? AGENT_IDS.filter(id => agentOf(c, id).state !== 'ready') : []
export const computerStatus = (c: ComputerView): string => c.status === 'online' && agentOf(c, c.agent).state !== 'ready' ? 'error' : c.status

const BWRAP_PROFILE = `sudo tee /etc/apparmor.d/bwrap > /dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
EOF
sudo systemctl reload apparmor`

export function agentIssue(c: Partial<AgentFields>, id: AgentId): AgentProblem | null {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  const check: AgentStep = { title: 'Check again', text: `Legan tests ${a.label} again. Sessions can use it once it works.` }
  if (st.state === 'missing') return {
    title: `${a.label} not found`,
    text: `The Legan worker is running, but it can’t find ${a.label} on this computer.`,
    steps: [
      { title: `Install ${a.label}`, text: 'Run this in Terminal.', command: a.install },
      { title: 'Sign in once', text: `Run ${a.command} and follow the steps. Legan uses your own plan.` },
      check,
    ],
  }
  if (st.state === 'outdated') return {
    title: `${a.label} ${st.version} is too old`,
    text: `Legan needs ${a.label} ${a.min} or newer.`,
    steps: [{ title: `Update ${a.label}`, text: 'Run this in Terminal.', command: a.install + '@latest' }, check],
  }
  if (st.state === 'sandbox') return {
    title: `${a.label} can’t write files on this computer`,
    text: `${a.label} saves files from inside a bubblewrap sandbox, and the sandbox can’t start here: bubblewrap isn’t installed, and Ubuntu restricts the user namespaces it needs. Legan never runs ${a.label} without its sandbox.`,
    steps: [
      { title: 'Install bubblewrap', text: `${a.label} uses this small tool to build its sandbox.`, command: 'sudo apt install bubblewrap' },
      { title: 'Allow bubblewrap in AppArmor', text: 'Ubuntu’s AppArmor stops apps from creating user namespaces. This lets bubblewrap do it and nothing else.', command: BWRAP_PROFILE },
      check,
    ],
  }
  return null
}

export const setComputer = (changes: Partial<ThisComputer>): void => update(s => ({ computer: { ...s.computer, ...changes } }))
export const computerOf = (): ThisComputer => getState().computer

const readyAgents = (): ThisComputer['agents'] => Object.fromEntries(AGENT_IDS.map(id => [id, { version: AGENTS[id].version, state: 'ready' }]))
const keep = (c: ThisComputer): Partial<ThisComputer> => ({ agent: c.agent, models: c.models, enabled: c.enabled, local: c.local })

export const isEnabled = (c: Partial<Pick<ThisComputer, 'enabled'>>, id: AgentId): boolean => c.enabled?.[id] !== false
export const setEnabled = (id: AgentId, on: boolean): void => {
  const c = computerOf()
  const enabled = { ...c.enabled, [id]: on }
  const agent = !on && c.agent === id ? AGENT_IDS.find(o => o !== id && enabled[o] !== false) ?? c.agent : c.agent
  setComputer({ enabled, agent })
}
export function switchTo(id: AgentId, other: AgentId): void {
  setComputer({ agent: other, enabled: { ...computerOf().enabled, [id]: false, [other]: true } })
}

const namedModel = (c: Partial<AgentFields>, id: AgentId, value: string | undefined): string | undefined =>
  value !== OWN_DEFAULT.value && modelsOf(c, id).some(m => m.value === value) ? value : undefined

export function agentChoice(c: ComputerView, requested: string | null | undefined, sessionModel?: string): { agent: AgentId; model: string | undefined } | null {
  const usable = (id: string | null | undefined): id is AgentId => !!(id && AGENTS[id as AgentId] && isEnabled(c, id as AgentId) && agentOf(c, id as AgentId).state === 'ready')
  const agent = [requested, c.agent, ...AGENT_IDS].find(usable)
  if (!agent) return null
  return { agent, model: sessionModel === OWN_DEFAULT.value ? undefined : namedModel(c, agent, sessionModel) ?? namedModel(c, agent, c.models?.[agent]) }
}

export const setModel = (id: AgentId, value: string): void => setComputer({ models: { ...computerOf().models, [id]: value } })

export function checkAgent(id: AgentId): void {
  const c = computerOf()
  setComputer({ agents: { ...c.agents, [id]: { version: AGENTS[id].version, state: 'ready' } } })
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
