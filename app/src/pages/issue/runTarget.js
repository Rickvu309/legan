import { useStore } from '../../lib/store.js'
import { AGENT_IDS, chosenComputer, computersOf, isEnabled, modelOf, recordAgents } from '../../lib/agent/computer.js'

export function useRunTarget() {
  const computer = useStore(s => s.computer)
  const listed = useStore(s => s.computers)
  const { synced, list } = computersOf({ computers: listed, computer })
  const chosen = synced ? chosenComputer(computer, list) : computer?.name ? computer : null
  const target = { ...computer, agents: synced ? recordAgents(chosen) : computer?.agents }
  return {
    name: chosen?.name ?? null,
    agentIds: AGENT_IDS.filter(id => target.agents?.[id]?.state === 'ready' && isEnabled(target, id)),
    model: id => modelOf(target, id),
    picked: id => computer?.models?.[id] ?? null,
  }
}
