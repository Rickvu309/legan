import type { AgentRun, AiSource, Computer, MoveSuggestion, OrderAccount, RunMove, SessionActivity, SessionRun } from '../../../../shared/index.ts'
import { choicesFor, isAddress, namesApart, type Account } from '../../lib/accounts/accounts.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import { accountFor, restOf } from '../../lib/order/order.ts'
import { agentOf, AGENTS, isWindows, modelName, modelsOf, recordAgents } from '../../lib/agent/computer.ts'
import { untilText } from '../../lib/when.ts'
import type { AppState } from '../../lib/store.ts'

type Moves = Pick<AgentRun, 'state' | 'machine' | 'work' | 'choice'> & Partial<Pick<AgentRun, 'agent' | 'requestedModel'>>
type Known = { computers?: readonly Computer[] | undefined; agentAccounts?: AppState['agentAccounts']; aiSources?: readonly AiSource[] | undefined }
type MoveAccount = { value: string; label: string; agent: Account['agent']; needsChoice?: boolean; needsModel?: boolean; notice?: string; reason?: string; limited?: boolean }
export type MovePlace = { id: string; name: string; accounts: MoveAccount[] }
export type Limits = { stale?: boolean; accounts: readonly OrderAccount[]; at: Date }

export const suggestedName = (offer: MoveSuggestion, computers: readonly Computer[] = []): string => namesApart(computers).get(offer.machine) ?? offer.computer

export function moveModelLabel(run: Pick<AgentRun, 'agent' | 'choice' | 'requestedModel' | 'model'>, account: Pick<MoveAccount, 'agent' | 'value'>, models: readonly { value: string; label: string }[], usual: string | null | undefined): string {
  if (isAddress(account.value)) return 'Use the model set for this address'
  const from = run.choice?.source
  const isNamed = !!run.choice?.modelChosen && models.some(one => one.value === run.requestedModel)
  const keep = account.agent === run.agent && (isNamed || (!isAddress(from) && !isHubSource(from)))
  const model = keep ? run.requestedModel : usual
  const offered = models.find(one => one.value === model)
  if (!model || model === 'default' || (AGENTS[account.agent].reports && !offered)) return 'Use the account’s default model'
  if (keep && run.model === 'default') return `Use ${offered?.label ?? model}`
  return keep ? 'Keep the current model' : `Your usual model, ${offered?.label ?? modelName(model, account.agent) ?? model}`
}

const lacksModel = (run: Moves, agent: Account['agent'], computer: Computer, address: AiSource | undefined): boolean => {
  const from = run.choice?.source
  const model = run.choice?.modelChosen && run.agent === agent && !isAddress(from) && !isHubSource(from) ? run.requestedModel : null
  if (!model) return false
  if (address) return !!address.model && address.model !== model
  const listed = agentOf({ agents: recordAgents(computer) }, agent).models
  return AGENTS[agent].reports && !!listed?.length && !listed.includes(model)
}

export function movePlaces(run: Moves | undefined, accounts: readonly Account[], { computers = [], agentAccounts = [], aiSources = [] }: Known, limits?: Limits): MovePlace[] {
  if (!run || run.work || !run.machine || (run.state !== 'running' && run.state !== 'lost')) return []
  const source = run.choice?.source
  const runningPaid = !!source && !isHubSource(source) && !!limits && !limits.stale && accountFor(limits.accounts, { source })?.costs === true
  const names = namesApart(computers)
  const choices = choicesFor(run.choice?.kind ?? 'chat', accounts).filter(({ disabled }) => !disabled)
  return computers.flatMap(one => {
    if (one.id === run.machine || one.status !== 'online' || one.pausedAt || isWindows(one)) return []
    const works = (agent: string) => one.agents.some(({ id, problem }) => id === agent && !problem)
    const held = new Set([...agentAccounts, ...aiSources].flatMap(({ machine, agent, source, state }) => (machine === one.id && source && state === 'ready' && works(agent) ? [source] : [])))
    const there = choices.flatMap(({ value, label }) => {
      const account = held.has(value) && accounts.find(({ source }) => source === value)
      if (!account || isHubSource(value)) return []
      const plan = limits && accountFor(limits.accounts, account)
      const until = plan && limits && restOf(plan, limits.at)
      const costs = (limits?.stale ? undefined : plan?.costs) ?? !account.onPlan
      const local = aiSources.some(one => one.source === value && one.kind === 'local')
      const charge = costs ? (local ? null : account.cost) ?? 'Legan can’t see whether it costs money per use' : ''
      const reset = until && untilText(until, limits.at)
      const details = [charge === 'Charged per use' || charge === 'May be charged per use' ? charge.toLowerCase() : charge, reset && `limit until ${reset}`].filter(Boolean).join(', ')
      const name = details ? `${label} (${details})` : label
      const lacks = lacksModel(run, account.agent, one, aiSources.find(address => address.machine === one.id && address.source === value))
      const wanted = lacks && run.requestedModel ? modelName(run.requestedModel, account.agent) ?? run.requestedModel : null
      const notice = [wanted && `This account doesn’t have ${wanted}.`, charge && `${charge}.`, reset && `Its plan is used up until ${reset}.`].filter(Boolean).join(' ')
      const reason = reset ? `The plan for ${label} is used up until ${reset}.` : charge ? `${label} may cost money per use.` : `${label} is available again.`
      return [{ value, label: name, agent: account.agent, needsChoice: costs && !runningPaid, limited: !!reset, ...(lacks && { needsModel: true }), notice, reason }]
    })
    return there.length ? [{ id: one.id, name: names.get(one.id) ?? one.name, accounts: there }] : []
  })
}

