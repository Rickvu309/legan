import type { AgentId, AgentProtocol, Computer, Hub, HubBecause, HubForm, HubServes, HubSource, HubUse, PlanLimit } from '../../../../shared/index.ts'
import { AGENT_NAME } from '../agent/agentSession.ts'
import { AGENTS, AGENT_IDS, can, isWindows } from '../agent/computer.ts'

const HUB_SOURCE = /^(claude|codex)\/hub\/./
const GUEST_SOURCE = /^(claude|codex)\/hub\/guest_/

export const isHubSource = (source: string | null | undefined, whose: 'any' | 'guest' = 'any'): source is HubSource => (whose === 'guest' ? GUEST_SOURCE : HUB_SOURCE).test(source ?? '')

export const throughHub = (label: string | null): string => `through ${label ?? 'the hub'}`

export const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

const FORM_OF: Record<AgentProtocol, HubForm | null> = { 'anthropic-messages': 'anthropic', 'openai-responses': 'responses', 'openai-chat': null }

const THROUGH_A_HUB = AGENT_IDS.filter(id => can(id, 'hub'))

export const agentServed = (form: HubServes['form']): AgentId | null => THROUGH_A_HUB.find(id => FORM_OF[AGENTS[id].protocol!] === form) ?? null

export const hubSources = (id: string): HubSource[] => THROUGH_A_HUB.map((agent): HubSource => `${agent}/hub/${id}`)

type Paid = 'always' | 'sometimes' | null

export type HubPlace = {
  source: HubSource
  agent: AgentId
  label: string
  guest: boolean
  machine: string
  users: readonly string[]
  state: 'answers' | 'off' | 'offline' | 'silent' | 'limited'
  until: string | null
  serves: boolean
  paid: Paid
  cost: string | null
  price: string | null
}

function priceOf({ paid, guest, serves }: Pick<HubPlace, 'paid' | 'guest' | 'serves'>, name: string): string | null {
  if (!paid) return serves ? `${capital(name)} uses a local model.` : null
  const pays = guest ? 'its owner pays for your use' : 'your provider charges per use'
  return paid === 'always' ? `${capital(name)} uses an API key, so ${pays}.` : `When ${name} uses an API key, ${pays}.`
}

function costOf({ paid, guest }: Pick<HubPlace, 'paid' | 'guest'>): string | null {
  if (!paid) return null
  if (guest) return paid === 'always' ? 'Its owner pays' : 'Its owner may pay'
  return paid === 'always' ? 'Charged per use' : 'May be charged per use'
}

function placed(id: string, offers: readonly HubServes[], place: Pick<HubPlace, 'label' | 'guest' | 'machine' | 'users' | 'state' | 'until'>): HubPlace[] {
  return THROUGH_A_HUB.map(agent => placedFor(agent, id, offers.filter(({ form }) => agentServed(form) === agent), place))
}

function placedFor(agent: AgentId, id: string, usable: readonly HubServes[], place: Parameters<typeof placed>[2]): HubPlace {
  const keys = usable.filter(({ kind }) => kind === 'key').length
  const paid: Paid = !keys ? null : keys === usable.length ? 'always' : 'sometimes'
  const known = { ...place, agent, serves: usable.length > 0, paid }
  return { ...known, source: `${agent}/hub/${id}`, cost: costOf(known), price: priceOf(known, place.label) }
}

type Known = Pick<Computer, 'id' | 'name' | 'status'> & Partial<Pick<Computer, 'os'>>

function guestState({ state, limited }: HubUse, now: Date): Pick<HubPlace, 'state' | 'until'> {
  if (state === 'silent') return { state, until: null }
  return limited && Date.parse(limited.until) > now.getTime() ? { state: 'limited', until: limited.until } : { state: 'answers', until: null }
}

export function hubPlaces(hubs: readonly Hub[] = [], uses: readonly HubUse[] = [], computers: readonly Known[] = [], now: Date = new Date()): HubPlace[] {
  const able = (id: string): boolean => !computers.some(computer => computer.id === id && isWindows(computer))
  const own = hubs.flatMap(({ machine, on, accounts, callers }) => {
    const holder = computers.find(({ id }) => id === machine)
    return placed(machine, accounts.filter(account => account.on), {
      label: `the hub on ${holder?.name ?? 'a computer'}`, guest: false, machine,
      users: callers.filter(({ state, refusal }) => state === 'joined' && !refusal).map(caller => caller.machine).filter(able),
      state: !on ? 'off' : holder?.status === 'online' ? 'answers' : 'offline', until: null,
    })
  })
  const joined = new Set(hubs.flatMap(({ callers }) => callers.filter(({ state, refusal }) => state === 'joined' && !refusal).map(({ machine }) => machine)))
  const guests = uses.filter(({ machine, state }) => !joined.has(machine) && state !== 'refused').flatMap(use =>
    placed(use.mark, use.forms, { label: `${use.name ?? 'another person'}’s hub`, guest: true, machine: use.machine, users: [use.machine].filter(able), ...guestState(use, now) }))
  return [...own, ...guests]
}

type StandIn = { because: HubBecause; agent: AgentId; computer: string | null }

export function hubStandsIn({ because, agent, computer }: StandIn, hub: Pick<HubPlace, 'label'> & Partial<HubPlace> | null): string {
  const has = hub ? 'has' : 'had'
  const lacks = because === 'no_sign_in' ? `None of your computers ${has} a` : `${computer ?? 'The computer'} ${has} no`
  const why = `${lacks} connected ${AGENT_NAME[agent]} account, so ${hub ? `this runs through ${hub.label}` : 'the hub was used'}.`
  const { paid = null, serves = false } = hub ?? {}
  return paid ? `${why} ${priceOf({ paid, guest: false, serves }, 'it')}` : why
}

