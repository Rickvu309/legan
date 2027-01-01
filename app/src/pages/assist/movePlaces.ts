import type { AgentRun, AiSource, Computer, MoveSuggestion, OrderAccount, RunMove, SessionActivity, SessionRun } from '../../../../shared/index.ts'
import { choicesFor, isAddress, namesApart, type Account } from '../../lib/accounts/accounts.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import { accountFor, restOf } from '../../lib/order/order.ts'
import { AGENTS, isWindows, modelsOf, recordAgents } from '../../lib/agent/computer.ts'
import type { AppState } from '../../lib/store.ts'

type Moves = Pick<AgentRun, 'state' | 'machine' | 'work' | 'choice'>
type Known = { computers?: readonly Computer[] | undefined; agentAccounts?: AppState['agentAccounts']; aiSources?: readonly AiSource[] | undefined }
type MoveAccount = { value: string; label: string; agent: Account['agent']; needsChoice?: boolean; limited?: boolean }
export type MovePlace = { id: string; name: string; accounts: MoveAccount[] }
type Limits = { accounts: readonly OrderAccount[]; at: Date }

export const suggestedName = (offer: MoveSuggestion, computers: readonly Computer[] = []): string => namesApart(computers).get(offer.machine) ?? offer.computer

export function moveModelLabel(run: Pick<AgentRun, 'agent' | 'choice' | 'requestedModel' | 'model'>, account: Pick<MoveAccount, 'agent' | 'value'>, models: readonly { value: string; label: string }[], usual: string | null | undefined): string {
  if (isAddress(account.value)) return 'Use the model set for this address'
  const from = run.choice?.source
  const keep = account.agent === run.agent && !isAddress(from) && !isHubSource(from)
  const model = keep ? run.requestedModel : usual
  const offered = models.find(one => one.value === model)
  if (!model || model === 'default' || (AGENTS[account.agent].reports && !offered)) return 'Use the account’s default model'
  if (keep && run.model === 'default') return `Use ${offered?.label ?? model}`
  return keep ? 'Keep the current model' : 'Your usual model'
}

function limitLabel(until: string, now: Date): string {
  const at = new Date(until)
  const day = at.toDateString() !== now.toDateString()
  return `limit until ${at.toLocaleString('en-GB', { ...(day && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' })}`
}

export function movePlaces(run: Moves | undefined, accounts: readonly Account[], { computers = [], agentAccounts = [], aiSources = [] }: Known, limits?: Limits): MovePlace[] {
  if (!run || run.work || !run.machine || (run.state !== 'running' && run.state !== 'lost')) return []
  const runningPaid = accounts.some(one => one.source === run.choice?.source && one.paid)
  const names = namesApart(computers)
  const choices = choicesFor(run.choice?.kind ?? 'chat', accounts).filter(({ disabled }) => !disabled)
  return computers.flatMap(one => {
    if (one.id === run.machine || one.status !== 'online' || one.pausedAt || isWindows(one)) return []
    const works = (agent: string) => one.agents.some(({ id, problem }) => id === agent && !problem)
    const held = new Set([...agentAccounts, ...aiSources].flatMap(({ machine, agent, source, state }) => (machine === one.id && source && state === 'ready' && works(agent) ? [source] : [])))
    const there = choices.flatMap(({ value, label }) => {
      const account = held.has(value) && accounts.find(({ source }) => source === value)
      if (!account) return []
      const plan = limits && accountFor(limits.accounts, account)
      const until = plan && limits && restOf(plan, limits.at)
      const name = [label, account.paid && account.cost, until && limitLabel(until, limits.at)].filter(Boolean).join(' · ')
      return [{ value, label: name, agent: account.agent, needsChoice: account.paid && !runningPaid, limited: !!until }]
    })
    return there.length ? [{ id: one.id, name: names.get(one.id) ?? one.name, accounts: there }] : []
  })
}

type Destination = { machine: string; source: string | null; agent: Account['agent'] | null; model: string; preferred: string | null; suggested: boolean; explicit?: boolean }

