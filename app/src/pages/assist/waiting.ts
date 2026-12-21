import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { computersOf } from '../../lib/agent/computer.ts'
import type { AgentId, AgentRun } from '../../../../shared/index.ts'

type RunRecord = Pick<AgentRun, 'id'> & Partial<Pick<AgentRun, 'machine' | 'requestedMachine' | 'queuedCause' | 'queuedReason'>>

type ListState = Parameters<typeof computersOf>[0]

type Listed = ReturnType<typeof computersOf>['list']

type ComputerRow = { id: string; name: string; status: string }

const LABEL: Partial<Record<string, (name: string) => string>> = {
  no_computer: () => 'Waiting for a computer',
  all_offline: () => 'Waiting for a computer to come online',
  agent_not_ready: name => `Waiting for ${name} to be ready`,
  chosen_removed: () => 'Waiting for another computer',
  chosen_offline: () => 'Waiting for its computer to come online',
  chosen_not_ready: name => `Waiting for ${name} on its computer`,
}

export function waitingOf(run: { id: string; state?: string; agent: AgentId } | null | undefined, agentRuns: readonly RunRecord[] | null | undefined): { cause: string | null; label: string; reason: string | null } | null {
  if (run?.state !== 'queued') return null
  const record = agentRuns?.find(r => r.id === run.id)
  if (!record || (!record.queuedCause && !record.queuedReason)) return null
  const label = LABEL[String(record.queuedCause)]?.(AGENT_NAME[run.agent] ?? 'the agent') ?? 'Waiting to start'
  return { cause: record.queuedCause ?? null, label, reason: record.queuedReason ?? null }
}

export const waitingForComputer = (name: string, { short = false }: { short?: boolean } = {}): string => `Waiting for ${name}${short ? '' : ' to come back…'}`

export function checkingOn(run: { id: string; state?: string; requestedMachine?: string | null | undefined } | null | undefined, agentRuns: readonly RunRecord[] | null | undefined, computers: readonly ComputerRow[] | null | undefined): string | null {
  if (run?.state !== 'running') return null
  const record = agentRuns?.find(r => r.id === run.id)
  const id = record?.machine ?? record?.requestedMachine ?? run.requestedMachine
  const own = id && computers?.find(c => c.id === id)
  if (own) return own.status === 'online' ? null : own.name
  return computers && computers.length > 0 && !computers.some(c => c.status === 'online') ? computers.length === 1 ? computers[0]!.name : 'its computer' : null
}

let listed: { computers: ListState['computers']; computer: ListState['computer']; list: Listed } = { computers: undefined, computer: undefined, list: [] }

export function computerList(s: ListState): Listed {
  if (s.computers === listed.computers && s.computer === listed.computer) return listed.list
  listed = { computers: s.computers, computer: s.computer, list: computersOf(s).list }
  return listed.list
}
