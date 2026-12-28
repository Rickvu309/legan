import type { AgentId, ComputersPages, QueuedCause, SourceComputer, WorkKind } from '../../../../shared/index.ts'
import { isAgent } from '../../platform/agents/agentList.ts'
import { parseId } from '../../platform/index.ts'
import { isHubKey } from '../machines/index.ts'
import { UPDATE_COMMANDS } from './fold.ts'
import { CLAUDE_ONLY, type Placed, type WaitsFor } from './rule.ts'

type Asked = { kind: WorkKind; agent: AgentId; source: Placed['source']; computers: readonly Pick<SourceComputer, 'state'>[]; left?: string | undefined }
type Said = { cause: QueuedCause; text: string }

export const AGENT_NAMES: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex' }

export const AGENT_UNKNOWN = {
  reason: 'agent_unknown',
  error: 'This version of Legan doesn’t know the agent chosen for this work. Choose another agent, then send it again.',
}

export const waitsForUnknown = (agent: string): Said | null =>
  isAgent(agent) ? null : { cause: 'agent_not_ready', text: 'This version of Legan doesn’t know the agent this work was sent to. Send it again with another agent.' }

export const isAddress = (source: string | null) => parseId('asrc', source?.split('/')[0] ?? '') !== null

const IN_THE_FACTORY: ReadonlySet<WorkKind> = new Set(['factory_chat', 'build', 'test', 'delivery', 'checks'])

export const COMPUTERS_PAGES: ComputersPages = { task: 'Router', factory: 'Settings, Computers' }

export const computersPage = (kind: WorkKind): string => (IN_THE_FACTORY.has(kind) ? COMPUTERS_PAGES.factory : COMPUTERS_PAGES.task)

export const buildsAgain = (kind: WorkKind): boolean => kind === 'build' || kind === 'test'

const LOGIN = '~/.legan/bin/legan account login'

const NAMED: Record<Exclude<WaitsFor['state'], 'no_place' | 'ready' | 'choose' | 'only_by_choice'>, (agent: AgentId, computer: string, page: string, version: string | null, name: string) => Said> = {
  offline: (_agent, computer) => ({ cause: 'chosen_offline', text: `${computer} is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.` }),
  paused: (_agent, computer, page) => ({ cause: 'chosen_paused', text: `${computer} is paused. Resume it in ${page}, and the work begins.` }),
  agent_missing: (agent, computer) => ({ cause: 'chosen_not_ready', text: `${AGENT_NAMES[agent]} isn’t installed on ${computer}. Install it there, and the work begins.` }),
  agent_not_ready: (agent, computer, page) => ({ cause: 'chosen_not_ready', text: `${AGENT_NAMES[agent]} can’t run on ${computer} yet. ${page} says what to fix there, and then the work begins.` }),
  agent_outdated: (agent, computer, _page, version) => ({ cause: 'chosen_not_ready', text: `${[AGENT_NAMES[agent], version].filter(Boolean).join(' ')} on ${computer} is too old for Legan. Run ${UPDATE_COMMANDS[agent]} there, and the work begins.` }),
  runner_outdated: (_agent, computer) => ({ cause: 'chosen_not_ready', text: `Legan on ${computer} is too old. It updates itself when it is idle, and the work begins.` }),
  windows: (_agent, computer) => ({ cause: 'chosen_not_ready', text: `${computer} runs Windows, and Legan can’t yet keep work inside its own folder there. Use a Mac or a Linux computer, and the work begins.` }),
  signed_out: (agent, computer) => ({ cause: 'sign_in', text: `${AGENT_NAMES[agent]} is signed out on ${computer}. Run ${LOGIN} ${agent} there, and the work begins.` }),
  expired: (agent, computer) => ({ cause: 'sign_in', text: `The ${AGENT_NAMES[agent]} sign-in on ${computer} has expired. Run ${LOGIN} ${agent} there, and the work begins.` }),
  changed: (agent, computer, page) => ({ cause: 'sign_in', text: `Another account is signed in to ${AGENT_NAMES[agent]} on ${computer} now, so this work waits for the one it was sent to. To use the new one, connect it in ${page}, then send this again.` }),
  disconnected: (agent, computer, page) => ({ cause: 'sign_in', text: `${AGENT_NAMES[agent]} on ${computer} is disconnected in Legan. Connect it in ${page}, and the work begins.` }),
  hub_off: (_agent, computer) => ({ cause: 'hub_off', text: `The hub on ${computer} doesn’t answer. Check that its computer is awake and the hub is on, and the work begins.` }),
  hub_limit: (_agent, computer) => ({ cause: 'hub_limit', text: `Your limit on ${computer}’s hub is reached. Wait until it starts again, or ask its owner for a higher one, and the work begins.` }),
  source_removed: (_agent, computer, _page, _version, name) => ({ cause: 'source_gone', text: `${name} was removed from ${computer}. Add it there again, and the work begins.` }),
  sources_off: (_agent, _computer, _page, _version, name) => ({ cause: 'source_gone', text: `Legan isn’t using AI addresses of your own at the moment, so this work waits for ${name}. To run it now, send it again with another AI.` }),
  source_off: (_agent, computer, page, _version, name) => ({ cause: 'sign_in', text: `${name} on ${computer} is off in Legan. Turn it on in ${page}, and the work begins.` }),
  key_refused: (_agent, computer, _page, _version, name) => ({ cause: 'sign_in', text: `${name} refused its key. Give it a new key on ${computer}, and the work begins.` }),
  company_settings: (agent, computer, _page, _version, name) => ({ cause: 'chosen_not_ready', text: `Company settings on ${computer} decide which AI ${AGENT_NAMES[agent]} uses there, so ${name} can’t be used. Send this again with another account.` }),
  no_repository: (_agent, computer) => ({ cause: 'chosen_not_ready', text: `${computer} doesn’t have this repository. Add it there, and the work begins.` }),
  not_shared: (agent, computer) => ({ cause: 'chosen_not_ready', text: `${computer} doesn’t share its ${AGENT_NAMES[agent]} account. Run ~/.legan/bin/legan proxy on there, and the work begins.` }),
}