export const ACCOUNT_DEFAULT = 'default'

type Destination = { missingModel?: string; computerChosen?: boolean; held?: string; machine: string; source: string | null; agent: Account['agent'] | null; model: string; preferred: string | null; suggested: boolean; explicit?: boolean }

function available(accounts: MoveAccount[]) {
  const allowed = accounts.filter(one => !one.needsChoice)
  const free = allowed.filter(one => !one.limited)
  return free.length ? free : allowed
}

export function atComputer(place: MovePlace | undefined, preferred?: string | null, explicit = false): Destination | null {
  if (!place) return null
  const choices = explicit ? place.accounts : available(place.accounts)
  const account = choices.find(one => one.value === preferred) ?? (explicit ? null : choices.find(one => !one.needsModel) ?? choices[0])
  return { machine: place.id, source: account?.value ?? null, agent: account?.agent ?? null, preferred: preferred ?? account?.value ?? null, model: '', suggested: false, explicit }
}

export function firstDestination(places: MovePlace[], source: string | null | undefined, suggestion?: MoveSuggestion): Destination | null {
  if (suggestion) return checkDestination(places, { ...suggestion, preferred: suggestion.source, model: suggestion.model ?? '', suggested: true })
  const choices = available(places.flatMap(place => place.accounts))
  const holds = (fits: (one: MoveAccount) => boolean) => places.find(place => place.accounts.some(one => choices.includes(one) && fits(one)))
  const first = holds(one => !one.needsModel) ?? holds(() => true)
  return atComputer(first ?? places[0], source)
}

export function checkDestination(places: MovePlace[], choice: Destination | null) {
  if (!choice?.source || choice.explicit) return choice
  const place = places.find(one => one.id === choice.machine)
  const account = place?.accounts.find(one => one.value === choice.source && one.agent === choice.agent)
  if (!account || !place) return choice
  const options = choice.computerChosen ? place.accounts : places.flatMap(one => one.accounts)
  return available(options).includes(account) ? choice : { ...choice, held: choice.source, source: null }
}

export function chooseAccount(place: MovePlace, value: string, known: Known, previous: Destination, suggestion?: MoveSuggestion): Destination | null {
  const chosen = atComputer(place, value, true)
  if (!chosen) return null
  const returning = previous.held === value && previous.agent === chosen.agent && previous.machine === place.id
  const suggested = suggestion?.machine === place.id && suggestion.source === value && suggestion.agent === chosen.agent
  const model = returning ? previous.model : suggested ? suggestion.model : null
  if (!model) return chosen
  const offered = destinationOf([place], chosen, known)?.models.some(one => one.value === model)
  if (offered) return { ...chosen, model }
  const missingModel = returning && !previous.suggested ? 'The model you chose isn’t available here any more.' : 'The suggested model isn’t available here any more.'
  return { ...chosen, missingModel }
}

export function destinationOf(places: MovePlace[], choice: Destination | null, { computers, aiSources }: Known) {
  if (!choice || !checkDestination(places, choice)?.source) return null
  const { machine, source, agent, model } = choice
  const place = places.find(one => one.id === machine)
  const account = place?.accounts.find(one => one.value === source && one.agent === agent)
  if (!place || !account || !agent || !source) return null
  const address = aiSources?.find(one => one.machine === machine && one.source === source && one.agent === agent)
  const models = address
    ? address.model ? [{ value: address.model, label: address.model }] : []
    : modelsOf({ agents: recordAgents(computers?.find(one => one.id === machine)) }, agent).filter(one => one.value !== 'default')
  if (model && model !== ACCOUNT_DEFAULT && !models.some(one => one.value === model)) return null
  const waits = !!account.needsModel && !model
  return { place, account, models, ...(waits && { waits }), pick: { machine, source, ...(model && { model: model === ACCOUNT_DEFAULT ? null : model }) } }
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
