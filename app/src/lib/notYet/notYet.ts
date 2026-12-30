import type { AgentAbility, AgentId } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, can, holdsOutside, mayPick } from '../agent/computer.ts'

export type Missing = Exclude<AgentAbility, 'documents' | 'slideTools' | 'pictures' | 'planShare' | 'windows' | 'buildsWithoutCommands' | 'addresses'>

export const NOT_YET: Readonly<Record<Missing, string>> = {
  factoryChat: 'answer in the Factory’s chat',
  botConversation: 'answer in your conversation with Legan',
  outsideText: 'work with a file or text from someone else',
  hub: 'use a hub',
  lending: 'use an account on another computer',
  builds: 'build work orders',
  agentTests: 'run test cases',
}

const either = new Intl.ListFormat('en-GB', { type: 'disjunction' })

export function notYet(agent: AgentId, ability: Missing): string | null {
  const does = (id: AgentId) => ability === 'outsideText' ? holdsOutside(id) : can(id, ability)
  if (does(agent)) return null
  const others = AGENT_IDS.filter(id => mayPick(id, ability) && does(id)).map(id => AGENTS[id].label)
  return `${AGENTS[agent].label} can’t ${NOT_YET[ability]} yet.${others.length ? ` Choose ${either.format(others)}.` : ''}`
}
