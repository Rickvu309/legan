import { useStore } from '../../lib/store.js'
import { modelOf, workTarget } from '../../lib/agent/computer.js'

const NO_COMPUTER = {}

export function useRunTarget() {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const { chosen, target, agentIds } = workTarget(computer, listed)
  return {
    name: chosen?.name ?? null,
    agentIds,
    model: id => modelOf(target, id),
    picked: id => computer.models?.[id] ?? null,
  }
}
