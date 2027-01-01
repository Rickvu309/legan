import type { AgentAbility, AgentId, PlanWindow } from '../../../../shared/index.ts'
import { can, listed, nameOf } from '../../platform/agents/agentList.ts'
import type { RunsHandle } from '../runs/index.ts'
import { FOR_SUBAGENTS, type ForWork } from './forWork.ts'
import { plainName, quoted, sameName, uniqueNames } from './names.ts'

export type Choices = Awaited<ReturnType<RunsHandle['choices']>>
type ComputerChoices = Choices[number]
type AgentChoice = ComputerChoices['agents'][number]
type State = AgentChoice['state']
type OfTheAgent = 'agent_not_open' | 'agent_not_chosen' | 'outside_text'

export type Wanted = { agent: AgentId | null; computer: string | null }
type Asked = { wanted: Wanted; ownSource: string | null; usual: string | null; not: readonly string[]; now: Date; holds(agent: string): boolean; work?: ForWork }

const ROOM = 8_000
const IN_FULL = 5
const NAMED = 20
const LINES = 8
const MODELS = 8
const MODELS_WANTED = 60
const WINDOWS = 2
const HALF = 50

export const OF_THE_AGENT: Record<OfTheAgent, string> = {
  agent_not_open: 'Legan has not opened it to this person.',
  agent_not_chosen: 'it works only for people who chose it themselves, and this person has not. They can choose it for a chat in Legan first.',
  outside_text: 'this chat holds a file or text from someone else, and Legan does not give that to this agent yet.',
}

const NOT_NOW = 'it can’t be used now'
export const AT_THE_COMPUTER: Record<Exclude<State, 'ready' | OfTheAgent>, string> = {
  offline: 'the computer is offline',
  paused: 'the computer is paused',
  agent_missing: 'not installed there',
  agent_not_ready: 'not ready there yet',
  agent_outdated: 'too old there, so the person has to update it',
  runner_outdated: 'Legan is too old there, so the person has to update it',
  windows: 'Legan can’t keep its work inside a folder on Windows yet',
  signed_out: 'signed out there',
  expired: 'its sign-in there has expired',
  changed: 'another account is signed in there now, so the person has to connect it in Legan',
  disconnected: 'the person turned it off, and can turn it on in Router',
  hub_off: 'the hub does not answer',
  hub_limit: 'the limit on this hub is reached',
  source_removed: 'it was removed from this computer',
  source_off: 'the person turned it off, and can turn it on in Router',
  sources_off: 'Legan does not use own addresses at the moment',
  key_refused: 'its key was refused, so the person has to give it a new one there',
  company_settings: 'company settings there do not allow it',
  no_place: NOT_NOW,
  no_repository: NOT_NOW,
  not_shared: NOT_NOW,
  choose: NOT_NOW,
  only_by_choice: NOT_NOW,
  not_in_order: NOT_NOW,
  rests: 'every account in the order of this person has reached its limit',
}

export const isOfTheAgent = (state: State): state is OfTheAgent => Object.hasOwn(OF_THE_AGENT, state)

const CAN: Partial<Record<AgentAbility, string>> = {
  documents: 'documents',
  slideTools: 'slides',
  pictures: 'pictures',
  outsideText: 'files and text from other people',
}

const WINDOW_NAMES: Partial<Record<string, string>> = { five_hour: 'five-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet' }

function windowName(window: string): string {
  const minutes = Number(/^(\d+)_minutes$/.exec(window)?.[1])
  if (minutes && minutes % 1440 === 0) return `${minutes / 1440}-day`
  if (minutes && minutes % 60 === 0) return `${minutes / 60}-hour`
  return WINDOW_NAMES[window] ?? 'another'
}

