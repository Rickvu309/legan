import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { computersOf } from '../../lib/agent/computer.ts'

const LABEL = {
  no_computer: () => 'Waiting for a computer',
  all_offline: () => 'Waiting for a computer to come online',
  agent_not_ready: name => `Waiting for ${name} to be ready`,
  chosen_removed: () => 'Waiting for another computer',
  chosen_offline: () => 'Waiting for its computer to come online',
  chosen_not_ready: name => `Waiting for ${name} on its computer`,
}

export function waitingOf(run, agentRuns) {
  if (run?.state !== 'queued') return null
  const record = agentRuns?.find(r => r.id === run.id)
  if (!record || (!record.queuedCause && !record.queuedReason)) return null
  const label = LABEL[record.queuedCause]?.(AGENT_NAME[run.agent] ?? 'the agent') ?? 'Waiting to start'
  return { cause: record.queuedCause ?? null, label, reason: record.queuedReason ?? null }
}

export const waitingForComputer = (name, { short = false } = {}) => `Waiting for ${name}${short ? '' : ' to come back…'}`

export function checkingOn(run, agentRuns, computers) {
  if (run?.state !== 'running') return null
  const record = agentRuns?.find(r => r.id === run.id)
  const id = record?.machine ?? record?.requestedMachine ?? run.requestedMachine
  const own = id && computers?.find(c => c.id === id)
  if (own) return own.status === 'online' ? null : own.name
  return computers?.length > 0 && !computers.some(c => c.status === 'online') ? computers.length === 1 ? computers[0].name : 'its computer' : null
}

let listed = { computers: undefined, computer: undefined, list: [] }

export function computerList(s) {
  if (s.computers === listed.computers && s.computer === listed.computer) return listed.list
  listed = { computers: s.computers, computer: s.computer, list: computersOf(s).list }
  return listed.list
}
