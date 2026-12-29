import { AGENTS } from '../agent/computer.ts'
import { AGENT_STATE } from '../agent/fixes.ts'
import type { AgentId, Computer, ComputerAgent } from '../../../../shared/index.ts'

export type Tone = 'neutral' | 'review' | 'pending' | 'error'

export const STATES = {
  ready: { tone: 'review', state: 'Connected' },
  signed_out: { tone: 'error', state: 'Signed out' },
  expired: { tone: 'error', state: 'Sign-in expired' },
  different_sign_in: { tone: 'pending', state: 'Different sign-in' },
  disconnected: { tone: 'neutral', state: 'Disconnected' },
  offline: { tone: 'neutral', state: 'Computer is offline' },
  unnamed: { tone: 'pending', state: 'Can’t be used' },
  unchecked: { tone: 'neutral', state: 'Not checked yet' },
  not_found: { tone: 'neutral', state: 'No account found' },
  missing: { tone: 'neutral', state: 'Not installed' },
  outdated: { tone: 'pending', state: 'Needs an update' },
  sandbox: { tone: 'pending', state: 'Can’t start' },
  own_folder: { tone: 'pending', state: 'Wrong folder' },
  legan_folder: { tone: 'pending', state: 'Wrong folder' },
  system_folder: { tone: 'pending', state: 'Wrong folder' },
  codex_folder: { tone: 'pending', state: 'Wrong folder' },
  not_on_mac: { tone: 'neutral', state: AGENT_STATE['not_on_mac']!.label },
  not_on_windows: { tone: 'neutral', state: AGENT_STATE['not_on_windows']!.label },
  not_ready: { tone: 'pending', state: AGENT_STATE['not_ready']!.label },
  no_work: { tone: 'neutral', state: 'Takes no work yet' },
} satisfies Record<string, { tone: Tone; state: string }>

export const FAULTS = ['missing', 'outdated', 'sandbox', 'own_folder', 'legan_folder', 'system_folder', 'codex_folder'] as const

export function agentFault(agent: ComputerAgent | undefined) {
  if (!agent) return 'missing'
  const { problem } = agent
  if (!problem || problem === 'signed_out' || problem === 'unchecked') return null
  return FAULTS.find(fault => fault === problem) ?? 'not_ready'
}

export const runsWithoutSignIn = ({ status, pausedAt, agents }: Pick<Computer, 'status' | 'agents' | 'pausedAt'>, id: AgentId): boolean =>
  status === 'online' && !pausedAt && agents.some(agent => agent.id === id && (!agent.problem || agent.problem === 'signed_out'))

export function stoppedOn(computer: Pick<Computer, 'status' | 'agents' | 'pausedAt'>, id: AgentId): string | null {
  if (computer.status !== 'online') return STATES.offline.state
  if (computer.pausedAt) return 'Its computer is paused'
  const fault = AGENTS[id].on(computer).unsupported ?? agentFault(computer.agents.find(a => a.id === id))
  return fault && STATES[fault].state
}
