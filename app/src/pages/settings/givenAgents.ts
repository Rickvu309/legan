import type { AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, agentOf } from '../../lib/agent/computer.ts'
import { defaultAgents } from './workRoutes.ts'

type Reported = readonly (Pick<Computer, 'agents'> & Partial<Pick<Computer, 'os'>>)[]

export const detailAgents = (computer: Pick<Computer, 'agents'>): AgentId[] => AGENT_IDS.filter(id => !AGENTS[id].byChoice || computer.agents.some(agent => agent.id === id))

export const givenAgents = (list: Reported): AgentId[] => AGENT_IDS.filter(id => !AGENTS[id].byChoice || list.some(computer => AGENTS[id].on(computer).reported))

export const givenHere = (computer: Pick<ThisComputer, 'agents'> & Partial<Pick<ThisComputer, 'os'>>): AgentId[] => AGENT_IDS.filter(id => {
  const { state } = agentOf(computer, id)
  return !AGENTS[id].byChoice || (state !== 'unknown' && !AGENTS[id].on({ os: computer.os }, state).unsupported)
})

export function givenDefaults(saved: AgentId, list: Reported): ReturnType<typeof defaultAgents> {
  const given: readonly string[] = givenAgents(list)
  return defaultAgents(saved).filter(({ value, disabled }) => disabled || given.includes(value) || value === saved).map(one => (given.includes(one.value) ? one : { ...one, disabled: true }))
}
