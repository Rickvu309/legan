import type { AgentId, ComputersPages, QueuedCause, SourceComputer, WorkKind } from '../../../../shared/index.ts'
import { EDIT_TO_CHOOSE } from './editToChoose.ts'
import { AGENT_IDS, can, isAgent, listed, nameOf, namesOf } from '../../platform/agents/agentList.ts'
import { parseId } from '../../platform/index.ts'
import { howItUpdates } from '../../platform/updates/updates.ts'
import { computerCredential, isHubKey } from '../machines/index.ts'
import { updateStep } from './fold.ts'
import { saysGap } from './gaps.ts'
import { NEEDS, type Placed, type WaitsFor } from './rule.ts'

export type ToChoose = { agent: AgentId; computer: string }
type Asked = { kind: WorkKind; agent: AgentId; source: Placed['source']; computers: readonly Pick<SourceComputer, 'state'>[]; left?: string | undefined; byItself?: boolean; picked?: boolean; toChoose?: () => ToChoose | null; unsent?: boolean; refused?: boolean }
type Said = { cause: QueuedCause; text: string }

export const AGENT_UNKNOWN = {
  reason: 'agent_unknown',
  error: 'This version of Legan doesn’t know the agent chosen for this work. Choose another agent, then send it again.',
}

export const waitsForUnknown = (agent: string): Said | null =>
  isAgent(agent) ? null : { cause: 'agent_not_ready', text: 'This version of Legan doesn’t know the agent this work was sent to. Send it again with another agent.' }

export const notForBuilds = (agent: string): string => `Legan can’t build with ${nameOf(agent)} yet. Choose an account of another agent.`

export const waitsForAgent = (agent: string, kind: WorkKind): Said | null =>
  waitsForUnknown(agent) ?? (kind === 'build' && !can(agent, 'builds') ? { cause: 'agent_not_ready', text: notForBuilds(agent) } : null)

export const waitsForClosed = (agent: string, kind: WorkKind): Said => ({
  cause: 'agent_not_ready',
  text: `${nameOf(agent)} isn’t open to you now. The work waits, and begins if it opens to you again. To go on now, ${buildsAgain(kind) ? 'stop this work, choose another agent, then start it again' : 'send this again with another agent'}.`,
})

function notOwnAccount(unnamed: WaitsFor['unnamed'], program: string, { so = '', next, changed = false }: { so?: string; next: string; changed?: boolean }): string | null {
  if (unnamed === 'unclear') return `Legan can’t tell ${changed ? 'any more ' : ''}if ${program} is signed in with your own account, or as a team or an organization${so}. Sign in again with your own account there, ${next}.`
  if (unnamed !== 'team' && unnamed !== 'organization') return null
  return `${program} is ${changed ? 'now ' : ''}signed in as a team or an organization. Legan doesn’t support that yet${so}. Sign in with your own account there, ${next}.`
}

export const endsUnnamed = (unnamed: WaitsFor['unnamed'], program: string, what: string, again: string): string =>
  notOwnAccount(unnamed, program, { so: `, so this ${what} ended`, next: `then ${again}`, changed: true }) ?? `${program} no longer says which account it uses, so this ${what} ended. Check the sign-in there, then ${again}.`

export const waitsUnnamed = (agent: AgentId, computer: string, unnamed: WaitsFor['unnamed']): Said => ({ cause: 'sign_in', text: unnamed === 'key' ? `Legan uses ${nameOf(agent)} only with a ${listed(agent)?.planSignIn.label}.` : notOwnAccount(unnamed, `${nameOf(agent)} on ${computer}`, { next: 'or send this again with another agent' }) ?? `${nameOf(agent)} on ${computer} doesn’t say which account it uses, so Legan starts no work with it. Check the sign-in there, or send this again with another agent.` })

export const saysChoose = ({ agent, computer }: ToChoose, next = 'stop this work and send a new message'): Said => ({ cause: 'agent_not_ready', text: `${nameOf(agent)} is ready on “${computer}”. Choose it as your default agent, then ${agent === 'grok' ? next : 'send this again'}.` })

const saysChooseToSend = ({ agent, computer }: ToChoose): Said => ({ cause: 'agent_not_ready', text: `${nameOf(agent)} is ready on “${computer}”. Choose it for this work, then send.` })

const PICKS_ON_SENDING: ReadonlySet<WorkKind> = new Set(['chat', 'document'])

