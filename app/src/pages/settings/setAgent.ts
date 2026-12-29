import type { AgentId, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, mayPick, setComputer } from '../../lib/agent/computer.ts'
import { getState } from '../../lib/store.ts'

const computerOf = (): ThisComputer => getState().computer

export function setEnabled(id: AgentId, on: boolean): void {
  const c = computerOf()
  const enabled = { ...c.enabled, [id]: on }
  const agent = !on && c.agent === id ? AGENT_IDS.find(o => o !== id && mayPick(o, 'documents') && enabled[o] !== false) ?? c.agent : c.agent
  setComputer({ enabled, agent })
}

export function switchTo(id: AgentId, other: AgentId): void {
  setComputer({ agent: other, enabled: { ...computerOf().enabled, [id]: false, [other]: true } })
}

export const setModel = (id: AgentId, value: string): void => setComputer({ models: { ...computerOf().models, [id]: value } })

export function checkAgent(id: AgentId): void {
  setComputer({ agents: { ...computerOf().agents, [id]: { version: AGENTS[id].version, state: 'ready' } } })
}