const starting = (name: string): string => (name === 'another person' ? 'Another person' : name)

export function saysLine({ ahead }: { ahead: number }, computer: string | null): Said {
  if (computer === null) return { cause: 'computer_full', text: 'Legan answers your earlier message first.' }
  return { cause: 'computer_full', text: `Waiting for “${computer}”. ${ahead === 0 ? 'This is next.' : ahead === 1 ? '1 job is ahead.' : `${ahead} jobs are ahead.`}` }
}

export function saysWaiting({ state, computer, version = null, hub, guest, name, costs }: WaitsFor, { kind, agent, source, computers, left }: Asked): Said {
  const page = computersPage(kind)
  const builds = buildsAgain(kind)
  if (state === 'choose') return {
    cause: 'sign_in',
    text: `You have more than one ${AGENT_NAMES[agent]} account. ${builds ? 'Choose the one for this build on the work order, then build again.' : `Choose your default computer in ${page}, and the work begins.`}`,
  }
  if (state === 'only_by_choice' && hub && guest) return {
    cause: 'agent_not_ready',
    text: `No ${AGENT_NAMES[agent]} account is ready on your computers. ${starting(hub)}’s hub is used only when you choose it. Sign in to ${AGENT_NAMES[agent]} and the work begins, or send this again with ${hub}’s hub.`,
  }
  if (state === 'only_by_choice') return {
    cause: 'agent_not_ready',
    text: `No ${AGENT_NAMES[agent]} account is ready on your computers. “${name}” ${costs ? 'costs money per use, so Legan uses it only when you choose it' : 'is used only when you choose it'}. Sign in to ${AGENT_NAMES[agent]} and the work begins, or send this again with “${name}”.`,
  }
  if (hub && state === 'hub_limit') return NAMED.hub_limit(agent, hub, page, version, '')
  if (hub && guest) return { cause: 'hub_off', text: `${starting(hub)}’s hub doesn’t answer. Ask its owner to check that its computer is awake and the hub is on, and the work begins.` }
  if (hub) return NAMED.hub_off(agent, `“${hub}”`, page, version, '')
  if (state !== 'no_place' && state !== 'ready') return NAMED[state](agent, computer ? `“${computer}”` : 'your computer', page, version, name ? `“${name}”` : 'The AI chosen for this work')
  if (!computers.length) return { cause: 'no_computer', text: `No computer is connected yet. Connect one in ${page}, and the work begins.` }
  if (isHubKey(source) && agent === 'codex') return { cause: 'source_gone', text: 'Codex can’t use a hub yet. Choose another account for it, then send this again.' }
  if (left) return { cause: 'source_gone', text: `Your computer no longer uses ${left}. Ask its owner for a new code, or choose where this work runs, then send it again.` }
  if (isHubKey(source)) return { cause: 'source_gone', text: `The hub this work was sent to can’t be used for ${AGENT_NAMES[agent]} now. Choose where it runs, then send it again.` }
  if (isAddress(source)) return { cause: 'source_gone', text: `${name ? `“${name}”` : 'The AI chosen for this work'} isn’t on a computer that can do this work now. ${builds ? 'Choose another AI, then build again.' : 'Add it there again, or send this to another account.'}` }
  if (source !== null) return { cause: 'source_gone', text: `The ${AGENT_NAMES[agent]} account this work was sent to isn’t on any of your computers now. Sign in to it and connect it in ${page}, or ${builds ? 'choose another account, then build again' : 'send this to another account'}.` }
  if (computers.every(c => c.state === 'offline')) return { cause: 'all_offline', text: `None of your computers is online. Wake one up. If one is on already, start Legan again there, and the work begins.` }
  if (computers.every(c => c.state !== 'ready')) return { cause: 'all_paused', text: `Your online computers are paused. Resume one in ${page}, and the work begins.` }
  if (CLAUDE_ONLY.has(kind)) return { cause: 'agent_not_ready', text: 'This works with Claude Code only, and none of your computers has it ready. Install it on one and sign in, and the work begins.' }
  return { cause: 'agent_not_ready', text: `None of your computers has ${AGENT_NAMES[agent]} ready. Install it on one and sign in, and the work begins.` }
}
