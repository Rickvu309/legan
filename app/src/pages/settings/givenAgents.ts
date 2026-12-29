import type { AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, agentOf } from '../../lib/agent/computer.ts'
import { defaultAgents } from './workRoutes.ts'

type Reported = readonly Pick<Computer, 'agents'>[]

export const givenAgents = (list: Reported): AgentId[] => AGENT_IDS.filter(id => !AGENTS[id].byChoice || list.some(({ agents }) => agents?.some(agent => agent.id === id)))

export const givenHere = (computer: Pick<ThisComputer, 'agents'>): AgentId[] => AGENT_IDS.filter(id => !AGENTS[id].byChoice || agentOf(computer, id).state !== 'unknown')

export function givenDefaults(saved: AgentId, list: Reported): ReturnType<typeof defaultAgents> {
  const given: readonly string[] = givenAgents(list)
  return defaultAgents(saved).filter(({ value, disabled }) => disabled || given.includes(value) || value === saved).map(one => (given.includes(one.value) ? one : { ...one, disabled: true }))
}
