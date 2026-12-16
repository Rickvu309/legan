import { useEffect, useSyncExternalStore } from 'react'
import { useStore } from '../../lib/store.js'
import { engine } from '../assist/agentTransport.js'
import { AGENTS, computerOf, setComputer } from './computer.js'

// On the dev server the Legan worker already runs on this computer, so the This computer settings show the computer the worker
// reports: its name and system, and the Claude Code and Codex it found with the model each runs by default.
// Elsewhere the demo computer stays.

const older = (version, min) => {
  const [a, b] = version.split('.').map(Number)
  const [x, y] = min.split('.').map(Number)
  return a < x || (a === x && b < y)
}
// model: what the worker runs for this agent when the person picked none.
function agentState(a) {
  const model = a?.model ?? null
  if (!a?.available) return { version: null, state: 'missing', model }
  return { version: a.version, state: a.problem ?? (older(a.version, AGENTS[a.id].min) ? 'outdated' : 'ready'), model }
}

// The first time, the sample computer's model choices give way to the worker's defaults.
function adopt(info) {
  const first = !computerOf().local
  setComputer({
    ...(first && { models: {} }),
    local: true, status: 'online', name: info.computer.name, os: info.computer.os, worker: info.worker,
    agents: Object.fromEntries(Object.keys(AGENTS).map(id => [id, agentState(info.agents.find(a => a.id === id))])),
  })
}

// 'checking' until the app knows whether a Legan worker runs on this computer, then 'local' or 'preview'.
export const useEngineKind = () => useSyncExternalStore(engine.subscribe, engine.get).kind

// Takes the worker's computer once per workspace.
export function useLocalComputer() {
  const info = useSyncExternalStore(engine.subscribe, engine.get)
  const local = useStore(s => s.computer.local)
  useEffect(() => { if (info.kind === 'local' && !local) adopt(info) }, [info, local])
}

// Check again on the real computer: the worker looks for the agents again.
export async function recheckLocal() {
  const info = await engine.refresh()
  if (info.kind === 'local') adopt(info)
}