type Ended = { reason: string | null | undefined; source: string | null | undefined; label: string | null | undefined; agent: AgentId; computer?: string | null | undefined; limit?: PlanLimit | null | undefined; kind?: string | null | undefined; issue?: string | null | undefined; document?: string | null | undefined; sendsOn?: boolean }

type Said = { title: string; text: string }

type Facts = { hub: string; Hub: string; program: string; computer: string; Computer: string; again: string; other: string | null }

const or = (way: string | null): string => (way ? ` Or ${way}.` : '')

const ENDINGS: Record<string, (facts: Facts) => Said> = {
  hub_off: ({ hub, again }) => ({ title: `Lost contact with ${hub}`, text: `Check that its computer is awake and the hub is on, then ${again}.` }),
  hub_refused: ({ Hub, computer, again }) => ({ title: `${Hub} refused ${computer}`, text: `Open the hub in Router and connect ${computer} again, then ${again}.` }),
  hub_left: ({ hub, Computer, again, other }) => ({ title: `${Computer} stopped using ${hub}`, text: `Connect it again in Router, then ${again}.${or(other)}` }),
  hub_no_account: ({ Hub, program, again, other }) => ({ title: `${Hub} has no account for this work or this model`, text: `On the hub’s computer, turn on or add an account for ${program} that has this model, then ${again}.${or(other)}` }),
  hub_account_refused: ({ hub, again }) => ({ title: `The provider refused the account on ${hub}`, text: `Check the key on the hub’s computer, then ${again}.` }),
  account_changed: ({ hub, program, computer, again }) => ({ title: `${program} didn’t start with the key of ${hub}`, text: `Legan stopped it, and nothing else was tried. Look for another key or sign-in in the ${program} settings on ${computer} and remove it, then ${again}.` }),
}

const staysThere = ({ other }: Facts): string => `Legan doesn’t move this to your own account by itself. ${other ? `${capital(other)}, or ask the hub’s owner for a new code and choose the hub again.` : 'Ask the hub’s owner for a new code, then choose the hub again.'}`

const GUEST_WAYS: Record<string, (facts: Facts) => string> = {
  hub_off: ({ again }) => `Ask its owner to check that its computer is awake and the hub is on, then ${again}.`,
  hub_refused: staysThere,
  hub_left: staysThere,
  hub_no_account: ({ program, again, other }) => `Ask its owner to turn on or add an account for ${program} that has this model, then ${again}.${or(other)}`,
  hub_account_refused: ({ again }) => `Ask its owner to check the key, then ${again}.`,
}

const MIDWAY: ReadonlySet<string> = new Set(['hub_off', 'hub_refused', 'plan_limit'])

export function hubEnding(ended: Ended): Said | null {
  const said = endingOf(ended)
  if (!said || ended.kind === 'factory_chat' || !ended.computer || !MIDWAY.has(ended.reason!)) return said
  return { ...said, text: `${said.text} Anything it had written is kept on ${ended.computer}.` }
}

function atLimit(resetsAt: string | undefined, again: string, other: string | null): string {
  if (!resetsAt) return other ? 'Wait until it resets' : `Wait until it resets, then ${again}`
  return Date.parse(resetsAt) > Date.now() ? `${capital(again)} then` : `You can ${again} now`
}

function guestAtLimit(hub: string, resetsAt: string | undefined, again: string, other: string | null): Said {
  const wait = !resetsAt ? 'Wait until it starts again, or ask its owner' : Date.parse(resetsAt) > Date.now() ? `${capital(again)} then, or ask its owner` : `You can ${again} now`
  return { title: `Limit reached on ${hub}`, text: `${wait}.${or(other)}` }
}

function otherAccount({ kind, issue, document, sendsOn }: Ended): string | null {
  if (kind === 'build') return 'choose another account on the work order'
  if (sendsOn) return 'send this to another account'
  const startsFresh = kind === 'factory_chat' || (kind === 'chat' && issue === null && document === null)
  return startsFresh ? 'choose another account in Router and start a new chat' : null
}

function endingOf(ended: Ended): Said | null {
  const { reason, source, label, agent, computer, limit } = ended
  const hub = isHubSource(source) ? label ?? null : null
  const name = hub ?? 'the hub'
  const again = ended.kind === 'build' ? 'build again' : 'try again'
  const other = otherAccount(ended)
  if (reason === 'plan_limit' && hub && isHubSource(source, 'guest')) return guestAtLimit(hub, limit?.resetsAt, again, other)
  if (reason === 'plan_limit') return hub ? { title: `Limit reached on ${name}`, text: `${atLimit(limit?.resetsAt, again, other)}${other ? `, or ${other}` : ''}.` } : null
  if (!reason || !Object.hasOwn(ENDINGS, reason) || (reason === 'account_changed' && !hub)) return null
  const facts: Facts = { hub: name, Hub: capital(name), program: AGENT_NAME[agent], computer: computer ?? 'this computer', Computer: computer ?? 'This computer', again, other }
  const said = ENDINGS[reason]!(facts)
  const way = isHubSource(source, 'guest') ? GUEST_WAYS[reason]?.(facts) : null
  return way ? { ...said, text: way } : said
}
