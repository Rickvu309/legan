import type { AgentAbility } from '../../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, can } from '../../../lib/agent/computer.ts'

const oneOf = new Intl.ListFormat('en-GB', { type: 'disjunction' })

export const agentsThat = (...abilities: AgentAbility[]): string => oneOf.format(AGENT_IDS.filter(id => abilities.some(ability => can(id, ability))).map(id => AGENTS[id].label))
