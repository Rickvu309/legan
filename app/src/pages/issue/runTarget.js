import { useStore } from '../../lib/store.ts'
import { modelOf, workTarget } from '../../lib/agent/computer.ts'

const NO_COMPUTER = {}

export function useRunTarget() {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const { chosen, target, agentIds } = workTarget(computer, listed)
  return {
    name: chosen?.name ?? null,
    agentIds,
    target,
    model: id => modelOf(target, id),
  }
}