const isOneAgent = (names: string): boolean => AGENT_IDS.some(id => nameOf(id) === names)

export const onlyWith = (names: string, work = 'This'): string => isOneAgent(names)
  ? `${work} works with ${names} only. Choose ${names}, then send it again.`
  : `${work} works only with ${names}. Choose one of them, then send it again.`

export const isAddress = (source: string | null) => parseId('asrc', source?.split('/')[0] ?? '') !== null

const IN_THE_FACTORY: ReadonlySet<WorkKind> = new Set(['factory_chat', 'build', 'test', 'delivery', 'checks'])

export const COMPUTERS_PAGES: ComputersPages = { task: 'Router', factory: 'Settings, Computers' }

export const computersPage = (kind: WorkKind): string => (IN_THE_FACTORY.has(kind) ? COMPUTERS_PAGES.factory : COMPUTERS_PAGES.task)

export const buildsAgain = (kind: WorkKind): boolean => kind === 'build' || kind === 'test'

export const LOGIN = '~/.legan/bin/legan account login'

const NAMED: Record<Exclude<WaitsFor['state'], 'no_place' | 'ready' | 'choose' | 'only_by_choice' | 'windows' | 'rests' | 'not_in_order' | 'no_model'>, (agent: AgentId, computer: string, page: string, version: string | null, name: string, command: boolean) => Said> = {
  personal_plan: () => ({ cause: 'sign_in', text: computerCredential.PERSONAL_PLAN.error }),
  offline: (_agent, computer) => ({ cause: 'chosen_offline', text: `${computer} is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.` }),
  paused: (_agent, computer, page) => ({ cause: 'chosen_paused', text: `${computer} is paused. Resume it in ${page}, and the work begins.` }),
  agent_missing: (agent, computer) => ({ cause: 'chosen_not_ready', text: `${nameOf(agent)} isn’t installed on ${computer}. Install it there, and the work begins.` }),
  agent_not_ready: (agent, computer, page) => ({ cause: 'chosen_not_ready', text: `${nameOf(agent)} can’t run on ${computer} yet. ${page} says what to fix there, and then the work begins.` }),
  agent_outdated: (agent, computer, _page, version) => ({ cause: 'chosen_not_ready', text: `${[nameOf(agent), version].filter(Boolean).join(' ')} on ${computer} is too old for Legan. ${updateStep(agent)}, and the work begins.` }),
  runner_outdated: (_agent, computer, _page, _version, _name, command) => ({ cause: 'chosen_not_ready', text: `Legan on ${computer} is too old. ${howItUpdates('idle_begins', command)}` }),
  signed_out: (agent, computer) => ({ cause: 'sign_in', text: `${nameOf(agent)} is signed out on ${computer}. Run ${LOGIN} ${agent} there, and the work begins.` }),
  expired: (agent, computer) => ({ cause: 'sign_in', text: `The ${nameOf(agent)} sign-in on ${computer} has expired. Run ${LOGIN} ${agent} there, and the work begins.` }),
  changed: (agent, computer, page) => ({ cause: 'sign_in', text: `Another account is signed in to ${nameOf(agent)} on ${computer} now, so this work waits for the one it was sent to. To use the new one, connect it in ${page}, then send this again.` }),
  disconnected: (agent, computer, page) => ({ cause: 'sign_in', text: `${nameOf(agent)} on ${computer} is disconnected in Legan. Connect it in ${page}, and the work begins.` }),
  hub_off: (_agent, computer) => ({ cause: 'hub_off', text: `The hub on ${computer} doesn’t answer. Check that its computer is awake and the hub is on, and the work begins.` }),
  hub_limit: (_agent, computer) => ({ cause: 'hub_limit', text: `Your limit on ${computer}’s hub is reached. Wait until it starts again, or ask its owner for a higher one, and the work begins.` }),
  source_removed: (_agent, computer, _page, _version, name) => ({ cause: 'source_gone', text: `${name} was removed from ${computer}. Add it there again, and the work begins.` }),
  sources_off: (_agent, _computer, _page, _version, name) => ({ cause: 'source_gone', text: `Legan isn’t using AI addresses of your own at the moment, so this work waits for ${name}. To run it now, send it again with another AI.` }),
  source_off: (_agent, computer, page, _version, name) => ({ cause: 'sign_in', text: `${name} on ${computer} is off in Legan. Turn it on in ${page}, and the work begins.` }),
  key_refused: (_agent, computer, _page, _version, name) => ({ cause: 'sign_in', text: `${name} refused its key. Give it a new key on ${computer}, and the work begins.` }),
  company_settings: (agent, computer, _page, _version, name) => ({ cause: 'chosen_not_ready', text: `Company settings on ${computer} decide which AI ${nameOf(agent)} uses there, so ${name} can’t be used. Send this again with another account.` }),
  no_repository: (_agent, computer) => ({ cause: 'chosen_not_ready', text: `${computer} doesn’t have this repository. Add it there, and the work begins.` }),
  not_shared: (agent, computer) => ({ cause: 'chosen_not_ready', text: `${computer} doesn’t share its ${nameOf(agent)} account. Run ~/.legan/bin/legan proxy on there, and the work begins.` }),
}

