import { useStore } from '../../lib/store.ts'
import { modelOf, modelsOf, workTarget } from '../../lib/agent/computer.ts'

type Computer = Parameters<typeof workTarget>[0]

type AgentId = Parameters<typeof modelOf>[1]

const NO_COMPUTER = {} as Computer

export function useRunTarget() {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const { chosen, target, agentIds } = workTarget(computer, listed)
  return {
    name: chosen?.name ?? null,
    agentIds,
    target,
    model: (id: AgentId) => modelOf(target, id),
    models: (id: AgentId) => modelsOf(target, id),
  }
}