function available(accounts: MoveAccount[]) {
  const allowed = accounts.filter(one => !one.needsChoice)
  const free = allowed.filter(one => !one.limited)
  return free.length ? free : allowed
}

export function atComputer(place: MovePlace | undefined, preferred?: string | null, explicit = false): Destination | null {
  if (!place) return null
  const choices = explicit ? place.accounts : available(place.accounts)
  const account = choices.find(one => one.value === preferred) ?? (explicit ? null : choices[0])
  return { machine: place.id, source: account?.value ?? null, agent: account?.agent ?? null, preferred: preferred ?? account?.value ?? null, model: '', suggested: false, explicit }
}

export function firstDestination(places: MovePlace[], source: string | null | undefined, suggestion?: MoveSuggestion): Destination | null {
  const choices = available(places.flatMap(place => place.accounts))
  if (suggestion) {
    const place = places.find(one => one.id === suggestion.machine)
    const account = place?.accounts.find(one => one.value === suggestion.source && one.agent === suggestion.agent)
    if (account && !choices.includes(account)) return { machine: suggestion.machine, source: null, agent: null, preferred: source ?? null, model: '', suggested: true }
    return { ...suggestion, preferred: suggestion.source, model: suggestion.model ?? '', suggested: true }
  }
  const first = places.find(place => place.accounts.some(one => choices.includes(one)))
  return atComputer(first ?? places[0], source)
}

export function destinationOf(places: MovePlace[], choice: Destination | null, { computers, aiSources }: Known) {
  if (!choice) return null
  const { machine, source, agent, model } = choice
  const place = places.find(one => one.id === machine)
  const account = place?.accounts.find(one => one.value === source && one.agent === agent)
  if (!place || !account || !agent || !source || (account.needsChoice && !choice.explicit)) return null
  const address = aiSources?.find(one => one.machine === machine && one.source === source && one.agent === agent)
  const models = address
    ? address.model ? [{ value: address.model, label: address.model }] : []
    : modelsOf({ agents: recordAgents(computers?.find(one => one.id === machine)) }, agent).filter(one => one.value !== 'default')
  if (model && !models.some(one => one.value === model)) return null
  return { place, account, models, pick: { machine, source, ...(model && { model }) } }
}

export function whyNoPlace(run: Pick<AgentRun, 'state' | 'moving'> | undefined): string {
  const { state, moving } = run ?? {}
  if (moving && isMoveOn(moving)) return `This already moves to ${moving.computer}.`
  if (moving?.state === 'moved') return `This already moved to ${moving.computer}.`
  if (state === 'done') return 'This is done, so there is nothing to move.'
  if (state === 'stopping') return 'This is being stopped, so there is nothing to move.'
  if (state === 'stopped') return 'This was stopped, so there is nothing to move.'
  if (state === 'failed') return 'This has ended, so there is nothing to move.'
  if (state === 'waiting_input') return 'Legan asks you something. Answer it first.'
  return 'No other computer can take this now.'
}

export const subagentsLine = (working: number, to: string): string => working === 1
  ? `1 sub-agent of this chat still works. It goes on where it is, and this chat gets its answer at ${to}.`
  : `${working} sub-agents of this chat still work. They go on where they are, and this chat gets their answers at ${to}.`

const STAYS_INSIDE = /^(mcp__legan__.+|Read|Edit|MultiEdit|NotebookEdit|Write|Grep|Glob|LS|WebFetch|WebSearch|web_search|file_change|TodoWrite)$/

export const mayHaveActed = (activities: readonly Pick<SessionActivity, 'runId' | 'action'>[], run: string): boolean => activities.some(({ runId, action }) =>
  runId === run && !!action && !(action.tool === 'mcp_tool_call' && action.detail === 'legan') && !STAYS_INSIDE.test(action.tool))

const isMoveOn = ({ state }: RunMove): boolean => state === 'stopping' || state === 'starting'

export const isAway = (run: Pick<SessionRun, 'moving'> | null | undefined): boolean => run?.moving?.state === 'starting' || run?.moving?.state === 'moved'
