import type { AgentId } from '../../../../shared/index.ts'
import { confirmDialog } from '../../design-system/index.ts'
import { AGENTS } from '../agent/computer.ts'
import type { HubPlace } from '../hubs/hubs.ts'
import { getState } from '../store.ts'
import { newAgent, type Choice } from './newAgent.ts'

const KEY = 'legan.hubs.agreed'
const MOST = 50

const trust = (agent: AgentId): string => `The hub’s owner can read what you send and what comes back, and can change the answers. ${AGENTS[agent].label} on your computer acts on those answers. Use only the hub of someone you would let work on your computer.`

const unstored = new Set<string>()

function stored(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list.filter(one => typeof one === 'string') : []
  } catch {
    return []
  }
}

function keep(source: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...stored(), source].slice(-MOST)))
  } catch {
    unstored.add(source)
  }
}

function agreed(source: string): boolean {
  const { computer, agentRuns } = getState()
  return unstored.has(source) || stored().includes(source)
    || Object.values(computer?.routes ?? {}).some(route => route.source === source)
    || !!agentRuns?.some(run => run.choice?.source === source)
}

export const asksFirst = (choice: Choice): boolean => newAgent(getState(), choice) !== null

export function beforePick(hub: Pick<HubPlace, 'source' | 'agent' | 'label' | 'guest'> | null | undefined, pick: () => void, choice?: Choice): void {
  const agent = !hub && choice ? newAgent(getState(), choice) : null
  if (agent) return void confirmDialog(agent).then(yes => { if (yes) pick() })
  if (!hub?.guest || agreed(hub.source)) return pick()
  void confirmDialog({ title: `Use ${hub.label}?`, body: trust(hub.agent), confirm: 'Use this hub' }).then(yes => {
    if (!yes) return
    keep(hub.source)
    pick()
  })
}