const starting = (name: string): string => (name === 'another person' ? 'Another person' : name)

const ANY_COMPUTER = 'a free place on one of your computers'

export function saysLine({ ahead, any, kept }: { ahead: number; any?: true; kept?: true }, computer: string | null): Said {
  if (computer === null && !any) return { cause: 'computer_full', text: 'Legan answers your earlier message first.' }
  return { cause: 'computer_full', text: `Waiting for ${any ? ANY_COMPUTER : `“${computer}”`}. ${ahead === 0 ? 'This is next.' : ahead === 1 ? '1 job is ahead.' : `${ahead} jobs are ahead.`}${kept ? ' A free place is kept for a job that needs two computers.' : ''}` }
}

export const waitsOnWindows = (computer: string, next: string): Said => ({ cause: 'chosen_not_ready', text: `${computer} runs Windows, and Legan can’t yet keep work inside its own folder there. ${next}.` })

const choosesModel = ({ kind, unsent, refused }: Pick<Asked, 'kind' | 'unsent' | 'refused'>): string =>
  refused ? 'Choose another model or another account.' : buildsAgain(kind) ? 'Choose another model, then build again.' : unsent ? 'Choose another model.' : EDIT_TO_CHOOSE

export function saysWaiting(waits: WaitsFor, asked: Asked): Said {
  const said = saysState(waits, asked)
  const { instead, model, several, computer } = waits
  if (instead === undefined) return said
  const lead = several ? `“${instead}” doesn’t have ${model}` : `Only “${computer}” has ${model}`
  const at = `“${computer}” is `
  const why = said.text.startsWith(at) ? `, and ${several ? at : 'it is '}${said.text.slice(at.length)}` : `. ${said.text}`
  return { cause: said.cause, text: `${lead}${why} ${choosesModel(asked)}` }
}