export const time = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`

const running = (windows: readonly PlanWindow[], now: Date): PlanWindow[] => windows.filter(({ resetsAt }) => !resetsAt || Date.parse(resetsAt) > now.getTime()).toSorted((a, b) => b.used - a.used)

const LIKE_AN_ADDRESS = /@|:\/\/|:\d+$|^\S+\.\S+$/

const nameShown = (name: string): string | null => (LIKE_AN_ADDRESS.test(name.trim()) ? null : plainName(name))

export function whatItIs({ agent, kind, name, costs }: AgentChoice): string {
  const shown = name === null ? null : nameShown(name)
  const program = nameOf(agent)
  if (kind === 'account') return costs ? `${program} with an account that may cost money per use` : program
  if (kind === 'hub') return `${program} through the hub on ${shown ? quoted(shown) : 'another of these computers'}`
  if (kind === 'guest_hub') return `${program} through a hub of another person`
  return `${program} with ${shown ? quoted(shown) : 'an address without a name to show'}, ${kind === 'key' ? 'an own key that costs money per use' : 'an own address'}`
}

function whyNot(choice: AgentChoice, { ownSource, usual, not, work: { many } = FOR_SUBAGENTS }: Asked): string | null {
  const { state, source, own, costs, fullUntil } = choice
  const isOne = (key: string | null) => key !== null && (key === source || key === own)
  if (isOfTheAgent(state)) return OF_THE_AGENT[state]
  if (state !== 'ready') return AT_THE_COMPUTER[state]
  if (not.some(isOne)) return `the person turned it off for ${many}, so one uses it only when their own message names it`
  if (costs && !isOne(ownSource) && !isOne(usual)) return `the person has not allowed it for ${many}`
  return fullUntil ? `its plan limit is reached until ${time(fullUntil)}` : null
}

function modelsOf({ agent, kind, models }: AgentChoice, most: number): string {
  const known = models.length ? models : kind === 'account' || kind === 'hub' || kind === 'guest_hub' ? listed(agent)?.usualModels ?? [] : []
  if (!known.length) return kind === 'account' ? 'this computer did not say its models. Leave the model out to use the one set there' : 'the model set there'
  const more = known.length - most
  const any = !models.length && listed(agent)?.models === 'any' ? `, or another model name of ${listed(agent)?.maker}` : ''
  return `${known.slice(0, most).join(', ')}${more > 0 ? ` and ${more} more, which you see when you name this agent` : ''}${any}`
}

function planOf({ windows }: AgentChoice, now: Date): string {
  const told = running(windows, now).filter(({ used }) => used >= HALF).slice(0, WINDOWS)
  return told.map(({ window, used, resetsAt }) => `. ${used}% of its ${windowName(window)} limit is used${resetsAt ? `, until ${time(resetsAt)}` : ''}`).join('')
}

const placesOf = ({ places, load: { taken, waiting } }: ComputerChoices): string =>
  `${Math.max(0, places - taken)} of ${places} ${places === 1 ? 'place' : 'places'} free${waiting ? `, ${waiting} waiting` : ''}`

const isFree = ({ places, load }: ComputerChoices): boolean => load.taken < places && !load.waiting

export function computersText(all: Choices, asked: Asked): string {
  const { wanted, now, work = FOR_SUBAGENTS } = asked
  const names = uniqueNames(all)
  const nameAt = ({ id }: ComputerChoices) => names.get(id) ?? ''
  if (!all.length) return 'The person has no computer connected to Legan. They can connect one in Router.'
  const listedHere = wanted.computer === null ? all : all.filter(computer => sameName(nameAt(computer), wanted.computer ?? ''))
  const twins = listedHere.length || wanted.computer === null ? [] : all.filter(({ name }) => sameName(name, wanted.computer ?? ''))
  if (twins.length) return `${JSON.stringify(wanted.computer)} fits ${twins.length} computers. Name one of them: ${twins.slice(0, NAMED).map(computer => `${quoted(nameAt(computer))} (${computer.state === 'ready' ? 'online' : computer.state})`).join(', ')}.`
  if (!listedHere.length) return `The person has no computer named ${JSON.stringify(wanted.computer)}. Their computers: ${all.slice(0, NAMED).map(computer => quoted(nameAt(computer))).join(', ')}${all.length > NAMED ? ` and ${all.length - NAMED} more` : ''}.`

  const chosen = listedHere.map(computer => ({ ...computer, agents: computer.agents.filter(({ agent }) => wanted.agent === null || agent === wanted.agent) }))
  const usable = (computer: ComputerChoices) => computer.state === 'ready' && computer.agents.some(choice => whyNot(choice, asked) === null)
  const rank = (computer: ComputerChoices) => (usable(computer) ? (isFree(computer) ? 0 : 1) : computer.state === 'ready' ? 2 : 3)
  const sorted = chosen.toSorted((a, b) => rank(a) - rank(b))
  const online = sorted.filter(({ state }) => state === 'ready')
  const inFull = online.slice(0, IN_FULL)
  const most = wanted.agent === null ? MODELS : MODELS_WANTED
  const shownAt = new Map<string, string>()

  const lineOf = (choice: AgentChoice, computer: string): string => {
    const why = whyNot(choice, asked)
    if (why !== null) return `- Not now: ${whatItIs(choice)}, because ${why}.`
    const models = modelsOf(choice, most)
    const key = `${choice.agent} ${models}`
    const before = shownAt.get(key)
    if (before === undefined) shownAt.set(key, computer)
    return `- ${whatItIs(choice)}: ${before !== undefined && models.length > 60 ? `the same models as on ${quoted(before)}` : models}${planOf(choice, now)}.`
  }

  const blocks = inFull.map(computer => {
    const name = nameAt(computer)
    const agents = computer.agents.filter(({ state }) => !isOfTheAgent(state)).toSorted((a, b) => Number(whyNot(a, asked) !== null) - Number(whyNot(b, asked) !== null))
    const left = agents.length - LINES
    return [`${quoted(name)}: online, ${placesOf(computer)}`, ...agents.slice(0, LINES).map(choice => lineOf(choice, name)), left > 0 && `- ${left} more, which you see when you name this computer and an agent.`].filter(Boolean).join('\n')
  })

  const rest = [...online.slice(IN_FULL).map(computer => `${quoted(nameAt(computer))} (online, ${placesOf(computer)})`), ...sorted.filter(({ state }) => state !== 'ready').map(computer => `${quoted(nameAt(computer))} (${computer.state})`)]
  const never = new Map(chosen.flatMap(({ agents }) => agents.flatMap(({ agent, state }) => (isOfTheAgent(state) ? [[agent, state] as const] : []))))
  const able = [...new Set(inFull.flatMap(({ agents }) => agents.flatMap(choice => (whyNot(choice, asked) === null ? [choice.agent] : []))))]
  const count = sorted.filter(usable).length
  const ways = able.map(agent => `${nameOf(agent)}: ${Object.entries(CAN).flatMap(([ability, words]) => (can(agent, ability as AgentAbility) && (ability !== 'outsideText' || asked.holds(agent)) ? [words] : [])).join(', ')}.`)

  const parts = [
    `${count} of ${sorted.length} ${sorted.length === 1 ? 'computer' : 'computers'} can take work from this chat now. Legan chooses a free one unless you name one.`,
    never.size > 0 && ['Not for this chat:', ...[...never].map(([agent, state]) => `- ${nameOf(agent)}, because ${OF_THE_AGENT[state]}`)].join('\n'),
    work.ask.kind === 'chat' && ways.length > 0 && ['What they work with:', ...ways.map(line => `- ${line}`)].join('\n'),
    ...blocks,
    rest.length > 0 && `Other computers: ${rest.slice(0, NAMED).join(', ')}${rest.length > NAMED ? ` and ${rest.length - NAMED} more` : ''}. Name one to see its agents.`,
  ].filter(part => part !== false)
  return fitted(parts)
}

const CUT = 'There is more. Name an agent or a computer to see it.'

function fitted(parts: readonly string[]): string {
  const lines = parts.join('\n\n').split('\n')
  if (lines.join('\n').length <= ROOM) return lines.join('\n')
  const kept: string[] = []
  let size = CUT.length + 2
  for (const line of lines) {
    size += line.length + 1
    if (size > ROOM) break
    kept.push(line)
  }
  return `${kept.join('\n').trimEnd()}\n\n${CUT}`
}
