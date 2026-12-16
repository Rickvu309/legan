import { useEffect, useSyncExternalStore } from 'react'
import { useStore } from '../../lib/store.js'
import { engine } from '../assist/agentTransport.js'
import { AGENTS, computerOf, setComputer } from './computer.js'

const older = (version, min) => {
  const [a, b] = version.split('.').map(Number)
  const [x, y] = min.split('.').map(Number)
  return a < x || (a === x && b < y)
}
function agentState(a) {
  const model = a?.model ?? null
  if (!a?.available) return { version: null, state: 'missing', model }
  return { version: a.version, state: a.problem ?? (older(a.version, AGENTS[a.id].min) ? 'outdated' : 'ready'), model }
}

function adopt(info) {
  const first = !computerOf().local
  setComputer({
    ...(first && { models: {} }),
    local: true, status: 'online', name: info.computer.name, os: info.computer.os, worker: info.worker,
    agents: Object.fromEntries(Object.keys(AGENTS).map(id => [id, agentState(info.agents.find(a => a.id === id))])),
  })
}

export const useEngineKind = () => useSyncExternalStore(engine.subscribe, engine.get).kind

export function useLocalComputer() {
  const info = useSyncExternalStore(engine.subscribe, engine.get)
  const local = useStore(s => s.computer.local)
  useEffect(() => { if (info.kind === 'local' && !local) adopt(info) }, [info, local])
}

export async function recheckLocal() {
  const info = await engine.refresh()
  if (info.kind === 'local') adopt(info)
}
