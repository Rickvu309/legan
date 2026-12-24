import { modelOf, modelsOf } from '../../lib/agent/computer.ts'
import { useWorkTarget } from '../../lib/agent/workTarget.ts'

type AgentId = Parameters<typeof modelOf>[1]

export function useRunTarget(sessionId: string | null | undefined) {
  const { chosen, target, agentIds } = useWorkTarget({ kind: 'chat', sessionId })
  return {
    name: chosen?.name ?? null,
    agentIds,
    target,
    model: (id: AgentId) => modelOf(target, id),
    models: (id: AgentId) => modelsOf(target, id),
  }
}
