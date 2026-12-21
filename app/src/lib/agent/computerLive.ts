import { useEffect, useSyncExternalStore } from 'react'
import { useStore } from '../store.ts'
import type { AgentId, LocalAgentCheck } from '../../../../shared/index.ts'
import { engine } from './agentTransport.ts'
import type { EngineInfo, WorkerAgent } from './agentPreview.ts'
import { AGENTS, computerOf, setComputer } from './computer.ts'

type LocalInfo = Extract<EngineInfo, { kind: 'local' }>

const older = (version: string, min: string): boolean => {
  const [a = NaN, b = NaN] = version.split('.').map(Number)
  const [x = NaN, y = NaN] = min.split('.').map(Number)
  return a < x || (a === x && b < y)
}
function agentState(a: WorkerAgent | undefined): LocalAgentCheck {
  const model = a?.model ?? null
  if (!a?.available) return { version: null, state: 'missing', model }
  return { version: a.version!, state: a.problem ?? (older(a.version!, AGENTS[a.id as AgentId].min) ? 'outdated' : 'ready'), model }
}

function adopt(info: LocalInfo): void {
  const first = !computerOf().local
  setComputer({
    ...(first && { models: {} }),
    local: true, status: 'online', name: info.computer.name, os: info.computer.os, worker: info.worker,
    agents: Object.fromEntries(Object.keys(AGENTS).map(id => [id, agentState(info.agents.find(a => a.id === id))])),
  })
}

export const useEngineKind = (): EngineInfo['kind'] => useSyncExternalStore(engine.subscribe, engine.get).kind

export function useLocalComputer(): void {
  const info = useSyncExternalStore(engine.subscribe, engine.get)
  const local = useStore(s => s.computer.local)
  useEffect(() => { if (info.kind === 'local' && !local) adopt(info) }, [info, local])
}

export async function recheckLocal(): Promise<void> {
  const info = await engine.refresh()
  if (info.kind === 'local') adopt(info)
}