function saysState({ state, computer, version = null, unchecked, needsCommand, unnamed, hub, guest, name, costs, asks, hubOff, gap, model, several, paid, unpaid, others }: WaitsFor, { kind, agent, source, computers, left, byItself = false, picked = false, toChoose, unsent = false, refused = false }: Asked): Said {
  const page = computersPage(kind)
  const builds = buildsAgain(kind)
  const ownChoice = builds ? 'choose an account, then build again' : unsent ? 'choose an account for this work, then send' : 'send this to an account that you choose'
  const thenBegins = refused && builds && kind !== 'test' ? ' or choose an account, then build again' : kind === 'test' ? ', then run the agent again' : `, and the work begins, or ${ownChoice}`
  if (state === 'no_model') {
    const at = name ? `“${name}”` : `The ${nameOf(agent)} account on “${computer}”`
    const lead = `${at} doesn’t have ${model}.`
    if (paid && refused) return { cause: 'chosen_not_ready', text: `${lead} “${paid}” has it, but can cost money for each use. ${choosesModel({ kind, unsent, refused })}` }
    if (paid) return { cause: 'chosen_not_ready', text: `${lead} “${paid}” has it, but can cost money for each use. ${unsent ? `Choose “${paid}” or another model.` : `Send this to “${paid}”, or edit the message to choose another model.`}` }
    if (unpaid) return { cause: 'chosen_not_ready', text: `${lead} “${unpaid}” in your order has it, but you haven’t said yes to its cost. ${refused ? 'Say yes to it in your order, or choose another model or another account.' : `Say yes to it in your order, and the work begins, or ${unsent ? 'choose another model' : 'edit the message to choose another model'}.`}` }
    return { cause: 'chosen_not_ready', text: `${lead} ${choosesModel({ kind, unsent, refused })}` }
  }
  if (gap) return { cause: 'chosen_not_ready', text: saysGap(gap, agent, computer ? `“${computer}”` : 'your computer', !!needsCommand) }
  if (state === 'choose') return {
    cause: 'sign_in',
    text: `You have more than one ${nameOf(agent)} account. ${builds ? 'Choose the one for this build on the work order, then build again.' : `Choose your default computer in ${page}, and the work begins.`}`,
  }
  if (state === 'only_by_choice' && hub && guest) return {
    cause: 'agent_not_ready',
    text: `No ${nameOf(agent)} account is ready on your computers. ${starting(hub)}’s hub is used only when you choose it. Sign in to ${nameOf(agent)} and the work begins, or send this again with ${hub}’s hub.`,
  }
  if (state === 'only_by_choice' && asks && builds) return {
    cause: 'agent_not_ready',
    text: `No ${nameOf(agent)} account is ready on your computers, and “${name}” can cost money for each use. Choose “${name}” or another account, then ${kind === 'test' ? 'run the agent again' : 'build again'}.${hubOff ? ' That hub doesn’t answer now, so check that its computer is awake and the hub is on.' : ''}`,
  }
  if (state === 'only_by_choice' && asks) return {
    cause: 'agent_not_ready',
    text: `No ${nameOf(agent)} account is ready on your computers, and “${name}” can cost money for each use. Answer the question about that in ${page}, or connect your own ${nameOf(agent)} account there, and the work begins. You can also send this again with “${name}”.${hubOff ? ' That hub doesn’t answer now, so with it the work also waits until its computer is awake and the hub is on.' : ''}`,
  }
  if (state === 'only_by_choice') return {
    cause: 'agent_not_ready',
    text: `No ${nameOf(agent)} account is ready on your computers. “${name}” ${costs ? 'costs money per use, so Legan uses it only when you choose it' : 'is used only when you choose it'}. Sign in to ${nameOf(agent)} and the work begins, or send this again with “${name}”.`,
  }
  if (state === 'rests' && model && unpaid) return { cause: 'plan_limit', text: `“${unpaid}” in your order has ${model}, but you haven’t said yes to its cost. The work begins when you say yes to it, or when ${several ? 'the first account with this model' : 'this account'} is back from its limit. ${unsent ? 'To start now, you can also choose another model.' : EDIT_TO_CHOOSE}` }
  if (state === 'rests' && model && others) return { cause: 'plan_limit', text: `${several ? 'These accounts have reached their limits. The work begins when the first one is back.' : 'This account has reached its limit. The work begins when it is back.'} ${unsent ? 'To start now, choose another model.' : EDIT_TO_CHOOSE}` }
  if (state === 'rests' && model) return { cause: 'plan_limit', text: `${several ? `Every account in your order with ${model} has reached its limit. The work begins when the first one is back.` : `No other account in your order has ${model}. The work begins when this account is back from its limit.`} ${unsent ? 'To start now, choose another model.' : EDIT_TO_CHOOSE}` }
  if (state === 'rests') return { cause: 'plan_limit', text: `Every account in your order for ${nameOf(agent)} has reached its limit. The work begins when the first one is back.` }
  if (state === 'not_in_order' && hub) return {
    cause: 'agent_not_ready',
    text: `Your order of accounts for ${nameOf(agent)} decides which accounts of “${hub}” may cost money. This work names none of them. To start it, ${kind === 'test' ? 'choose an account, then run the agent again' : ownChoice}.`,
  }
  if (state === 'not_in_order' && !name && computer) return {
    cause: 'agent_not_ready',
    text: `The account for ${nameOf(agent)} on “${computer}” costs money, and your order of accounts has no yes to it that counts now. Say yes to the cost in your order${thenBegins}.`,
  }
  if (state === 'not_in_order' && !name) return {
    cause: 'agent_not_ready',
    text: `No account in your order for ${nameOf(agent)} can be used now, and Legan uses no other account that costs money without your yes. Say yes to the cost again in your order${thenBegins}.`,
  }
  if (state === 'not_in_order') return {
    cause: 'source_gone',
    text: `“${name}” isn’t in your order of accounts now, or you haven’t said yes to its cost as it is now. Put it back there${kind === 'build' && !refused ? ', and the work begins, or stop this build, then build again' : thenBegins}.`,
  }
  if (hub && state === 'source_off') return { cause: 'sign_in', text: `“${name}” is off in the hub on “${hub}”. Turn it on there with ~/.legan/bin/legan hub switch, and the work begins.` }
  if (hub && state === 'hub_limit') return NAMED.hub_limit(agent, hub, page, version, '', false)
  if (hub && state === 'runner_outdated') return { cause: 'chosen_not_ready', text: `Legan on ${computer ? `“${computer}”` : 'your computer'} is too old to use a hub with ${nameOf(agent)}. ${howItUpdates('idle_begins', !!needsCommand)}` }
  if (hub && guest) return { cause: 'hub_off', text: `${starting(hub)}’s hub doesn’t answer. Ask its owner to check that its computer is awake and the hub is on, and the work begins.` }
  if (hub) return NAMED.hub_off(agent, `“${hub}”`, page, version, '', false)
  if (state === 'agent_not_ready' && unnamed && !(unchecked && unnamed === 'account')) return waitsUnnamed(agent, computer ? `“${computer}”` : 'your computer', unnamed)
  if (state === 'agent_not_ready' && unchecked) return { cause: 'chosen_not_ready', text: `${nameOf(agent)} on ${computer ? `“${computer}”` : 'your computer'} isn’t ready yet. Legan is still checking it there, and then the work begins.` }
  if (state === 'windows') {
    const choose = isAddress(source) ? 'Choose another AI on a Mac or a Linux computer' : builds || picked ? 'Choose a Mac or a Linux computer' : null
    return waitsOnWindows(computer ? `“${computer}”` : 'Your computer', choose ? `${choose}, then ${builds ? 'build again' : unsent ? 'send' : 'send this again'}` : 'Use the same account on a Mac or a Linux computer, and the work begins')
  }
  if (state !== 'no_place' && state !== 'ready') return NAMED[state](agent, computer ? `“${computer}”` : 'your computer', page, version, name ? `“${name}”` : 'The AI chosen for this work', !!needsCommand)
  if (!computers.length) return { cause: 'no_computer', text: `No computer is connected yet. Connect one in ${page}, and the work begins.` }
  if (isHubKey(source) && !can(agent, 'hub')) return { cause: 'source_gone', text: `${nameOf(agent)} can’t use a hub yet. Choose another account for it, then send this again.` }
  if (left) return { cause: 'source_gone', text: `Your computer no longer uses ${left}. Ask its owner for a new code, or choose where this work runs, then send it again.` }
  if (isHubKey(source)) return { cause: 'source_gone', text: `${byItself ? 'Legan chose a hub for this work, but that hub' : 'The hub this work was sent to'} can’t be used for ${nameOf(agent)} now. Choose where it runs, then send it again.` }
  if (isAddress(source)) return { cause: 'source_gone', text: `${name ? `“${name}”` : 'The AI chosen for this work'} isn’t on a computer that can do this work now. ${builds ? 'Choose another AI, then build again.' : 'Add it there again, or send this to another account.'}` }
  if (source !== null) return { cause: 'source_gone', text: `The ${nameOf(agent)} account this work was sent to isn’t on any of your computers now. Sign in to it and connect it in ${page}, or ${builds ? 'choose another account, then build again' : 'send this to another account'}.` }
  if (computers.every(c => c.state === 'offline')) return { cause: 'all_offline', text: `None of your computers is online. Wake one up. If one is on already, start Legan again there, and the work begins.` }
  if (computers.every(c => c.state !== 'ready')) return { cause: 'all_paused', text: `Your online computers are paused. Resume one in ${page}, and the work begins.` }
  if (computer && !NEEDS[kind]) return { cause: 'chosen_not_ready', text: `${nameOf(agent)} isn’t ready on “${computer}”. Check that it’s installed and signed in there, and the work begins.` }
  const offer = toChoose?.()
  if (offer && unsent && PICKS_ON_SENDING.has(kind)) return saysChooseToSend(offer)
  if (offer && kind === 'message') return saysChoose(offer)
  if (offer) return saysChoose(offer, builds ? 'build again' : 'stop this work and run it again')
  const needs = NEEDS[kind]
  if (needs && isOneAgent(namesOf(needs))) return { cause: 'agent_not_ready', text: `This works with ${namesOf(needs)} only, and none of your computers has it ready. Install it on one and sign in, and the work begins.` }
  if (needs) return { cause: 'agent_not_ready', text: `This was sent to ${nameOf(agent)}, and none of your computers has it ready. Install it on one and sign in, and the work begins.` }
  return { cause: 'agent_not_ready', text: `None of your computers has ${nameOf(agent)} ready. Install it on one and sign in, and the work begins.` }
}
